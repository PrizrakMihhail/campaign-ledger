'use strict';

function connectedCampaign() {
  return ManagedLedger.current?.campaign ?? null;
}

async function loadConnectedCampaign(refresh = false) {
  const entry = ManagedLedger.current;
  if (!entry?.data) return null;
  if (entry.campaignRequest) return entry.campaignRequest;
  if (entry.campaign && !refresh) return entry.campaign;
  if (entry.campaignError && !refresh) return null;
  entry.campaignRequest = ManagedCampaigns.get(entry.id).then(campaign => {
    const snapshot = value => JSON.stringify(value, (key, item) => key === 'asOf' ? undefined : item);
    entry.campaignNeedsRender ||= snapshot(entry.campaign) !== snapshot(campaign);
    entry.campaign = campaign;
    entry.campaignError = false;
    if (entry.campaignNeedsRender && ManagedLedger.current === entry && !dialog.open && !document.activeElement?.closest?.('input, select, textarea')) {
      entry.campaignNeedsRender = false;
      render();
    }
    return campaign;
  }).catch(error => {
    entry.campaignError = true;
    if (error.code === '42501' && ManagedLedger.current === entry && !dialog.open) {
      ManagedLedger.retry(entry.id);
      render();
      return null;
    }
    if (!entry.campaign && ManagedLedger.current === entry && currentPage() === 'battle-view' && !battleSessionRoute() && !dialog.open) render();
    return entry.campaign ?? null;
  }).finally(() => { entry.campaignRequest = null; });
  return entry.campaignRequest;
}

function incomingBattleKey(report) {
  return `${report.submittedBy}/${report.id}`;
}

function pendingBattleReviews() {
  const accepted = new Set((ManagedLedger.current?.data?.battles ?? []).map(battle => battle.reviewKey));
  return (connectedCampaign()?.battles ?? []).filter(report =>
    report.opponentMemberId === Account.user?.id && !accepted.has(incomingBattleKey(report)));
}

function openStagePairings(campaign, existing) {
  const user = Account.user?.id;
  const members = new Set(campaign?.members.map(member => member.id));
  const reported = new Set([...(campaign?.battles ?? []), ...CampaignStore.data.battles].map(battle => battle.pairingId));
  return (campaign?.stages?.active?.pairings ?? []).flatMap(pairing => {
    const opponent = pairing.playerOne === user ? pairing.playerTwo : pairing.playerTwo === user ? pairing.playerOne : '';
    return members.has(opponent) && (!reported.has(pairing.id) || pairing.id === existing?.pairingId)
      ? [{ ...pairing, opponent }] : [];
  });
}

function pendingBattleSection() {
  const reports = pendingBattleReviews();
  return reports.length ? section('Battle aftermath to review', reports.map(report => `<div class="list-item split">
    <div><strong>${escape(report.title)}</strong><p class="meta">${escape(report.armyName || report.submittedByName || '')} · ${makeDate(report.date)}</p></div>
    ${button(Aftermath.hasDraft({ review: { reviewKey: incomingBattleKey(report) } }) ? 'Resume aftermath' : 'Review aftermath', 'review-shared-battle', { id: incomingBattleKey(report), type: 'primary' })}
  </div>`).join('')) : '';
}

function connectedOverview() {
  const campaign = connectedCampaign();
  if (!campaign || !CampaignAddons.mapEnabled(campaign.settings)) return '';
  const held = campaign.provinces.filter(province => province.ownerId === Account.user.id).length;
  return section('Campaign map', renderCampaignMap({ ...campaign, canEdit: false, canConquer: false }),
    `<div class="actions"><span class="meta">${escape(campaign.settings.stage || '')} · ${fmt(held)} ${held === 1 ? 'province' : 'provinces'} held</span>
    ${CampaignAddons.buildingsEnabled(campaign.settings) ? pageLink('Province buildings', 'treasury') : ''}</div>`);
}

function reviewConnectedBattle(key) {
  const report = pendingBattleReviews().find(item => incomingBattleKey(item) === key);
  if (!report) return;
  const member = { id: report.submittedBy, name: report.submittedByName,
    armies: report.armyId ? [{ id: report.armyId, name: report.armyName, active: true }] : [] };
  const matchingArmy = CampaignStore.data.armies.find(army => army.id === report.opponentCampaignArmyId && !army.archived);
  if (report.opponentCampaignArmyId && !matchingArmy) {
    tell('The reported warband is unavailable. Choose a playable warband to review the aftermath.', true);
  }
  const result = { Victory: 'Defeat', Defeat: 'Victory' }[report.result] || report.result;
  battleForm(undefined, undefined, [member], {
    reviewKey: key, armyId: matchingArmy?.id, opponentMemberId: member.id,
    title: report.title, date: report.date, battleplan: report.battleplan, notes: report.notes,
    result, victoryPoints: report.opponentVictoryPoints, opponentVictoryPoints: report.victoryPoints,
    delta: report.opponentGlory, resourceDelta: report.opponentResource,
  });
}

async function previewConnectedOpponent() {
  const entry = ManagedLedger.current;
  const session = getBattleSession();
  const opponent = session?.draft.opponent;
  if (!entry || !opponent?.memberId) return;
  try {
    const roster = await ManagedCampaigns.opponentRoster(entry.id, opponent.memberId);
    if (ManagedLedger.current !== entry || getBattleSession() !== session || dialog.open) return;
    if (!roster || (opponent.armyId && roster.id !== opponent.armyId)) { tell('The roster for this matchup is unavailable.', true); return; }
    const warband = Ledger.normalize({ ...Ledger.blank(), activeWarbandId: roster.id, armies: [roster] }).armies[0];
    viewDialog(warband.name, `<style>${datacardStyles}</style>${cardThemeSwitch('opponent-preview')}${warbandCardList(warband, [], { theme: cardTheme, showProgression: false })}`, '', true);
  } catch (error) { tell(error.message, true); }
}
