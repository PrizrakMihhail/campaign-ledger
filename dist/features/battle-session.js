'use strict';

let openBattleSession;
let battleRoundIndex = 0;

function battleSessionRoute(hash = location.hash) {
  const managed = managedLedgerRoute(hash);
  const local = /^#?battle-view\/([\w-]+)(\/[^/]+\/standalone)$/.exec(hash);
  const path = managed?.battle || local?.[2];
  if (!path) return null;
  const [, encodedArmy, match] = path.split('/');
  const [matchId, opponentId] = match.split('_');
  if (matchId !== 'standalone' && !opponentId) return null;
  try { return { campaignId: managed?.id ?? local[1], managed: Boolean(managed), armyId: decodeURIComponent(encodedArmy), matchId, opponentId }; }
  catch { return null; }
}

function battleSessionHash(warband, matchId, opponentId) {
  const match = opponentId ? `${matchId}_${opponentId}` : matchId;
  const path = `battle-view/${encodeURIComponent(warband.id)}/${match}`;
  return managedLedgerRoute() ? ledgerHash(path) : `#battle-view/${CampaignStore.selectedId}/${encodeURIComponent(warband.id)}/${matchId}`;
}

function battleViewArmy() {
  const route = battleSessionRoute();
  return route ? army(route.armyId) : viewedArmy();
}

function battleSessionKey(route) {
  return `ptg_battle:${JSON.stringify([route.managed, route.managed ? Account.user?.id : '', route.campaignId, route.armyId, route.matchId, route.opponentId])}`;
}

function getBattleSession(route = battleSessionRoute()) {
  if (!route) return null;
  const key = battleSessionKey(route);
  if (openBattleSession?.key === key) return openBattleSession;
  let stored;
  try { stored = localStorage.getItem(key); } catch { return null; }
  if (!stored) return null;
  try {
    const draft = JSON.parse(stored);
    if (!draft?.opponent || !draft.recordId) return null;
    openBattleSession = { route, key, stored, draft, userId: Account.user?.id, theirs: {}, status: 'Connecting…' };
    const visible = visibleBattleRounds(Ledger.normalizeBattleRounds(draft.battleRounds));
    const next = visible.findIndex(row => row.warbandPoints === null || row.opponentPoints === null);
    battleRoundIndex = next < 0 ? visible.length - 1 : next;
    battleViewTab = 'tracker';
    return openBattleSession;
  } catch { return null; }
}

function persistBattleSession(session) {
  try {
    if (localStorage.getItem(session.key) !== session.stored) throw new Error('This game changed in another tab. Reload to see its current draft.');
    const stored = JSON.stringify(session.draft);
    localStorage.setItem(session.key, stored);
    session.stored = stored;
    return true;
  } catch (error) {
    tell(error.message, true);
    return false;
  }
}

function createBattleSession(hash, opponent, details = {}, previous) {
  const route = battleSessionRoute(hash);
  const key = battleSessionKey(route);
  const stored = localStorage.getItem(key);
  if (stored) return;
  const draft = {
    ...details, opponent, recordId: Ledger.id(), battleRounds: Ledger.normalizeBattleRounds(previous?.battleRounds),
    battleView: previous ? structuredClone(previous.battleView) : [], battleViewQuestPoints: previous?.battleViewQuestPoints ?? 0,
    pending: {},
  };
  if (!persistBattleSession({ key, stored, draft })) throw new Error('The game draft could not be created.');
}

function finishBattleSession(session) {
  if (openBattleSession === session) openBattleSession = undefined;
  try {
    if (localStorage.getItem(session.key) === session.stored) localStorage.removeItem(session.key);
  } catch { tell('The saved draft could not be cleared from this browser.', true); }
  clearBattleViewChanges();
}

function startStageBattle(id) {
  const warband = viewedArmy();
  const campaign = connectedCampaign();
  const pairing = openStagePairings(campaign).find(item => item.id === id);
  if (!pairing || !warband || warband.archived) return;
  const member = campaign.members.find(item => item.id === pairing.opponent);
  const opponentArmy = member.armies?.find(item => item.active && !item.archived);
  const hash = battleSessionHash(warband, id, member.id);
  try {
    createBattleSession(hash, { memberId: member.id, name: member.name, armyName: opponentArmy?.name, armyId: opponentArmy?.id },
      { stage: campaign.stages.active.name, pairingRound: pairing.round, battleplan: pairing.battleplan });
    location.hash = hash;
  } catch (error) { tell(error.message, true); }
}

function battleSessionReport(session) {
  return connectedCampaign()?.battles?.find(report => report.pairingId === session?.route.matchId);
}

