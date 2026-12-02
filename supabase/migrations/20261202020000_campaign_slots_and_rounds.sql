begin;

create table public.managed_campaign_player_slots (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references public.managed_campaigns(id) on delete cascade,
  number integer not null check (number > 0),
  unique (campaign_id, number)
);
alter table public.managed_campaign_player_slots enable row level security;
revoke all on public.managed_campaign_player_slots from public, anon, authenticated;

insert into public.managed_campaign_player_slots(campaign_id, number)
select c.id, slot from public.managed_campaigns c
cross join lateral generate_series(1, c.starting_players - (
  select count(*)::integer from public.managed_campaign_members m where m.campaign_id = c.id
)) slot;

create function campaign_management_private.seed_player_slots() returns trigger
language plpgsql set search_path = '' as $$
begin
  insert into public.managed_campaign_player_slots(campaign_id, number)
    select new.id, slot from generate_series(1, new.starting_players - 1) slot;
  return new;
end;
$$;
create trigger managed_campaign_seed_player_slots after insert on public.managed_campaigns
  for each row execute function campaign_management_private.seed_player_slots();

alter table public.managed_campaign_stage_pairings
  drop constraint managed_campaign_stage_pairings_campaign_id_player_one_fkey,
  drop constraint managed_campaign_stage_pairings_campaign_id_player_two_fkey,
  add column round_number integer check (round_number > 0);

create function campaign_management_private.remove_member_pairings() returns trigger
language plpgsql set search_path = '' as $$
begin
  delete from public.managed_campaign_stage_pairings
    where campaign_id = old.campaign_id and old.user_id in (player_one, player_two);
  return old;
end;
$$;
create trigger managed_campaign_remove_member_pairings before delete on public.managed_campaign_members
  for each row execute function campaign_management_private.remove_member_pairings();

alter function campaign_management_private.assign_kingdom(uuid, uuid) rename to assign_starting_provinces;
create function campaign_management_private.assign_kingdom(p_campaign uuid, p_member uuid) returns void
language plpgsql set search_path = '' as $$
declare
  v_slot uuid;
begin
  perform campaign_management_private.assign_starting_provinces(p_campaign, p_member);
  if exists (select 1 from public.managed_campaign_members where campaign_id = p_campaign and user_id = p_member and role = 'owner') then
    return;
  end if;
  select id into v_slot from public.managed_campaign_player_slots
    where campaign_id = p_campaign order by number limit 1 for update;
  if v_slot is null then return; end if;
  update public.managed_campaign_stage_pairings p
    set player_one = least(p_member, case when p.player_one = v_slot then p.player_two else p.player_one end),
        player_two = greatest(p_member, case when p.player_one = v_slot then p.player_two else p.player_one end)
    where p.campaign_id = p_campaign and v_slot in (p.player_one, p.player_two);
  delete from public.managed_campaign_player_slots where id = v_slot;
end;
$$;

create function campaign_management_private.stage_players(p_campaign uuid) returns setof uuid
language sql stable set search_path = '' as $$
  select user_id from public.managed_campaign_members where campaign_id = p_campaign
  union all
  select id from public.managed_campaign_player_slots where campaign_id = p_campaign
$$;

create or replace function campaign_management_private.stage_json(s public.managed_campaign_stages) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('id', s.id, 'name', s.name, 'scheduledStart', s.scheduled_start, 'scheduledEnd', s.scheduled_end,
    'startedAt', s.started_at, 'endedAt', s.ended_at, 'pairings', coalesce((
      select jsonb_agg(jsonb_build_object('id', p.id, 'playerOne', p.player_one, 'playerTwo', p.player_two,
        'battleplan', p.battleplan, 'round', p.round_number) order by p.round_number, p.created_at, p.id)
      from public.managed_campaign_stage_pairings p where p.stage_id = s.id
    ), '[]'::jsonb))
$$;

