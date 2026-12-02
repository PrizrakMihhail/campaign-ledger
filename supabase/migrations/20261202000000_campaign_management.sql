begin;

create schema campaign_management_private;
revoke all on schema campaign_management_private from public;

create table public.managed_campaigns (
  id uuid primary key default gen_random_uuid(),
  join_code text not null unique check (join_code ~ '^[0-9A-F]{16}$'),
  settings jsonb not null,
  starting_players integer not null check (starting_players between 1 and 32),
  map_style jsonb not null,
  created_at timestamptz not null default now()
);

create table public.managed_campaign_members (
  campaign_id uuid not null references public.managed_campaigns(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  display_name text not null,
  role text not null check (role in ('owner', 'master', 'moderator', 'player')),
  first_conquest_allowed boolean not null default false,
  ledger jsonb not null,
  army_summaries jsonb not null check (jsonb_typeof(army_summaries) = 'array'),
  revision integer not null default 1,
  joined_at timestamptz not null default now(),
  primary key (campaign_id, user_id)
);

create unique index managed_campaign_owner on public.managed_campaign_members(campaign_id) where role = 'owner';
create unique index managed_campaign_co_master on public.managed_campaign_members(campaign_id) where role = 'master';
create index managed_campaign_members_user on public.managed_campaign_members(user_id);

create table public.managed_campaign_provinces (
  campaign_id uuid not null references public.managed_campaigns(id) on delete cascade,
  id integer not null check (id > 0),
  name text not null check (char_length(btrim(name)) between 1 and 120),
  kingdom boolean not null,
  neighbors integer[] not null,
  terrain text not null,
  points jsonb not null check (jsonb_typeof(points) = 'array' and jsonb_array_length(points) >= 3),
  center jsonb not null check (jsonb_typeof(center) = 'array' and jsonb_array_length(center) = 2),
  owner_id uuid,
  primary key (campaign_id, id),
  foreign key (campaign_id, owner_id) references public.managed_campaign_members(campaign_id, user_id)
    on delete set null (owner_id)
);

create index managed_campaign_provinces_owner on public.managed_campaign_provinces(campaign_id, owner_id);

create table public.managed_campaign_battles (
  campaign_id uuid not null,
  submitted_by uuid not null,
  id text not null,
  opponent_member_id uuid,
  report jsonb not null,
  primary key (campaign_id, submitted_by, id),
  foreign key (campaign_id, submitted_by) references public.managed_campaign_members(campaign_id, user_id) on delete cascade
);

-- All reads and writes go through the authorized RPCs below. Raw ledgers remain private.
alter table public.managed_campaigns enable row level security;
alter table public.managed_campaign_members enable row level security;
alter table public.managed_campaign_provinces enable row level security;
alter table public.managed_campaign_battles enable row level security;
revoke all on table public.managed_campaigns, public.managed_campaign_members,
  public.managed_campaign_provinces, public.managed_campaign_battles from public, anon, authenticated;

create function campaign_management_private.display_name() returns text
language sql stable set search_path = '' as $$
  select left(coalesce(
    nullif(btrim(auth.jwt() -> 'user_metadata' ->> 'full_name'), ''),
    nullif(btrim(auth.jwt() -> 'user_metadata' ->> 'name'), ''),
    'Player ' || left(auth.uid()::text, 8)
  ), 100)
$$;

create function campaign_management_private.require_access(p_campaign uuid, p_roles text[], p_lock boolean default false)
returns text language plpgsql set search_path = '' as $$
declare
  v_role text;
begin
  if auth.uid() is null then
    raise exception 'Sign in to manage shared campaigns.' using errcode = '42501';
  end if;
  -- Serialize joins, role changes, province claims, and writes for the same campaign.
  if p_lock then
    perform c.id from public.managed_campaigns c where c.id = p_campaign for update;
  end if;
  select m.role into v_role from public.managed_campaign_members m
    where m.campaign_id = p_campaign and m.user_id = auth.uid();
  if v_role is null then
    raise exception 'You are not a member of this campaign.' using errcode = '42501';
  end if;
  if p_roles is not null and not (v_role = any(p_roles)) then
    raise exception 'Your campaign role does not allow this action.' using errcode = '42501';
  end if;
  return v_role;
end;
$$;

create function campaign_management_private.settings(p_settings jsonb) returns jsonb
language plpgsql immutable set search_path = '' as $$
begin
  if jsonb_typeof(p_settings) is distinct from 'object'
    or char_length(coalesce(btrim(p_settings ->> 'name'), '')) not between 1 and 120
    or char_length(coalesce(btrim(p_settings ->> 'stage'), '')) > 80
    or jsonb_typeof(p_settings -> 'pointsLimit') is distinct from 'number'
    or (p_settings ->> 'pointsLimit')::numeric < 1 then
    raise exception 'Enter a campaign name, stage, and valid points reference.';
  end if;
  return jsonb_build_object(
    'name', btrim(p_settings ->> 'name'), 'stage', coalesce(nullif(btrim(p_settings ->> 'stage'), ''), 'Opening'),
    'pack', coalesce(p_settings ->> 'pack', 'Ascension'), 'location', coalesce(p_settings ->> 'location', ''),
    'resource', coalesce(p_settings ->> 'resource', ''), 'pointsLimit', p_settings -> 'pointsLimit',
    'notes', coalesce(p_settings ->> 'notes', '')
  );
end;
$$;

create function campaign_management_private.ledger(p_ledger jsonb, p_settings jsonb) returns jsonb
language plpgsql immutable set search_path = '' as $$
begin
  if p_ledger is null then
    return jsonb_build_object('version', 3, 'campaign', p_settings - 'stage', 'activeWarbandId', '',
      'armies', '[]'::jsonb, 'battles', '[]'::jsonb, 'entries', '[]'::jsonb);
  end if;
  if jsonb_typeof(p_ledger) is distinct from 'object'
    or p_ledger ->> 'version' is distinct from '3'
    or jsonb_typeof(p_ledger -> 'armies') is distinct from 'array'
    or jsonb_typeof(p_ledger -> 'battles') is distinct from 'array'
    or jsonb_typeof(p_ledger -> 'entries') is distinct from 'array' then
    raise exception 'The campaign ledger has an invalid format.';
  end if;
  return jsonb_set(p_ledger, '{campaign}', p_settings - 'stage');
end;
$$;

create function campaign_management_private.assign_kingdom(p_campaign uuid, p_member uuid) returns void
language sql set search_path = '' as $$
  update public.managed_campaign_provinces p set owner_id = p_member
  where p.campaign_id = p_campaign and p.id = (
    select available.id from public.managed_campaign_provinces available
    where available.campaign_id = p_campaign and available.kingdom and available.owner_id is null
    order by random() limit 1
  )
$$;

create function public.managed_campaign_create(p_settings jsonb, p_starting_players integer, p_map_style jsonb, p_provinces jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_campaign uuid;
  v_user uuid := auth.uid();
  v_settings jsonb := campaign_management_private.settings(p_settings);
  v_join_code text;
begin
  if v_user is null then
    raise exception 'Sign in to start a shared campaign.' using errcode = '42501';
  end if;
  if p_starting_players is null or p_starting_players not between 1 and 32 then
    raise exception 'Starting players must be between 1 and 32.';
  end if;
  if jsonb_typeof(p_map_style) is distinct from 'object' or jsonb_typeof(p_provinces) is distinct from 'array'
    or jsonb_array_length(p_provinces) <> p_starting_players * 4 then
    raise exception 'The campaign map must contain four provinces per starting player.';
  end if;

  loop
    v_join_code := upper(left(replace(gen_random_uuid()::text, '-', ''), 16));
    insert into public.managed_campaigns (join_code, settings, starting_players, map_style)
      values (v_join_code, v_settings, p_starting_players, p_map_style)
      on conflict (join_code) do nothing returning id into v_campaign;
    exit when v_campaign is not null;
  end loop;

  insert into public.managed_campaign_members (campaign_id, user_id, display_name, role, ledger, army_summaries)
    values (v_campaign, v_user, campaign_management_private.display_name(), 'owner',
      campaign_management_private.ledger(null, v_settings), '[]'::jsonb);

  insert into public.managed_campaign_provinces (campaign_id, id, name, kingdom, neighbors, terrain, points, center)
    select v_campaign, p.id, btrim(p.name), p.kingdom, p.neighbors, p.terrain, p.points, p.center
    from jsonb_to_recordset(p_provinces) as p(id integer, name text, kingdom boolean,
      neighbors integer[], terrain text, points jsonb, center jsonb);

  if (select count(*) from public.managed_campaign_provinces p where p.campaign_id = v_campaign and p.kingdom) <> p_starting_players
    or exists (
      select 1 from public.managed_campaign_provinces p
      cross join lateral unnest(p.neighbors) edge(id)
      left join public.managed_campaign_provinces n on n.campaign_id = p.campaign_id and n.id = edge.id
      where p.campaign_id = v_campaign and (n.id is null or p.id = n.id or not (p.id = any(n.neighbors)))
    )
    or exists (
      select 1 from public.managed_campaign_provinces p where p.campaign_id = v_campaign and p.kingdom and (
        select count(*) from public.managed_campaign_provinces n where n.campaign_id = p.campaign_id
          and n.id = any(p.neighbors) and not n.kingdom
      ) < 3
    ) then
    raise exception 'Each starting Kingdom must border at least three non-Kingdom provinces.';
  end if;

  perform campaign_management_private.assign_kingdom(v_campaign, v_user);
  return v_campaign;
end;
$$;

create function public.managed_campaign_join(p_code text, p_ledger jsonb, p_armies jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_campaign public.managed_campaigns%rowtype;
  v_user uuid := auth.uid();
begin
  if v_user is null then
    raise exception 'Sign in to join a shared campaign.' using errcode = '42501';
  end if;
  select c.* into v_campaign from public.managed_campaigns c
    where c.join_code = upper(regexp_replace(p_code, '[-[:space:]]', '', 'g')) for update;
  if not found then
    raise exception 'No campaign matches that join code.';
  end if;
  if exists (select 1 from public.managed_campaign_members m where m.campaign_id = v_campaign.id and m.user_id = v_user) then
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

create function public.managed_campaign_list() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', c.id, 'settings', c.settings, 'startingPlayers', c.starting_players,
    'role', case when m.role = 'owner' then 'master' else m.role end, 'isOwner', m.role = 'owner'
  ) order by m.joined_at desc, c.id), '[]'::jsonb)
  from public.managed_campaign_members m join public.managed_campaigns c on c.id = m.campaign_id
  where m.user_id = auth.uid()
