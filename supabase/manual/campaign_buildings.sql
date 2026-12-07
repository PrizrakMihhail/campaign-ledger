begin;

create or replace function campaign_management_private.settings(p_settings jsonb) returns jsonb
language plpgsql immutable set search_path = '' as $$
declare
  v_addons jsonb := p_settings -> 'addons';
begin
  if jsonb_typeof(p_settings) is distinct from 'object'
    or char_length(coalesce(btrim(p_settings ->> 'name'), '')) not between 1 and 120
    or char_length(coalesce(btrim(p_settings ->> 'stage'), '')) > 80
    or jsonb_typeof(p_settings -> 'pointsLimit') is distinct from 'number'
    or (p_settings ->> 'pointsLimit')::numeric < 1 then
    raise exception 'Enter a campaign name, stage, and valid points reference.';
  end if;
  if v_addons is not null and (jsonb_typeof(v_addons) <> 'object'
    or (v_addons ? 'map' and jsonb_typeof(v_addons -> 'map') <> 'boolean')
    or (v_addons ? 'battlepacks' and jsonb_typeof(v_addons -> 'battlepacks') <> 'boolean')
    or (v_addons ? 'buildings' and jsonb_typeof(v_addons -> 'buildings') <> 'boolean')) then
    raise exception 'Choose valid campaign add-ons.';
  end if;
  v_addons := coalesce(v_addons, '{}'::jsonb);
  v_addons := jsonb_strip_nulls(jsonb_build_object('map', v_addons -> 'map', 'battlepacks', v_addons -> 'battlepacks', 'buildings', v_addons -> 'buildings'));
  return jsonb_build_object(
    'name', btrim(p_settings ->> 'name'), 'stage', coalesce(nullif(btrim(p_settings ->> 'stage'), ''), 'Opening'),
    'pack', coalesce(p_settings ->> 'pack', 'Ascension'), 'location', coalesce(p_settings ->> 'location', ''),
    'resource', coalesce(p_settings ->> 'resource', ''), 'pointsLimit', p_settings -> 'pointsLimit',
    'notes', coalesce(p_settings ->> 'notes', '')
  ) || case when v_addons = '{}'::jsonb then '{}'::jsonb else jsonb_build_object('addons', v_addons) end;
end;
$$;

create table if not exists public.managed_campaign_buildings (
  campaign_id uuid not null references public.managed_campaigns(id) on delete cascade,
  stage_id uuid not null,
  built_by uuid not null,
  province_id integer not null,
  kind text not null check (kind in ('fortress', 'infirmary', 'trade-route')),
  built_at timestamptz not null default now(),
  primary key (campaign_id, province_id, kind),
  unique (campaign_id, stage_id, built_by),
  foreign key (campaign_id, stage_id) references public.managed_campaign_stages(campaign_id, id) on delete cascade,
  foreign key (campaign_id, province_id) references public.managed_campaign_provinces(campaign_id, id) on delete cascade
);
alter table public.managed_campaign_buildings enable row level security;
revoke all on table public.managed_campaign_buildings from public, anon, authenticated;