alter function public.managed_campaign_get(uuid) rename to managed_campaign_get_stages;
revoke execute on function public.managed_campaign_get_stages(uuid) from public, anon, authenticated;
create function public.managed_campaign_get(p_campaign uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_result jsonb;
begin
  v_result := public.managed_campaign_get_stages(p_campaign);
  return v_result || jsonb_build_object('placeholders', coalesce((
    select jsonb_agg(jsonb_build_object('id', id, 'name', 'Player ' || number, 'placeholder', true) order by number)
    from public.managed_campaign_player_slots where campaign_id = p_campaign
  ), '[]'::jsonb));
end;
$$;

create or replace function public.managed_campaign_save_pairing(
  p_campaign uuid, p_stage uuid, p_pairing uuid, p_one uuid, p_two uuid, p_battleplan text
) returns void language plpgsql security definer set search_path = '' as $$
declare
  v_one uuid := least(p_one, p_two);
  v_two uuid := greatest(p_one, p_two);
begin
  perform campaign_management_private.require_access(p_campaign, array['owner', 'master', 'moderator'], true);
  perform campaign_management_private.advance_stages(p_campaign);
  if not exists (select 1 from public.managed_campaign_stages where id = p_stage and campaign_id = p_campaign and ended_at is null) then
    raise exception 'This stage can no longer be edited.';
  end if;
  if p_one is null or p_two is null or p_one = p_two or (
    select count(*) from campaign_management_private.stage_players(p_campaign) player where player in (p_one, p_two)
  ) <> 2 then raise exception 'Choose two different players or player slots.'; end if;
  if exists (select 1 from public.managed_campaign_stage_pairings
    where stage_id = p_stage and player_one = v_one and player_two = v_two and id is distinct from p_pairing) then
    raise exception 'These players are already paired for this stage.';
  end if;
  if p_pairing is null then
    insert into public.managed_campaign_stage_pairings(campaign_id, stage_id, player_one, player_two, battleplan)
      values (p_campaign, p_stage, v_one, v_two, btrim(coalesce(p_battleplan, '')));
  else
    update public.managed_campaign_stage_pairings set player_one = v_one, player_two = v_two,
      battleplan = btrim(coalesce(p_battleplan, ''))
      where campaign_id = p_campaign and stage_id = p_stage and id = p_pairing
        and (round_number is null or (player_one = v_one and player_two = v_two));
    if not found then raise exception 'Round participants are fixed. Edit the battleplan or generate new rounds.'; end if;
  end if;
end;
$$;

create function public.managed_campaign_generate_pairings(p_campaign uuid, p_stage uuid, p_rounds jsonb, p_expected uuid[])
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_players uuid[];
  v_existing uuid[];
  v_rounds integer;
begin
  perform campaign_management_private.require_access(p_campaign, array['owner', 'master', 'moderator'], true);
  perform campaign_management_private.advance_stages(p_campaign);
  if not exists (select 1 from public.managed_campaign_stages where id = p_stage and campaign_id = p_campaign and ended_at is null) then
    raise exception 'This stage can no longer be edited.';
  end if;
  select coalesce(array_agg(id order by id), '{}') into v_existing
    from public.managed_campaign_stage_pairings where stage_id = p_stage;
  if v_existing is distinct from p_expected then raise exception 'Pairings changed. Refresh the planner and try again.'; end if;
  select array_agg(player) into v_players from campaign_management_private.stage_players(p_campaign) player;
  if cardinality(v_players) < 2 or jsonb_typeof(p_rounds) is distinct from 'array' then
    raise exception 'At least two players are needed.';
  end if;
  select count(distinct r.round) into v_rounds from jsonb_to_recordset(p_rounds) as r(round integer);
  if v_rounds < 1 or v_rounds > cardinality(v_players) or exists (
    select 1 from jsonb_to_recordset(p_rounds) as r(round integer, one uuid, two uuid)
    where r.round is null or r.round < 1 or r.round > v_rounds or r.one is null or r.two is null
      or r.one = r.two or not (r.one = any(v_players)) or not (r.two = any(v_players))
  ) or exists (
    select 1 from jsonb_to_recordset(p_rounds) as r(round integer, one uuid, two uuid)
    cross join lateral unnest(array[r.one, r.two]) player group by r.round, player having count(*) > 1
  ) or exists (
    select 1 from jsonb_to_recordset(p_rounds) as r(round integer, one uuid, two uuid)
    group by least(r.one,r.two), greatest(r.one,r.two) having count(*) > 1
  ) or exists (
    select 1 from jsonb_to_recordset(p_rounds) as r(round integer)
    group by r.round having count(*) <> cardinality(v_players) / 2
  ) or (cardinality(v_players) % 2 = 1 and v_rounds <> cardinality(v_players)) then
    raise exception 'The rounds are invalid or the roster changed. Refresh the planner and try again.';
  end if;
  delete from public.managed_campaign_stage_pairings where stage_id = p_stage;
  insert into public.managed_campaign_stage_pairings(campaign_id, stage_id, player_one, player_two, round_number)
    select p_campaign, p_stage, least(r.one,r.two), greatest(r.one,r.two), r.round
    from jsonb_to_recordset(p_rounds) as r(round integer, one uuid, two uuid);
end;
$$;

create or replace function public.managed_campaign_remove_pairing(p_campaign uuid, p_stage uuid, p_pairing uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform campaign_management_private.require_access(p_campaign, array['owner', 'master', 'moderator'], true);
  perform campaign_management_private.advance_stages(p_campaign);
  delete from public.managed_campaign_stage_pairings p using public.managed_campaign_stages s
    where p.campaign_id = p_campaign and p.stage_id = p_stage and p.id = p_pairing and p.round_number is null
      and s.id = p.stage_id and s.ended_at is null;
  if not found then raise exception 'Generate new rounds to replace scheduled pairings.'; end if;
end;
$$;

create or replace function public.managed_campaign_update_settings(p_campaign uuid, p_settings jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare v_world text := p_settings ->> 'worldType'; v_name text := btrim(coalesce(p_settings ->> 'worldName', ''));
begin
  perform campaign_management_private.require_access(p_campaign, array['owner', 'master'], true);
  if (v_world is not null and v_world not in ('classic','old-world','aqshy','azyr','chamon','ghur','ghyran','hysh','shyish','ulgu'))
    or char_length(v_name) > 80 then raise exception 'Choose a valid world type and name.'; end if;
  update public.managed_campaigns c
    set settings = campaign_management_private.settings(p_settings || jsonb_build_object(
      'stage', c.settings -> 'stage', 'location', case when v_world is null then c.settings -> 'location' else p_settings -> 'location' end)),
      map_style = c.map_style || case when p_settings ? 'worldName' then jsonb_build_object('worldName', v_name) else '{}'::jsonb end
        || case when v_world is null then '{}'::jsonb else jsonb_build_object('theme', v_world, 'worldType', v_world) end
    where c.id = p_campaign;
end;
$$;

alter table public.managed_campaign_members add column army_imported boolean not null default false;
update public.managed_campaign_members set army_imported = true where revision = 1 and jsonb_array_length(ledger -> 'armies') > 0;
create function campaign_management_private.flag_join_import() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.army_imported := jsonb_array_length(new.ledger -> 'armies') > 0;
  return new;
end;
$$;
create trigger managed_campaign_flag_join_import before insert on public.managed_campaign_members
  for each row execute function campaign_management_private.flag_join_import();

alter function public.managed_campaign_get_ledger(uuid) rename to managed_campaign_get_ledger_base;
revoke execute on function public.managed_campaign_get_ledger_base(uuid) from public, anon, authenticated;
create function public.managed_campaign_get_ledger(p_campaign uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_ledger jsonb;
begin
  v_ledger := public.managed_campaign_get_ledger_base(p_campaign);
  return v_ledger || jsonb_build_object('armyImported', (
    select army_imported from public.managed_campaign_members where campaign_id = p_campaign and user_id = auth.uid()
  ));
end;
$$;

create function public.managed_campaign_import_army(p_campaign uuid, p_ledger jsonb, p_armies jsonb, p_revision integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_result jsonb;
begin
  perform campaign_management_private.require_access(p_campaign, null, true);
  if exists (select 1 from public.managed_campaign_members
    where campaign_id = p_campaign and user_id = auth.uid() and army_imported) then
    raise exception 'A warband has already been imported into this ledger.';
  end if;
  v_result := public.managed_campaign_save_ledger(p_campaign, p_ledger, p_armies, p_revision);
  update public.managed_campaign_members set army_imported = true where campaign_id = p_campaign and user_id = auth.uid();
  return v_result;
end;
$$;

revoke execute on all functions in schema campaign_management_private from public, anon, authenticated;
revoke execute on function public.managed_campaign_get(uuid), public.managed_campaign_get_ledger(uuid),
  public.managed_campaign_generate_pairings(uuid, uuid, jsonb, uuid[]),
  public.managed_campaign_import_army(uuid, jsonb, jsonb, integer) from public, anon, authenticated;
grant execute on function public.managed_campaign_get(uuid), public.managed_campaign_get_ledger(uuid),
  public.managed_campaign_generate_pairings(uuid, uuid, jsonb, uuid[]),
  public.managed_campaign_import_army(uuid, jsonb, jsonb, integer) to authenticated;

notify pgrst, 'reload schema';
commit;
