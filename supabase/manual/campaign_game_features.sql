begin;

-- Apply after campaign_membership_departure.sql and campaign_addons.sql.
alter table public.managed_campaign_stage_pairings add column if not exists province_id integer;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'managed_campaign_pairing_province_fk'
    and conrelid = 'public.managed_campaign_stage_pairings'::regclass) then
    alter table public.managed_campaign_stage_pairings add constraint managed_campaign_pairing_province_fk
      foreign key (campaign_id, province_id) references public.managed_campaign_provinces (campaign_id, id);
  end if;
end;
$$;

create table if not exists public.managed_campaign_province_outcomes (
  campaign_id uuid not null references public.managed_campaigns(id) on delete cascade,
  pairing_id uuid not null,
  previous_owner_id uuid,
  owner_after_id uuid,
  decision text not null check (decision in ('keep', 'winner')),
  reviewed_by uuid not null,
  reviewed_at timestamptz not null default now(),
  game jsonb not null,
  primary key (campaign_id, pairing_id)
);

alter table public.managed_campaign_province_outcomes enable row level security;
revoke all on table public.managed_campaign_province_outcomes from public, anon, authenticated;

-- Once a province game has a report, keep the same province and players in the schedule.
create or replace function campaign_management_private.protect_province_pairing() returns trigger
language plpgsql set search_path = '' as $$
begin
  if old.province_id is not null
    and (tg_op = 'DELETE' or new.province_id is distinct from old.province_id
      or new.player_one is distinct from old.player_one or new.player_two is distinct from old.player_two)
    and exists (select 1 from public.managed_campaigns c where c.id = old.campaign_id)
    and (exists (select 1 from public.managed_campaign_battles b
      where b.campaign_id = old.campaign_id and b.report ->> 'pairingId' = old.id::text)
      or exists (select 1 from public.managed_campaign_province_outcomes o
        where o.campaign_id = old.campaign_id and o.pairing_id = old.id)) then
    raise exception 'A reported province battle cannot be moved, reassigned or removed.';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;
drop trigger if exists managed_campaign_protect_province_pairing on public.managed_campaign_stage_pairings;
create trigger managed_campaign_protect_province_pairing
  before update of province_id, player_one, player_two or delete on public.managed_campaign_stage_pairings
  for each row execute function campaign_management_private.protect_province_pairing();

create or replace function campaign_management_private.province_game_snapshots(p_campaign uuid)
returns table (pairing_id uuid, game jsonb, winner_id uuid, current_owner_id uuid, can_award boolean)
language sql stable set search_path = '' as $$
  select p.id, jsonb_build_object(
    'pairingId', p.id, 'stageId', s.id, 'stageName', s.name, 'round', p.round_number,
    'playerOne', p.player_one, 'playerTwo', p.player_two, 'battleplan', p.battleplan,
    'provinceId', v.id, 'provinceName', v.name, 'reportId', b.id, 'submittedBy', b.submitted_by,
    'reportTitle', b.report ->> 'title', 'result', b.report ->> 'result', 'winnerId', w.id,
    'currentOwnerId', v.owner_id, 'canAward', active.user_id is not null,
    'state', case when b.id is not null then 'pending'
      when s.ended_at is not null then 'closed' else 'scheduled' end
  ), w.id, v.owner_id, active.user_id is not null
  from public.managed_campaign_stage_pairings p
  join public.managed_campaign_stages s on s.campaign_id = p.campaign_id and s.id = p.stage_id
  join public.managed_campaign_provinces v on v.campaign_id = p.campaign_id and v.id = p.province_id
  left join public.managed_campaign_battles b on b.campaign_id = p.campaign_id and b.report ->> 'pairingId' = p.id::text
    and ((b.submitted_by = p.player_one and b.opponent_member_id = p.player_two)
      or (b.submitted_by = p.player_two and b.opponent_member_id = p.player_one))
  cross join lateral (select case b.report ->> 'result'
    when 'Victory' then b.submitted_by when 'Defeat' then b.opponent_member_id end as id) w
  left join public.managed_campaign_members active on active.campaign_id = p.campaign_id
    and active.user_id = w.id and active.left_at is null
  where p.campaign_id = p_campaign
$$;

create or replace function public.managed_campaign_pairing_province(p_campaign uuid, p_pairing uuid, p_province integer)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform campaign_management_private.require_access(p_campaign, array['owner', 'master', 'moderator'], true);
  if not campaign_management_private.atlas_enabled(p_campaign) then raise exception 'Enable the campaign atlas first.'; end if;
  perform campaign_management_private.advance_stages(p_campaign);
  if p_province is not null and not exists (
    select 1 from public.managed_campaign_provinces v where v.campaign_id = p_campaign and v.id = p_province
  ) then raise exception 'Choose a province from this campaign.'; end if;
  if exists (select 1 from public.managed_campaign_battles b
    where b.campaign_id = p_campaign and b.report ->> 'pairingId' = p_pairing::text)
  then raise exception 'Choose a pairing with no reported battle.'; end if;
  update public.managed_campaign_stage_pairings p set province_id = p_province
    from public.managed_campaign_stages s
    where p.campaign_id = p_campaign and p.id = p_pairing and s.id = p.stage_id and s.ended_at is null;
  if not found then raise exception 'Choose a pairing from the current or next stage.'; end if;
end;
$$;

create or replace function public.managed_campaign_resolve_province_battle(
  p_campaign uuid, p_pairing uuid, p_decision text, p_expected_owner uuid, p_expected_winner uuid
) returns void language plpgsql security definer set search_path = '' as $$
declare
  v_game record;
  v_owner_after uuid;
