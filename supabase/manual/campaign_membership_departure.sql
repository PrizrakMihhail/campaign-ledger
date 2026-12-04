begin;

alter table public.managed_campaign_members
  add column if not exists left_at timestamptz,
  add column if not exists released_provinces integer[] not null default '{}';

create or replace function campaign_management_private.require_access(p_campaign uuid, p_roles text[], p_lock boolean default false)
returns text language plpgsql set search_path = '' as $$
declare v_role text;
begin
  if auth.uid() is null then
    raise exception 'Sign in to manage shared campaigns.' using errcode = '42501';
  end if;
  if p_lock then
    perform c.id from public.managed_campaigns c where c.id = p_campaign for update;
  end if;
  select m.role into v_role from public.managed_campaign_members m
    where m.campaign_id = p_campaign and m.user_id = auth.uid() and m.left_at is null;
  if v_role is null then
    raise exception 'You are not an active member of this campaign.' using errcode = '42501';
  end if;
  if p_roles is not null and not (v_role = any(p_roles)) then
    raise exception 'Your campaign role does not allow this action.' using errcode = '42501';
  end if;
  return v_role;
end;
$$;

create or replace function public.managed_campaign_depart(p_campaign uuid, p_member uuid default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_target uuid := coalesce(p_member, auth.uid());
  v_role text;
  v_provinces integer[];
begin
  perform campaign_management_private.require_access(p_campaign,
    case when v_target = auth.uid() then null else array['owner', 'master'] end, true);
  select role into v_role from public.managed_campaign_members
    where campaign_id = p_campaign and user_id = v_target and left_at is null;
  if not found then raise exception 'That player is no longer active in this campaign.'; end if;
  if v_role = 'owner' then
    raise exception 'Transfer campaign ownership before the owner can leave.';
  end if;
  with released as (
    update public.managed_campaign_provinces set owner_id = null
      where campaign_id = p_campaign and owner_id = v_target returning id
  )
  select coalesce(array_agg(id order by id), '{}') into v_provinces from released;
  update public.managed_campaign_members
    set left_at = now(), released_provinces = v_provinces, role = 'player', first_conquest_allowed = false
    where campaign_id = p_campaign and user_id = v_target;
end;
$$;

create or replace function public.managed_campaign_join(p_code text, p_ledger jsonb, p_armies jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_campaign public.managed_campaigns%rowtype;
  v_user uuid := auth.uid();
  v_returning integer[];
begin
  if v_user is null then
    raise exception 'Sign in to join a shared campaign.' using errcode = '42501';
  end if;
  select c.* into v_campaign from public.managed_campaigns c
    where c.join_code = upper(regexp_replace(p_code, '[-[:space:]]', '', 'g')) for update;
  if not found then raise exception 'No campaign matches that join code.'; end if;

  select case when left_at is not null then released_provinces end into v_returning
    from public.managed_campaign_members where campaign_id = v_campaign.id and user_id = v_user;
  if found then
    if v_returning is not null then
      update public.managed_campaign_members set left_at = null, released_provinces = '{}'
        where campaign_id = v_campaign.id and user_id = v_user;
      update public.managed_campaign_provinces set owner_id = v_user
        where campaign_id = v_campaign.id and id = any(v_returning) and owner_id is null;
    end if;
    return v_campaign.id;
  end if;

  insert into public.managed_campaign_members (campaign_id, user_id, display_name, role, ledger, army_summaries)
    values (v_campaign.id, v_user, campaign_management_private.display_name(), 'player',
      campaign_management_private.ledger(p_ledger, v_campaign.settings),
      case when p_ledger is null then '[]'::jsonb else p_armies end);
  perform campaign_management_private.assign_kingdom(v_campaign.id, v_user);
  return v_campaign.id;
end;
$$;

create or replace function public.managed_campaign_list() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', c.id, 'settings', c.settings, 'startingPlayers', c.starting_players,
    'role', case when m.role = 'owner' then 'master' else m.role end, 'isOwner', m.role = 'owner'
  ) order by m.joined_at desc, c.id), '[]'::jsonb)
  from public.managed_campaign_members m join public.managed_campaigns c on c.id = m.campaign_id
  where m.user_id = auth.uid() and m.left_at is null
$$;

do $$
begin
  if to_regprocedure('campaign_management_private.managed_campaign_get(uuid)') is null then
    alter function public.managed_campaign_get(uuid) set schema campaign_management_private;
  end if;