$$;

create function public.managed_campaign_get(p_campaign uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_role text := campaign_management_private.require_access(p_campaign, null);
  v_result jsonb;
begin
  select jsonb_build_object(
    'id', c.id, 'settings', c.settings, 'startingPlayers', c.starting_players,
    'role', case when v_role = 'owner' then 'master' else v_role end, 'isOwner', v_role = 'owner',
    'joinCode', case when v_role <> 'player' then regexp_replace(c.join_code, '^(.{4})(.{4})(.{4})(.{4})$', '\1-\2-\3-\4') end,
    'mapStyle', c.map_style,
    'members', coalesce((
      select jsonb_agg(jsonb_build_object('id', m.user_id, 'name', m.display_name,
        'role', case when m.role = 'owner' then 'master' else m.role end, 'isOwner', m.role = 'owner',
        'firstConquestAllowed', m.first_conquest_allowed and (v_role <> 'player' or m.user_id = auth.uid()),
        'armies', case when v_role <> 'player' or m.user_id = auth.uid() then m.army_summaries else coalesce((
          select jsonb_agg(jsonb_build_object('name', a ->> 'name', 'color', a ->> 'color', 'active', true))
          from jsonb_array_elements(m.army_summaries) a where a -> 'active' = 'true'::jsonb
        ), '[]'::jsonb) end) order by m.joined_at, m.user_id)
      from public.managed_campaign_members m where m.campaign_id = c.id
    ), '[]'::jsonb),
    'provinces', coalesce((
      select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'kingdom', p.kingdom, 'neighbors', p.neighbors,
        'terrain', p.terrain, 'points', p.points, 'center', p.center, 'ownerId', p.owner_id) order by p.id)
      from public.managed_campaign_provinces p where p.campaign_id = c.id
    ), '[]'::jsonb),
    'battles', coalesce((
      select jsonb_agg(b.report || jsonb_build_object('id', b.id, 'submittedBy', b.submitted_by,
        'submittedByName', author.display_name, 'opponentMemberId', b.opponent_member_id,
        'opponentName', coalesce(nullif(b.report ->> 'opponentArmyName', ''),
          nullif(b.report ->> 'opponent', ''), opponent.display_name))
        order by b.report ->> 'date' desc, b.id, b.submitted_by)
      from public.managed_campaign_battles b
      join public.managed_campaign_members author on author.campaign_id = b.campaign_id and author.user_id = b.submitted_by
      left join public.managed_campaign_members opponent on opponent.campaign_id = b.campaign_id and opponent.user_id = b.opponent_member_id
      where b.campaign_id = c.id
    ), '[]'::jsonb)
  ) into v_result from public.managed_campaigns c where c.id = p_campaign;
  return v_result;
