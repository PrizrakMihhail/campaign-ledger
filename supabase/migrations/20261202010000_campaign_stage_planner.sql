begin;

-- Each generated Kingdom is one block of four province IDs, with one keep.
alter table public.managed_campaign_provinces
  add column kingdom_block integer generated always as ((id - 1) / 4) stored;

create function campaign_management_private.starting_kingdoms(p_campaign uuid)
returns table (id integer, provinces integer[], is_free boolean)
language sql stable set search_path = '' as $$
  select keep.id, array_agg(p.id order by p.id), bool_and(p.owner_id is null)
  from public.managed_campaign_provinces keep
  join public.managed_campaign_provinces p using (campaign_id, kingdom_block)
  where keep.campaign_id = p_campaign and keep.kingdom
  group by keep.id, keep.neighbors
  having count(*) = 4 and count(*) filter (where p.kingdom) = 1
    and array_agg(p.id) filter (where not p.kingdom) <@ keep.neighbors
$$;

create or replace function campaign_management_private.assign_kingdom(p_campaign uuid, p_member uuid)
returns void language sql set search_path = '' as $$
  update public.managed_campaign_provinces p set owner_id = p_member
  where p.campaign_id = p_campaign and p.id in (
    select unnest(chosen.provinces)
    from (
      select k.provinces from campaign_management_private.starting_kingdoms(p_campaign) k
      where k.is_free order by random() limit 1
    ) chosen
  )
$$;

create table public.managed_campaign_stages (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references public.managed_campaigns(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 80),
  scheduled_start timestamptz,
  scheduled_end timestamptz,
  started_at timestamptz,
  ended_at timestamptz,
  unique (campaign_id, id),
  check (scheduled_end is null or scheduled_start is null or scheduled_end > scheduled_start),
  check (ended_at is null or (started_at is not null and ended_at >= started_at))
);

create unique index managed_campaign_active_stage on public.managed_campaign_stages(campaign_id)
  where started_at is not null and ended_at is null;
create unique index managed_campaign_next_stage on public.managed_campaign_stages(campaign_id)
  where started_at is null;
create index managed_campaign_ended_stages on public.managed_campaign_stages(campaign_id, ended_at desc)
  where ended_at is not null;

create table public.managed_campaign_stage_pairings (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null,
  stage_id uuid not null,
  player_one uuid not null,
  player_two uuid not null,
  battleplan text not null default '' check (char_length(battleplan) <= 120),
  created_at timestamptz not null default now(),
  foreign key (campaign_id, stage_id) references public.managed_campaign_stages(campaign_id, id) on delete cascade,
  foreign key (campaign_id, player_one) references public.managed_campaign_members(campaign_id, user_id) on delete cascade,
  foreign key (campaign_id, player_two) references public.managed_campaign_members(campaign_id, user_id) on delete cascade,
  unique (stage_id, player_one, player_two),
  check (player_one < player_two)
);

alter table public.managed_campaign_stages enable row level security;
alter table public.managed_campaign_stage_pairings enable row level security;
revoke all on table public.managed_campaign_stages, public.managed_campaign_stage_pairings from public, anon, authenticated;

insert into public.managed_campaign_stages (campaign_id, name, started_at)
select id, coalesce(nullif(btrim(settings ->> 'stage'), ''), 'Opening'), created_at
from public.managed_campaigns;

create function campaign_management_private.seed_stage() returns trigger
language plpgsql set search_path = '' as $$
begin
  insert into public.managed_campaign_stages(campaign_id, name) values (new.id, 'Opening');
  return new;
end;
$$;

create trigger managed_campaign_seed_stage after insert on public.managed_campaigns
  for each row execute function campaign_management_private.seed_stage();

-- Reconcile against database time on reads and writes, including when everyone was offline.
create function campaign_management_private.advance_stages(p_campaign uuid) returns void
language plpgsql set search_path = '' as $$
begin
  if not exists (
    select 1 from public.managed_campaign_stages s where s.campaign_id = p_campaign
      and s.ended_at is null and (
        (s.started_at is not null and s.scheduled_end <= now())
        or (s.started_at is null and s.scheduled_start <= now() and not exists (
          select 1 from public.managed_campaign_stages a
          where a.campaign_id = p_campaign and a.started_at is not null and a.ended_at is null
        ))
      )
  ) then return; end if;

  perform id from public.managed_campaigns where id = p_campaign for update;
  update public.managed_campaign_stages set ended_at = greatest(started_at, scheduled_end)
    where campaign_id = p_campaign and started_at is not null and ended_at is null and scheduled_end <= now();

  update public.managed_campaign_stages set started_at = greatest(scheduled_start, (
    select max(last.ended_at) from public.managed_campaign_stages last where last.campaign_id = p_campaign
  ))
    where campaign_id = p_campaign and started_at is null and scheduled_start <= now()
      and not exists (select 1 from public.managed_campaign_stages a
        where a.campaign_id = p_campaign and a.started_at is not null and a.ended_at is null);

  update public.managed_campaign_stages set ended_at = greatest(started_at, scheduled_end)
    where campaign_id = p_campaign and started_at is not null and ended_at is null and scheduled_end <= now();
