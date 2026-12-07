begin;

-- Apply after the shared Battle View live scores migration.
create or replace function public.managed_campaign_pairing_scores(p_campaign uuid, p_pairing uuid, p_opponent uuid, p_changes jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_player uuid := auth.uid();
  v_closed boolean;
begin
  if jsonb_typeof(p_changes) is distinct from 'object' then
    raise exception 'Expected a scorecard object.';
  end if;
  perform campaign_management_private.require_access(p_campaign, null, p_changes <> '{}'::jsonb);

  if not exists (
    select 1 from public.managed_campaign_stage_pairings p
    join public.managed_campaign_stages s on s.id = p.stage_id
    join public.managed_campaign_members m on m.campaign_id = p.campaign_id and m.user_id = p_opponent
    where p.campaign_id = p_campaign and p.id = p_pairing and
      ((p.player_one = v_player and p.player_two = p_opponent) or
        (p.player_two = v_player and p.player_one = p_opponent)) and
      s.started_at is not null and s.ended_at is null and (s.scheduled_end is null or s.scheduled_end > now())
  ) then raise exception 'This matchup is no longer available for live scoring.'; end if;

  select exists (
    select 1 from public.managed_campaign_battles b
    where b.campaign_id = p_campaign and b.report ->> 'pairingId' = p_pairing::text
  ) into v_closed;

  if not v_closed and p_changes <> '{}'::jsonb then
    if exists (
      select 1 from jsonb_each(p_changes) as round(key, scores)
      where round.key !~ '^[0-6]$'
        or case when jsonb_typeof(round.scores) = 'array' then jsonb_array_length(round.scores) not between 2 and 3 else true end
    ) then raise exception 'Each round update must contain two scores and an optional initiative.'; end if;

    if exists (
      select 1 from jsonb_each(p_changes) as round(key, scores)
      cross join lateral jsonb_array_elements(round.scores) with ordinality as item(score, position)
      where item.position <= 2 and case jsonb_typeof(item.score)
        when 'null' then false
        when 'number' then (item.score::text)::numeric not between 0 and 2147483647
          or trunc((item.score::text)::numeric) <> (item.score::text)::numeric
        else true
      end
    ) then raise exception 'Victory points must be non-negative whole numbers.'; end if;

    if exists (
      select 1 from jsonb_each(p_changes) as round(key, scores)
      where jsonb_array_length(round.scores) = 3
        and round.scores -> 2 not in ('null'::jsonb, '"warband"'::jsonb, '"opponent"'::jsonb)
    ) then raise exception 'Choose a valid round initiative.'; end if;

    insert into public.managed_campaign_pairing_scores as saved (pairing_id, player_id, opponent_id, scores)
    values (p_pairing, v_player, p_opponent, p_changes)
    on conflict (pairing_id, player_id) do update set opponent_id = excluded.opponent_id,
      scores = case when saved.opponent_id = excluded.opponent_id
        then saved.scores || (
          select jsonb_object_agg(entry.key, case when jsonb_array_length(entry.value) = 2
            and jsonb_array_length(saved.scores -> entry.key) = 3
            then entry.value || jsonb_build_array(saved.scores -> entry.key -> 2)
            else entry.value end)
          from jsonb_each(excluded.scores) entry)
        else excluded.scores end;
  end if;

  return jsonb_build_object('closed', v_closed, 'initiativeSupported', true,
    'yours', coalesce((select s.scores from public.managed_campaign_pairing_scores s
      where s.pairing_id = p_pairing and s.player_id = v_player and s.opponent_id = p_opponent), '{}'::jsonb),
    'theirs', coalesce((select s.scores from public.managed_campaign_pairing_scores s
      where s.pairing_id = p_pairing and s.player_id = p_opponent and s.opponent_id = v_player), '{}'::jsonb));
end;
$$;

revoke execute on function public.managed_campaign_pairing_scores(uuid, uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.managed_campaign_pairing_scores(uuid, uuid, uuid, jsonb) to authenticated;

notify pgrst, 'reload schema';
commit;
