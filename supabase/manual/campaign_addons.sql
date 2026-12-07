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

create or replace function campaign_management_private.atlas_enabled(p_campaign uuid) returns boolean
language sql stable set search_path = '' as $$
  select coalesce((select c.settings #> '{addons,map}' is distinct from 'false'::jsonb
    from public.managed_campaigns c where c.id = p_campaign), false)
$$;
revoke all on function campaign_management_private.atlas_enabled(uuid) from public, anon, authenticated;

create or replace function campaign_management_private.assign_starting_provinces(p_campaign uuid, p_member uuid)
returns void language sql set search_path = '' as $$
  update public.managed_campaign_provinces p set owner_id = p_member
  where p.campaign_id = p_campaign and p.id in (
    select unnest(chosen.provinces)
    from (
      select k.provinces from campaign_management_private.starting_kingdoms(p_campaign) k
      where k.is_free and campaign_management_private.atlas_enabled(p_campaign)
      order by random() limit 1
    ) chosen
  )
$$;
revoke all on function campaign_management_private.assign_starting_provinces(uuid, uuid) from public, anon, authenticated;

create or replace function public.managed_campaign_update_settings(p_campaign uuid, p_settings jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_world text := p_settings ->> 'worldType';
  v_name text := btrim(coalesce(p_settings ->> 'worldName', ''));
  v_atlas_enabled boolean;
  v_member uuid;
  v_settings jsonb;
begin
  perform campaign_management_private.require_access(p_campaign, array['owner', 'master'], true);
  if (v_world is not null and v_world not in ('classic','old-world','aqshy','azyr','chamon','ghur','ghyran','hysh','shyish','ulgu'))
    or char_length(v_name) > 80 then raise exception 'Choose a valid world type and name.'; end if;

  v_atlas_enabled := campaign_management_private.atlas_enabled(p_campaign);
  v_settings := campaign_management_private.settings(p_settings);
  update public.managed_campaigns c
    set settings = campaign_management_private.settings(v_settings || jsonb_build_object(
      'stage', c.settings -> 'stage', 'location', case when v_world is null then c.settings -> 'location' else p_settings -> 'location' end,
      'addons', coalesce(c.settings -> 'addons', '{}'::jsonb) || coalesce(v_settings -> 'addons', '{}'::jsonb))),
      map_style = c.map_style || case when p_settings ? 'worldName' then jsonb_build_object('worldName', v_name) else '{}'::jsonb end
        || case when v_world is null then '{}'::jsonb else jsonb_build_object('theme', v_world, 'worldType', v_world) end
    where c.id = p_campaign;

  if not v_atlas_enabled and campaign_management_private.atlas_enabled(p_campaign) then
    for v_member in select m.user_id from public.managed_campaign_members m
      where m.campaign_id = p_campaign and m.left_at is null and not exists (
        select 1 from public.managed_campaign_provinces p where p.campaign_id = p_campaign and p.owner_id = m.user_id)
      order by case when m.role = 'owner' then 0 else 1 end, m.joined_at, m.user_id
    loop
      perform campaign_management_private.assign_starting_provinces(p_campaign, v_member);
      update public.managed_campaign_members m set first_conquest_allowed = false
        where m.campaign_id = p_campaign and m.user_id = v_member and exists (
          select 1 from public.managed_campaign_provinces p where p.campaign_id = p_campaign and p.owner_id = m.user_id);
    end loop;
  end if;
end;
$$;

create or replace function public.managed_campaign_update_province(p_campaign uuid, p_province integer, p_name text, p_owner uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform campaign_management_private.require_access(p_campaign, array['owner', 'master', 'moderator'], true);
  if not campaign_management_private.atlas_enabled(p_campaign) then raise exception 'The campaign atlas is disabled.'; end if;
  if char_length(coalesce(btrim(p_name), '')) not between 1 and 120 then
    raise exception 'Enter a province name between 1 and 120 characters.';
  end if;
  if p_owner is not null and not exists (select 1 from public.managed_campaign_members m
    where m.campaign_id = p_campaign and m.user_id = p_owner and m.left_at is null) then
    raise exception 'The province owner must be an active member of this campaign.';
  end if;
  update public.managed_campaign_provinces p set name = btrim(p_name), owner_id = p_owner
    where p.campaign_id = p_campaign and p.id = p_province;
  if not found then raise exception 'That province is no longer available.'; end if;
  update public.managed_campaign_members m set first_conquest_allowed = false
    where m.campaign_id = p_campaign and m.user_id = p_owner and m.first_conquest_allowed;
end;
$$;

create or replace function public.managed_campaign_allow_first_conquest(p_campaign uuid, p_member uuid, p_enabled boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform campaign_management_private.require_access(p_campaign, array['owner', 'master', 'moderator'], true);
  if not campaign_management_private.atlas_enabled(p_campaign) then raise exception 'The campaign atlas is disabled.'; end if;
  if p_enabled and exists (select 1 from public.managed_campaign_provinces p
    where p.campaign_id = p_campaign and p.owner_id = p_member) then
    raise exception 'This player already owns a province.';
  end if;
  update public.managed_campaign_members m set first_conquest_allowed = p_enabled
    where m.campaign_id = p_campaign and m.user_id = p_member and m.left_at is null;
  if not found then raise exception 'That player is no longer in the campaign.'; end if;
end;
$$;

create or replace function public.managed_campaign_claim_province(p_campaign uuid, p_province integer) returns void
language plpgsql security definer set search_path = '' as $$
declare v_user uuid := auth.uid();
begin
  perform campaign_management_private.require_access(p_campaign, null, true);
  if not campaign_management_private.atlas_enabled(p_campaign) then raise exception 'The campaign atlas is disabled.'; end if;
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

create or replace function public.managed_campaign_opponent_roster(p_campaign uuid, p_member uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform campaign_management_private.require_access(p_campaign, null);
  return (
    select (a - 'ledger' - 'quests' - 'notes' - 'battleView' - 'battleViewQuestPoints' - 'battleRounds') ||
      jsonb_build_object('units', coalesce((
        select jsonb_agg(u - 'notes' - 'scars' - 'renown' - 'renownTarget' - 'battleScars' - 'rank')
        from jsonb_array_elements(a -> 'units') u where u ->> 'status' is distinct from 'Retired'
      ), '[]'::jsonb))
    from public.managed_campaign_members m cross join lateral jsonb_array_elements(m.ledger -> 'armies') a
    where m.campaign_id = p_campaign and m.user_id = p_member and m.left_at is null
      and a ->> 'id' = m.ledger ->> 'activeWarbandId' and a -> 'archived' is distinct from 'true'::jsonb
  );
end;
$$;

notify pgrst, 'reload schema';
commit;