function battleRoundComparison(row, theirScore) {
  if (!theirScore || theirScore.every(score => score === null)) return { state: 'waiting', label: 'Waiting for opponent' };
  const [yourScore, opponentScore] = theirScore;
  const theirs = [yourScore, opponentScore];
  const scoresDiffer = battleScoreDifferences(row, theirScore).some(score => score !== undefined);
  const initiativeDiffers = battleInitiativeDiffers(row, theirScore);
  const scoresComplete = [row.warbandPoints, row.opponentPoints, ...theirs].every(score => score != null);
  const complete = scoresComplete && (theirScore.length === 2 || Boolean(row.initiative && theirScore[2]));
  const differs = scoresDiffer || initiativeDiffers;
  return {
    state: differs ? 'different' : complete ? 'matched' : 'waiting',
    label: scoresDiffer && initiativeDiffers ? 'Scores and initiative differ' : scoresDiffer ? 'Scores differ' :
      initiativeDiffers ? 'Initiative differs' : complete ? (theirScore.length === 2 ? 'Scores match' : 'Scores and initiative match') : 'Round entries so far',
    score: `${yourScore === null ? '—' : fmt(yourScore)} – ${opponentScore === null ? '—' : fmt(opponentScore)}`,
  };
}

function battleInitiativeDiffers(row, theirs) {
  return Boolean(row.initiative && theirs?.[2] && row.initiative !== theirs[2]);
}

function battleScoreDifferences(row, theirScore) {
  return [row.warbandPoints, row.opponentPoints].map((score, side) => {
    const other = theirScore?.[side];
    return score != null && other != null && score !== other ? other : undefined;
  });
}

function queueBattleScoreSync(session) {
  clearTimeout(session.timer);
  session.status = 'Score changes pending';
  session.timer = setTimeout(() => syncBattleScores(session), 400);
}

async function syncBattleScores(session = getBattleSession()) {
  if (!session?.draft.opponent.memberId || session.syncing || session.closed || currentPage() !== 'battle-view' ||
      session !== getBattleSession() || battleSessionReport(session)) return;
  clearTimeout(session.timer);
  const pending = { ...session.draft.pending };
  session.syncing = true;
  try {
    const response = await ManagedCampaigns.pairingScores(session.route.campaignId, session.route.matchId, session.draft.opponent.memberId, pending);
    if (session !== getBattleSession() || Account.user?.id !== session.userId) return;
    session.initiativeSupported = response.initiativeSupported === true;
    session.theirs = Object.fromEntries(Object.entries(response.theirs).map(([round, [own, other, initiative]]) => [round,
      session.initiativeSupported ? [other, own, initiative === 'warband' ? 'opponent' : initiative === 'opponent' ? 'warband' : null] : [other, own]]));
    if (response.closed) {
      session.closed = true;
      session.status = 'Result submitted';
      const record = document.querySelector('[data-action="record-battle-view"]');
      if (record) record.disabled = true;
      void loadConnectedCampaign(true);
      return;
    }
    session.status = Object.keys(session.theirs).length ? 'Opponent scorecard synced' : 'Waiting for opponent to score';
    let changed = false;
    for (const [index, points] of Object.entries(response.yours)) {
      const current = session.draft.pending[index];
      if (current && current !== pending[index]) continue;
      const row = session.draft.battleRounds[index];
      if (current) { delete session.draft.pending[index]; changed = true; }
      if (row.warbandPoints !== points[0] || row.opponentPoints !== points[1]) {
        [row.warbandPoints, row.opponentPoints] = points;
        changed = true;
      }
      if (points.length === 3 && row.initiative !== (points[2] ?? '')) {
        row.initiative = points[2] ?? '';
        changed = true;
      }
    }
    if (session.initiativeSupported) {
      session.draft.battleRounds.forEach((row, index) => {
        if (!row.initiative || session.draft.pending[index] || response.yours[index]?.length === 3) return;
        session.draft.pending[index] = [row.warbandPoints, row.opponentPoints, row.initiative];
        changed = true;
      });
    }
    if (changed) {
      persistBattleSession(session);
      refreshBattleScorecard(session);
    }
    if (Object.keys(session.draft.pending).length) queueBattleScoreSync(session);
  } catch (error) {
    session.status = ['PGRST202', '42883'].includes(error.code) ? 'Live comparison unavailable until the database is updated' :
      error.code === 'P0001' ? error.message : 'Score sync paused · retrying';
  } finally {
    session.syncing = false;
    if (session === getBattleSession()) refreshBattleComparison(session);
  }
}

window.setInterval?.(() => {
  if (!document.hidden && currentPage() === 'battle-view') void syncBattleScores();
}, 5000);