begin
  perform campaign_management_private.require_access(p_campaign, array['owner', 'master', 'moderator'], true);
  if not campaign_management_private.atlas_enabled(p_campaign) then raise exception 'Enable the campaign atlas first.'; end if;
  if p_decision is null or p_decision not in ('keep', 'winner') then raise exception 'Choose an outcome.'; end if;
  if exists (select 1 from public.managed_campaign_province_outcomes o
    where o.campaign_id = p_campaign and o.pairing_id = p_pairing) then
    raise exception 'This province outcome has already been reviewed.';
  end if;

  select * into v_game from campaign_management_private.province_game_snapshots(p_campaign)
    where pairing_id = p_pairing and game ->> 'state' = 'pending';
  if not found then raise exception 'A linked battle must be reported before reviewing its outcome.'; end if;
  if v_game.current_owner_id is distinct from p_expected_owner or v_game.winner_id is distinct from p_expected_winner then
    raise exception 'The province owner or battle result changed. Refresh the campaign and review again.';
  end if;
  v_owner_after := v_game.current_owner_id;
  if p_decision = 'winner' then
    if not v_game.can_award then raise exception 'The province can only be awarded to an active player who won the battle.'; end if;
    v_owner_after := v_game.winner_id;
    update public.managed_campaign_provinces set owner_id = v_owner_after
      where campaign_id = p_campaign and id = (v_game.game ->> 'provinceId')::integer;
    update public.managed_campaign_members set first_conquest_allowed = false
      where campaign_id = p_campaign and user_id = v_owner_after and first_conquest_allowed;
  end if;
  insert into public.managed_campaign_province_outcomes
    (campaign_id, pairing_id, previous_owner_id, owner_after_id, decision, reviewed_by, game)
  values (p_campaign, p_pairing, v_game.current_owner_id, v_owner_after, p_decision, auth.uid(), v_game.game);
end;
$$;

create or replace function public.managed_campaign_game_features(p_campaign uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_role text := campaign_management_private.require_access(p_campaign, null);
begin
  return jsonb_build_object(
    'provinceBattles', coalesce((
      select jsonb_agg(item.game order by item.game ->> 'stageName', item.game ->> 'pairingId')
      from (
        select g.game
        from campaign_management_private.province_game_snapshots(p_campaign) g
        where not exists (select 1 from public.managed_campaign_province_outcomes o
          where o.campaign_id = p_campaign and o.pairing_id = g.pairing_id)
        union all
        select o.game || jsonb_build_object('state', 'resolved', 'decision', o.decision,
          'previousOwnerId', o.previous_owner_id, 'ownerAfterId', o.owner_after_id, 'resolvedAt', o.reviewed_at,
          'resolvedBy', o.reviewed_by)
        from public.managed_campaign_province_outcomes o where o.campaign_id = p_campaign
      ) item
    ), '[]'::jsonb),
    'completedStages', coalesce((
      select jsonb_agg(campaign_management_private.stage_json(s) order by s.ended_at desc, s.id)
      from public.managed_campaign_stages s where s.campaign_id = p_campaign and s.ended_at is not null
    ), '[]'::jsonb),
    'pendingAftermath', case when v_role in ('owner', 'master', 'moderator') then coalesce((
      select jsonb_agg(jsonb_build_object('reportId', b.id, 'submittedBy', b.submitted_by,
        'memberId', recipient.user_id, 'title', b.report ->> 'title') order by b.report ->> 'date', b.id, b.submitted_by)
      from public.managed_campaign_battles b
      join public.managed_campaign_members recipient on recipient.campaign_id = b.campaign_id
        and recipient.user_id = b.opponent_member_id and recipient.left_at is null
      where b.campaign_id = p_campaign and not exists (
        select 1 from jsonb_array_elements(recipient.ledger -> 'battles') personal
        where personal ->> 'reviewKey' = b.submitted_by::text || '/' || b.id
      )
    ), '[]'::jsonb) else '[]'::jsonb end
  );
end;
$$;

create or replace function public.managed_campaign_export_archive(p_campaign uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_campaign jsonb;
  v_games jsonb;
begin
  perform campaign_management_private.require_access(p_campaign, array['owner', 'master', 'moderator'], true);
  v_campaign := public.managed_campaign_get(p_campaign);
  v_games := public.managed_campaign_game_features(p_campaign);
  return jsonb_build_object('format', 'ptg-shared-campaign', 'version', 1, 'exportedAt', now(),
    'campaign', (v_campaign - 'joinCode' - 'role' - 'isOwner' - 'stages') || jsonb_build_object(
      'stages', coalesce((select jsonb_agg(campaign_management_private.stage_json(s)
        order by s.started_at nulls last, s.scheduled_start nulls last, s.id)
        from public.managed_campaign_stages s where s.campaign_id = p_campaign), '[]'::jsonb),
      'provinceBattles', v_games -> 'provinceBattles'
    )
  );
end;
$$;

revoke execute on function campaign_management_private.protect_province_pairing(),
  campaign_management_private.province_game_snapshots(uuid),
  public.managed_campaign_game_features(uuid), public.managed_campaign_pairing_province(uuid, uuid, integer),
  public.managed_campaign_resolve_province_battle(uuid, uuid, text, uuid, uuid),
  public.managed_campaign_export_archive(uuid) from public, anon, authenticated;
grant execute on function public.managed_campaign_game_features(uuid),
  public.managed_campaign_pairing_province(uuid, uuid, integer),
  public.managed_campaign_resolve_province_battle(uuid, uuid, text, uuid, uuid),
  public.managed_campaign_export_archive(uuid) to authenticated;

notify pgrst, 'reload schema';
commit;