end;
$$;

create function campaign_management_private.stage_json(s public.managed_campaign_stages) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('id', s.id, 'name', s.name, 'scheduledStart', s.scheduled_start, 'scheduledEnd', s.scheduled_end,
    'startedAt', s.started_at, 'endedAt', s.ended_at, 'pairings', coalesce((
      select jsonb_agg(jsonb_build_object('id', p.id, 'playerOne', p.player_one, 'playerTwo', p.player_two,
        'battleplan', p.battleplan) order by p.created_at, p.id)
      from public.managed_campaign_stage_pairings p where p.stage_id = s.id
    ), '[]'::jsonb))
$$;

alter function public.managed_campaign_get(uuid) rename to managed_campaign_get_base;
revoke execute on function public.managed_campaign_get_base(uuid) from public, anon, authenticated;

create function public.managed_campaign_get(p_campaign uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_result jsonb;
  v_active jsonb;
  v_next jsonb;
  v_previous jsonb;
begin
  perform campaign_management_private.require_access(p_campaign, null);
  perform campaign_management_private.advance_stages(p_campaign);
  v_result := public.managed_campaign_get_base(p_campaign);
  select campaign_management_private.stage_json(s) into v_active from public.managed_campaign_stages s
    where s.campaign_id = p_campaign and s.started_at is not null and s.ended_at is null;
  select campaign_management_private.stage_json(s) into v_next from public.managed_campaign_stages s
    where s.campaign_id = p_campaign and s.started_at is null;
  select campaign_management_private.stage_json(s) into v_previous from public.managed_campaign_stages s
    where s.campaign_id = p_campaign and s.ended_at is not null order by s.ended_at desc, s.started_at desc, s.id limit 1;
  return jsonb_set(v_result, '{settings,stage}', to_jsonb(coalesce(v_active ->> 'name', 'No active stage'))) ||
    jsonb_build_object('stages', jsonb_build_object('active', v_active, 'next', v_next, 'previous', v_previous, 'asOf', now()), 'provinces', coalesce((
      select jsonb_agg(p.data || jsonb_build_object('kingdomId', k.id) order by p.position)
      from jsonb_array_elements(v_result -> 'provinces') with ordinality as p(data, position)
      left join campaign_management_private.starting_kingdoms(p_campaign) k on (p.data ->> 'id')::integer = any(k.provinces)
    ), '[]'::jsonb));
end;
$$;

create or replace function public.managed_campaign_update_settings(p_campaign uuid, p_settings jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform campaign_management_private.require_access(p_campaign, array['owner', 'master'], true);
  update public.managed_campaigns c set settings = campaign_management_private.settings(
    p_settings || jsonb_build_object('location', c.settings -> 'location', 'stage', c.settings -> 'stage'))
    where c.id = p_campaign;
end;
$$;

create function public.managed_campaign_save_stage(
  p_campaign uuid, p_stage uuid, p_name text, p_start timestamptz, p_end timestamptz
) returns void language plpgsql security definer set search_path = '' as $$
declare
  v_stage public.managed_campaign_stages%rowtype;
begin
  perform campaign_management_private.require_access(p_campaign, array['owner', 'master', 'moderator'], true);
  perform campaign_management_private.advance_stages(p_campaign);
  if char_length(coalesce(btrim(p_name), '')) not between 1 and 80 then
    raise exception 'Enter a stage name between 1 and 80 characters.';
  end if;
  if p_stage is not null then
    select * into v_stage from public.managed_campaign_stages
      where id = p_stage and campaign_id = p_campaign and ended_at is null;
    if not found then raise exception 'This stage can no longer be edited.'; end if;
  elsif exists (select 1 from public.managed_campaign_stages where campaign_id = p_campaign and started_at is null) then
    raise exception 'A next stage already exists. Refresh the planner to edit it.';
  end if;

  if v_stage.started_at is not null then p_start := v_stage.scheduled_start; end if;
  if p_end <= greatest(coalesce(p_start, now()), v_stage.started_at) then
    raise exception 'The scheduled end must be after the start.';
  end if;

  if p_stage is null then
    insert into public.managed_campaign_stages(campaign_id, name, scheduled_start, scheduled_end)
      values (p_campaign, btrim(p_name), p_start, p_end);
  else
    update public.managed_campaign_stages set name = btrim(p_name), scheduled_start = p_start, scheduled_end = p_end
      where id = p_stage;
  end if;
  perform campaign_management_private.advance_stages(p_campaign);
end;
$$;

create function public.managed_campaign_transition_stage(p_campaign uuid, p_stage uuid, p_action text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform campaign_management_private.require_access(p_campaign, array['owner', 'master', 'moderator'], true);
  perform campaign_management_private.advance_stages(p_campaign);
  if p_action = 'start' then
    if exists (select 1 from public.managed_campaign_stages
      where campaign_id = p_campaign and started_at is not null and ended_at is null) then
      raise exception 'End the current stage before starting the next one.';
    end if;
    update public.managed_campaign_stages set started_at = now(), scheduled_start = null
      where campaign_id = p_campaign and id = p_stage and started_at is null
        and (scheduled_end is null or scheduled_end > now());
  elsif p_action = 'end' then
    update public.managed_campaign_stages set ended_at = now()
      where campaign_id = p_campaign and id = p_stage and started_at is not null and ended_at is null;
  else
    raise exception 'Choose a valid stage action.';
  end if;
  if not found then raise exception 'This stage has changed. Refresh the planner or adjust its schedule.'; end if;
  perform campaign_management_private.advance_stages(p_campaign);
end;
$$;

create function public.managed_campaign_save_pairing(
  p_campaign uuid, p_stage uuid, p_pairing uuid, p_one uuid, p_two uuid, p_battleplan text
) returns void language plpgsql security definer set search_path = '' as $$
declare
  v_one uuid := least(p_one, p_two);
  v_two uuid := greatest(p_one, p_two);
begin
  perform campaign_management_private.require_access(p_campaign, array['owner', 'master', 'moderator'], true);
  perform campaign_management_private.advance_stages(p_campaign);
  if not exists (select 1 from public.managed_campaign_stages where campaign_id = p_campaign and id = p_stage and ended_at is null) then
    raise exception 'This stage can no longer be edited.';
  end if;
  if p_one is null or p_two is null or p_one = p_two or (
    select count(*) from public.managed_campaign_members where campaign_id = p_campaign and user_id in (p_one, p_two)
  ) <> 2 then
    raise exception 'Choose two different members of this campaign.';
  end if;
  if exists (select 1 from public.managed_campaign_stage_pairings
    where stage_id = p_stage and player_one = v_one and player_two = v_two and id is distinct from p_pairing) then
    raise exception 'These players are already paired for this stage.';
  end if;
  if p_pairing is null then
    insert into public.managed_campaign_stage_pairings(campaign_id, stage_id, player_one, player_two, battleplan)
      values (p_campaign, p_stage, v_one, v_two, btrim(coalesce(p_battleplan, '')));
  else
    update public.managed_campaign_stage_pairings set player_one = v_one, player_two = v_two, battleplan = btrim(coalesce(p_battleplan, ''))
      where campaign_id = p_campaign and stage_id = p_stage and id = p_pairing;
    if not found then raise exception 'This pairing no longer exists.'; end if;
  end if;
end;
$$;

create function public.managed_campaign_remove_pairing(p_campaign uuid, p_stage uuid, p_pairing uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform campaign_management_private.require_access(p_campaign, array['owner', 'master', 'moderator'], true);
  perform campaign_management_private.advance_stages(p_campaign);
  delete from public.managed_campaign_stage_pairings p using public.managed_campaign_stages s
    where p.campaign_id = p_campaign and p.stage_id = p_stage and p.id = p_pairing
      and s.id = p.stage_id and s.ended_at is null;
  if not found then raise exception 'This pairing can no longer be removed.'; end if;
end;
$$;

revoke execute on all functions in schema campaign_management_private from public, anon, authenticated;
revoke execute on function public.managed_campaign_get(uuid),
  public.managed_campaign_save_stage(uuid, uuid, text, timestamptz, timestamptz),
  public.managed_campaign_transition_stage(uuid, uuid, text),
  public.managed_campaign_save_pairing(uuid, uuid, uuid, uuid, uuid, text),
  public.managed_campaign_remove_pairing(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.managed_campaign_get(uuid),
  public.managed_campaign_save_stage(uuid, uuid, text, timestamptz, timestamptz),
  public.managed_campaign_transition_stage(uuid, uuid, text),
  public.managed_campaign_save_pairing(uuid, uuid, uuid, uuid, uuid, text),
  public.managed_campaign_remove_pairing(uuid, uuid, uuid) to authenticated;

notify pgrst, 'reload schema';
commit;
