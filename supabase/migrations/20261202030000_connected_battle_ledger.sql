begin;

create unique index managed_campaign_report_pairing on public.managed_campaign_battles
  (campaign_id, (report ->> 'pairingId')) where report ->> 'pairingId' is not null;

create function campaign_management_private.enrich_battle_report() returns trigger
language plpgsql set search_path = '' as $$
declare
  v_battle jsonb;
  v_pairing text;
begin
  -- The member ledger is saved in the same transaction before its shared reports are written.
  select battle into v_battle from public.managed_campaign_members m
  cross join lateral jsonb_array_elements(m.ledger -> 'battles') as battle
  where m.campaign_id = new.campaign_id and m.user_id = new.submitted_by and battle ->> 'id' = new.id;
  v_pairing := nullif(v_battle ->> 'pairingId', '');
  if v_pairing is not null and not exists (
    select 1 from public.managed_campaign_battles b where b.campaign_id = new.campaign_id
      and b.submitted_by = new.submitted_by and b.id = new.id
      and b.opponent_member_id is not distinct from new.opponent_member_id and b.report ->> 'pairingId' = v_pairing
  ) and not exists (
    select 1 from public.managed_campaign_stage_pairings p join public.managed_campaign_stages s on s.id = p.stage_id
    where p.campaign_id = new.campaign_id and p.id::text = v_pairing
      and ((p.player_one = new.submitted_by and p.player_two = new.opponent_member_id)
        or (p.player_two = new.submitted_by and p.player_one = new.opponent_member_id))
      and s.started_at is not null and s.ended_at is null and (s.scheduled_end is null or s.scheduled_end > now())
  ) then raise exception 'Choose an open pairing from the current stage.'; end if;
  new.report := new.report || jsonb_strip_nulls(jsonb_build_object(
    'pairingId', v_pairing, 'victoryPoints', v_battle -> 'victoryPoints',
    'opponentVictoryPoints', v_battle -> 'opponentVictoryPoints',
    'opponentGlory', v_battle -> 'oppDelta', 'opponentResource', v_battle -> 'oppResourceDelta'));
  return new;
end;
$$;
create trigger managed_campaign_enrich_battle_report before insert on public.managed_campaign_battles
  for each row execute function campaign_management_private.enrich_battle_report();

create function public.managed_campaign_opponent_roster(p_campaign uuid, p_member uuid) returns jsonb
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
    where m.campaign_id = p_campaign and m.user_id = p_member
      and a ->> 'id' = m.ledger ->> 'activeWarbandId' and a -> 'archived' is distinct from 'true'::jsonb
  );
end;
$$;
revoke execute on function campaign_management_private.enrich_battle_report() from public, anon, authenticated;
revoke execute on function public.managed_campaign_opponent_roster(uuid, uuid) from public, anon, authenticated;
grant execute on function public.managed_campaign_opponent_roster(uuid, uuid) to authenticated;
notify pgrst, 'reload schema';
commit;