create or replace function public.managed_campaign_buildings(p_campaign uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform campaign_management_private.require_access(p_campaign, null);
  return coalesce((select jsonb_agg(jsonb_build_object('stageId', stage_id, 'builtBy', built_by,
    'provinceId', province_id, 'kind', kind, 'date', (built_at at time zone 'UTC')::date)
    order by built_at, province_id, kind)
    from public.managed_campaign_buildings where campaign_id = p_campaign), '[]'::jsonb);
end;
$$;

create or replace function public.managed_campaign_build(
  p_campaign uuid, p_stage uuid, p_province integer, p_kind text, p_army text, p_revision integer
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := auth.uid();
  v_settings jsonb;
  v_ledger jsonb;
  v_armies jsonb;
  v_army jsonb;
  v_path text[];
  v_province public.managed_campaign_provinces%rowtype;
  v_cost integer;
  v_title text;
  v_total numeric;
  v_new_revision integer;
begin
  perform campaign_management_private.require_access(p_campaign, null, true);
  select settings into v_settings from public.managed_campaigns where id = p_campaign;
  if not campaign_management_private.atlas_enabled(p_campaign)
    or v_settings #> '{addons,buildings}' is distinct from 'true'::jsonb then
    raise exception 'Province buildings are disabled for this campaign.';
  end if;
  perform campaign_management_private.advance_stages(p_campaign);
  if not exists (select 1 from public.managed_campaign_stages s where s.campaign_id = p_campaign and s.id = p_stage
    and s.started_at is not null and s.ended_at is null) then
    raise exception 'Choose the active campaign stage.';
  end if;

  select * into v_province from public.managed_campaign_provinces where campaign_id = p_campaign and id = p_province;
  if not found or v_province.owner_id is distinct from v_user then raise exception 'Choose a province you control.'; end if;
  case p_kind
    when 'fortress' then v_title := 'Fortress'; v_cost := 50;
      if not v_province.kingdom then raise exception 'A Fortress requires a capital province.'; end if;
    when 'infirmary' then v_title := 'Infirmary'; v_cost := 30;
    when 'trade-route' then v_title := 'Trade Route'; v_cost := 25;
      if nullif(btrim(v_settings ->> 'resource'), '') is null then raise exception 'A Trade Route requires a campaign resource.'; end if;
    else raise exception 'Choose a valid building.';
  end case;
  if exists (select 1 from public.managed_campaign_buildings b where b.campaign_id = p_campaign and b.stage_id = p_stage and b.built_by = v_user)
    then raise exception 'You can only build once per campaign stage.'; end if;
  if exists (select 1 from public.managed_campaign_buildings b where b.campaign_id = p_campaign and b.province_id = p_province and b.kind = p_kind)
    then raise exception 'That province already has this building.'; end if;

  select ledger, army_summaries into v_ledger, v_armies from public.managed_campaign_members
    where campaign_id = p_campaign and user_id = v_user and revision = p_revision;
  if not found then raise exception 'The shared ledger changed on another device. Reopen it before building.' using errcode = 'P0002'; end if;
  select a.value, array['armies', (a.position - 1)::text, 'ledger'] into v_army, v_path
    from jsonb_array_elements(v_ledger -> 'armies') with ordinality as a(value, position)
    where a.value ->> 'id' = p_army and a.value -> 'archived' is distinct from 'true'::jsonb;
  if not found then raise exception 'Choose a playable warband to pay the construction cost.'; end if;

  select coalesce((select sum((entry ->> 'delta')::numeric) from jsonb_array_elements(v_army -> 'ledger') entry
    where entry ->> 'kind' is distinct from 'resource'), 0) +
    coalesce((select sum(case when battle ->> 'armyId' = p_army then (battle ->> 'delta')::numeric
      when battle ->> 'opponentArmyId' = p_army then (battle ->> 'oppDelta')::numeric else 0 end)
      from jsonb_array_elements(v_ledger -> 'battles') battle), 0)
    into v_total;
  if v_total < v_cost then raise exception 'This warband has insufficient Glory Points.'; end if;

  insert into public.managed_campaign_buildings(campaign_id, stage_id, built_by, province_id, kind)
    values (p_campaign, p_stage, v_user, p_province, p_kind);
  v_ledger := jsonb_set(v_ledger, v_path, coalesce(v_army -> 'ledger', '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
    'id', gen_random_uuid(), 'date', (now() at time zone 'UTC')::date, 'reason', 'Built ' || v_title || ' · ' || v_province.name,
    'kind', 'glory', 'source', 'building', 'delta', -v_cost)));
  select coalesce(jsonb_agg(case when a.value ->> 'id' = p_army
    then a.value || jsonb_build_object('glory', v_total - v_cost) else a.value end order by a.position), '[]'::jsonb)
    into v_armies from jsonb_array_elements(v_armies) with ordinality as a(value, position);

  update public.managed_campaign_members set ledger = v_ledger, army_summaries = v_armies, revision = revision + 1
    where campaign_id = p_campaign and user_id = v_user returning revision into v_new_revision;
  return jsonb_build_object('revision', v_new_revision, 'data', v_ledger || jsonb_build_object('campaign', v_settings - 'stage'));
end;
$$;

revoke execute on function public.managed_campaign_buildings(uuid),
  public.managed_campaign_build(uuid, uuid, integer, text, text, integer) from public, anon, authenticated;
grant execute on function public.managed_campaign_buildings(uuid),
  public.managed_campaign_build(uuid, uuid, integer, text, text, integer) to authenticated;

notify pgrst, 'reload schema';
commit;