end;
$$;

create or replace function public.managed_campaign_get(p_campaign uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_campaign jsonb;
begin
  v_campaign := campaign_management_private.managed_campaign_get(p_campaign);
  return v_campaign || (
    select jsonb_build_object(
      'members', coalesce(jsonb_agg(item.value order by item.position) filter (where member.left_at is null), '[]'::jsonb),
      'formerMembers', coalesce(jsonb_agg(jsonb_build_object('id', member.user_id, 'name', member.display_name)
        order by item.position) filter (where member.left_at is not null), '[]'::jsonb))
    from jsonb_array_elements(v_campaign -> 'members') with ordinality item(value, position)
    join public.managed_campaign_members member
      on member.campaign_id = p_campaign and member.user_id::text = item.value ->> 'id'
  );
end;
$$;

create or replace function public.managed_campaign_opponents(p_campaign uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform campaign_management_private.require_access(p_campaign, null);
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', m.user_id, 'name', m.display_name,
      'armies', coalesce((select jsonb_agg(jsonb_build_object('id', a ->> 'id', 'name', a ->> 'name', 'active', a -> 'active'))
        from jsonb_array_elements(m.army_summaries) a where a -> 'archived' is distinct from 'true'::jsonb), '[]'::jsonb))
      order by lower(m.display_name), m.user_id)
    from public.managed_campaign_members m
    where m.campaign_id = p_campaign and m.user_id <> auth.uid() and m.left_at is null
  ), '[]'::jsonb);
end;
$$;

create or replace function campaign_management_private.stage_players(p_campaign uuid) returns setof uuid
language sql stable set search_path = '' as $$
  select user_id from public.managed_campaign_members where campaign_id = p_campaign and left_at is null
  union all
  select id from public.managed_campaign_player_slots where campaign_id = p_campaign
$$;

create or replace function public.managed_campaign_opponent_roster(p_campaign uuid, p_member uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform campaign_management_private.require_access(p_campaign, null);
  return (
    select (a - 'ledger' - 'quests' - 'notes' - 'battleView' - 'battleViewQuestPoints' - 'battleRounds') ||
      jsonb_build_object('units', coalesce((
        select jsonb_agg(u - 'notes' - 'scars' - 'renown' - 'battleScars' - 'rank')
        from jsonb_array_elements(a -> 'units') u where u ->> 'status' is distinct from 'Retired'
      ), '[]'::jsonb))
    from public.managed_campaign_members m cross join lateral jsonb_array_elements(m.ledger -> 'armies') a
    where m.campaign_id = p_campaign and m.user_id = p_member and m.left_at is null
      and a ->> 'id' = m.ledger ->> 'activeWarbandId' and a -> 'archived' is distinct from 'true'::jsonb
  );
end;
$$;

create or replace function campaign_management_private.check_departed_member() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.left_at is not null and (new.role <> 'player' or new.first_conquest_allowed) then
    raise exception 'That player must rejoin before you can change their permissions.';
  end if;
  return new;
end;
$$;

create or replace function campaign_management_private.check_province_owner() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.owner_id is not null and exists (
    select 1 from public.managed_campaign_members
    where campaign_id = new.campaign_id and user_id = new.owner_id and left_at is not null
  ) then raise exception 'Assign provinces to active players only.'; end if;
  return new;
end;
$$;

drop trigger if exists managed_campaign_check_departed on public.managed_campaign_members;
create trigger managed_campaign_check_departed before update of role, first_conquest_allowed, left_at on public.managed_campaign_members
  for each row execute function campaign_management_private.check_departed_member();
drop trigger if exists managed_campaign_check_province_owner on public.managed_campaign_provinces;
create trigger managed_campaign_check_province_owner before insert or update of owner_id on public.managed_campaign_provinces
  for each row execute function campaign_management_private.check_province_owner();

revoke execute on function campaign_management_private.managed_campaign_get(uuid),
  campaign_management_private.check_departed_member(), campaign_management_private.check_province_owner()
  from public, anon, authenticated;
revoke execute on function public.managed_campaign_depart(uuid, uuid), public.managed_campaign_get(uuid)
  from public, anon, authenticated;
grant execute on function public.managed_campaign_depart(uuid, uuid), public.managed_campaign_get(uuid) to authenticated;

notify pgrst, 'reload schema';
commit;