end;
$$;

create function public.managed_campaign_opponents(p_campaign uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform campaign_management_private.require_access(p_campaign, null);
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', m.user_id, 'name', m.display_name,
      'armies', coalesce((select jsonb_agg(jsonb_build_object('id', a ->> 'id', 'name', a ->> 'name', 'active', a -> 'active'))
        from jsonb_array_elements(m.army_summaries) a where a -> 'archived' is distinct from 'true'::jsonb), '[]'::jsonb))
      order by lower(m.display_name), m.user_id)
    from public.managed_campaign_members m where m.campaign_id = p_campaign and m.user_id <> auth.uid()
  ), '[]'::jsonb);
end;
$$;

create function public.managed_campaign_get_ledger(p_campaign uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform campaign_management_private.require_access(p_campaign, null);
  return (select jsonb_build_object('data', campaign_management_private.ledger(m.ledger, c.settings), 'revision', m.revision)
    from public.managed_campaign_members m join public.managed_campaigns c on c.id = m.campaign_id
    where m.campaign_id = p_campaign and m.user_id = auth.uid());
end;
$$;

create function public.managed_campaign_save_ledger(p_campaign uuid, p_ledger jsonb, p_armies jsonb, p_revision integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := auth.uid();
  v_settings jsonb;
  v_revision integer;
begin
  perform campaign_management_private.require_access(p_campaign, null, true);
  select c.settings into v_settings from public.managed_campaigns c where c.id = p_campaign;
  if p_ledger is null then raise exception 'The campaign ledger is required.'; end if;
  update public.managed_campaign_members m set ledger = campaign_management_private.ledger(p_ledger, v_settings),
    army_summaries = p_armies, revision = m.revision + 1
    where m.campaign_id = p_campaign and m.user_id = v_user and m.revision = p_revision returning m.revision into v_revision;
  if not found then
    raise exception 'The shared ledger changed on another device. Reopen it before saving.' using errcode = 'P0002';
  end if;

  delete from public.managed_campaign_battles stored
    where stored.campaign_id = p_campaign and stored.submitted_by = v_user and not exists (
      select 1 from jsonb_array_elements(p_ledger -> 'battles') battle
      where battle ->> 'id' = stored.id and battle -> 'shared' = 'true'::jsonb
    );
  insert into public.managed_campaign_battles as stored (campaign_id, submitted_by, id, opponent_member_id, report)
    select p_campaign, v_user, battle ->> 'id', opponent.user_id,
      jsonb_build_object('title', battle ->> 'title', 'date', battle ->> 'date', 'battleplan', battle ->> 'battleplan',
        'opponent', battle ->> 'opponent', 'result', battle ->> 'result', 'notes', battle ->> 'notes',
        'armyId', battle ->> 'armyId', 'opponentArmyId', battle ->> 'opponentArmyId',
        'opponentCampaignArmyId', case when opponent.user_id is not null then battle ->> 'opponentCampaignArmyId' end,
        'armyName', own_army.item ->> 'name', 'opponentArmyName', other_army.item ->> 'name')
    from jsonb_array_elements(p_ledger -> 'battles') battle
    left join public.managed_campaign_members opponent on opponent.campaign_id = p_campaign
      and opponent.user_id <> v_user and opponent.user_id::text = battle ->> 'opponentMemberId'
    left join lateral (
      select a as item from jsonb_array_elements(p_armies) a where a ->> 'id' = battle ->> 'armyId' limit 1
    ) own_army on true
    left join lateral (
      select a as item from jsonb_array_elements(case when opponent.user_id is null then p_armies else opponent.army_summaries end) a
        where a ->> 'id' = case when opponent.user_id is null then battle ->> 'opponentArmyId' else battle ->> 'opponentCampaignArmyId' end limit 1
    ) other_army on true
    where battle -> 'shared' = 'true'::jsonb and nullif(battle ->> 'id', '') is not null
    on conflict (campaign_id, submitted_by, id) do update set opponent_member_id = excluded.opponent_member_id,
      report = excluded.report || jsonb_build_object(
        'armyName', case when stored.report ->> 'armyId' = excluded.report ->> 'armyId'
          then coalesce(stored.report ->> 'armyName', excluded.report ->> 'armyName') else excluded.report ->> 'armyName' end,
        'opponentArmyName', case when stored.opponent_member_id is not distinct from excluded.opponent_member_id
            and stored.report ->> 'opponentArmyId' is not distinct from excluded.report ->> 'opponentArmyId'
            and stored.report ->> 'opponentCampaignArmyId' is not distinct from excluded.report ->> 'opponentCampaignArmyId'
          then coalesce(stored.report ->> 'opponentArmyName', excluded.report ->> 'opponentArmyName')
          else excluded.report ->> 'opponentArmyName' end
      );
  return jsonb_build_object('revision', v_revision);
end;
$$;

create function public.managed_campaign_update_settings(p_campaign uuid, p_settings jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform campaign_management_private.require_access(p_campaign, array['owner', 'master'], true);
  update public.managed_campaigns c set settings = campaign_management_private.settings(p_settings) where c.id = p_campaign;
end;
$$;

create function public.managed_campaign_update_province(p_campaign uuid, p_province integer, p_name text, p_owner uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform campaign_management_private.require_access(p_campaign, array['owner', 'master', 'moderator'], true);
  if char_length(coalesce(btrim(p_name), '')) not between 1 and 120 then
    raise exception 'Enter a province name between 1 and 120 characters.';
  end if;
  if p_owner is not null and not exists (select 1 from public.managed_campaign_members m
    where m.campaign_id = p_campaign and m.user_id = p_owner) then
    raise exception 'The province owner must be a member of this campaign.';
  end if;
  update public.managed_campaign_provinces p set name = btrim(p_name), owner_id = p_owner
    where p.campaign_id = p_campaign and p.id = p_province;
  if not found then raise exception 'That province is no longer available.'; end if;
  update public.managed_campaign_members m set first_conquest_allowed = false
    where m.campaign_id = p_campaign and m.user_id = p_owner and m.first_conquest_allowed;
end;
$$;

create function public.managed_campaign_allow_first_conquest(p_campaign uuid, p_member uuid, p_enabled boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform campaign_management_private.require_access(p_campaign, array['owner', 'master', 'moderator'], true);
  if p_enabled and exists (select 1 from public.managed_campaign_provinces p
    where p.campaign_id = p_campaign and p.owner_id = p_member) then
    raise exception 'This player already owns a province.';
  end if;
  update public.managed_campaign_members m set first_conquest_allowed = p_enabled
    where m.campaign_id = p_campaign and m.user_id = p_member;
  if not found then raise exception 'That player is no longer in the campaign.'; end if;
end;
$$;

create function public.managed_campaign_claim_province(p_campaign uuid, p_province integer) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := auth.uid();
begin
  perform campaign_management_private.require_access(p_campaign, null, true);
  if not exists (select 1 from public.managed_campaign_members m
    where m.campaign_id = p_campaign and m.user_id = v_user and m.first_conquest_allowed)
    or exists (select 1 from public.managed_campaign_provinces p where p.campaign_id = p_campaign and p.owner_id = v_user) then
    raise exception 'A Campaign Master or Moderator must allow your first conquest.' using errcode = '42501';
  end if;
  update public.managed_campaign_provinces p set owner_id = v_user
    where p.campaign_id = p_campaign and p.id = p_province and p.owner_id is null;
  if not found then raise exception 'That province is already owned or no longer available.'; end if;
  update public.managed_campaign_members m set first_conquest_allowed = false
    where m.campaign_id = p_campaign and m.user_id = v_user;
end;
$$;

create function public.managed_campaign_set_moderator(p_campaign uuid, p_member uuid, p_enabled boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform campaign_management_private.require_access(p_campaign, array['owner', 'master', 'moderator'], true);
  update public.managed_campaign_members m set role = case when p_enabled then 'moderator' else 'player' end
    where m.campaign_id = p_campaign and m.user_id = p_member and m.role in ('player', 'moderator');
  if not found then raise exception 'Campaign Masters cannot be changed through Moderator settings.'; end if;
end;
$$;

create function public.managed_campaign_set_co_master(p_campaign uuid, p_member uuid, p_enabled boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform campaign_management_private.require_access(p_campaign, array['owner'], true);
  if p_enabled and exists (select 1 from public.managed_campaign_members m
    where m.campaign_id = p_campaign and m.role = 'master' and m.user_id <> p_member) then
    raise exception 'Remove the current co-master before appointing another.';
  end if;
  update public.managed_campaign_members m set role = case when p_enabled then 'master' else 'moderator' end
    where m.campaign_id = p_campaign and m.user_id = p_member and m.role <> 'owner' and (p_enabled or m.role = 'master');
  if not found then raise exception 'Choose an eligible member as co-master.'; end if;
end;
$$;

create function public.managed_campaign_transfer_master(p_campaign uuid, p_member uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform campaign_management_private.require_access(p_campaign, array['owner'], true);
  if p_member = auth.uid() then return; end if;
  update public.managed_campaign_members m set role = 'moderator'
    where m.campaign_id = p_campaign and m.user_id = auth.uid();
  update public.managed_campaign_members m set role = 'owner'
    where m.campaign_id = p_campaign and m.user_id = p_member;
  if not found then raise exception 'Choose a campaign member to receive ownership.'; end if;
end;
$$;

revoke execute on all functions in schema campaign_management_private from public, anon, authenticated;
revoke execute on function public.managed_campaign_create(jsonb, integer, jsonb, jsonb),
  public.managed_campaign_join(text, jsonb, jsonb), public.managed_campaign_list(), public.managed_campaign_get(uuid),
  public.managed_campaign_opponents(uuid), public.managed_campaign_get_ledger(uuid),
  public.managed_campaign_save_ledger(uuid, jsonb, jsonb, integer), public.managed_campaign_update_settings(uuid, jsonb),
  public.managed_campaign_update_province(uuid, integer, text, uuid), public.managed_campaign_allow_first_conquest(uuid, uuid, boolean),
  public.managed_campaign_claim_province(uuid, integer), public.managed_campaign_set_moderator(uuid, uuid, boolean),
  public.managed_campaign_set_co_master(uuid, uuid, boolean), public.managed_campaign_transfer_master(uuid, uuid) from public, anon, authenticated;
grant execute on function public.managed_campaign_create(jsonb, integer, jsonb, jsonb),
  public.managed_campaign_join(text, jsonb, jsonb), public.managed_campaign_list(), public.managed_campaign_get(uuid),
  public.managed_campaign_opponents(uuid), public.managed_campaign_get_ledger(uuid),
  public.managed_campaign_save_ledger(uuid, jsonb, jsonb, integer), public.managed_campaign_update_settings(uuid, jsonb),
  public.managed_campaign_update_province(uuid, integer, text, uuid), public.managed_campaign_allow_first_conquest(uuid, uuid, boolean),
  public.managed_campaign_claim_province(uuid, integer), public.managed_campaign_set_moderator(uuid, uuid, boolean),
  public.managed_campaign_set_co_master(uuid, uuid, boolean), public.managed_campaign_transfer_master(uuid, uuid) to authenticated;

notify pgrst, 'reload schema';
commit;
