'use strict';

const CampaignGames = (() => {
  const atlasEnabled = campaign => CampaignAddons.mapEnabled(campaign.settings);
  const provinceBattles = campaign => atlasEnabled(campaign) ? campaign.games?.provinceBattles ?? [] : [];
  const gameFor = (campaign, id) => provinceBattles(campaign).find(game => game.pairingId === id);
  const provinceName = (campaign, id) => campaign.provinces.find(province => province.id === id)?.name;
  const membersById = campaign => new Map([
    ...campaign.members, ...(campaign.formerMembers ?? []), ...(campaign.placeholders ?? []),
  ].map(member => [member.id, member.name]));
  const matchName = (names, playerOne, playerTwo) =>
    `${names.get(playerOne) || 'Former player'} vs ${names.get(playerTwo) || 'Former player'}`;
  const row = (title, detail, action = '') => `<div class="list-item split cm-game-row"><div>
    <strong>${escape(title)}</strong>${detail ? `<p class="meta">${escape(detail)}</p>` : ''}</div>${action}</div>`;
  const timestamp = value => value ? dateFmt.format(new Date(value)) : '';
  const gameLabels = { scheduled: 'Scheduled', pending: 'Awaiting province review', resolved: 'Reviewed', closed: 'No result recorded' };

  function hasBattleDraft(hash) {
    try { return Boolean(localStorage.getItem(battleSessionKey(battleSessionRoute(hash)))); }
    catch { return false; }
  }

  function nextActions(campaign) {
    const names = membersById(campaign);
    const army = viewedArmy();
    const playable = army && !army.archived;
    const standalone = playable ? battleSessionHash(army, 'standalone') : '';
    const standaloneDraft = standalone && hasBattleDraft(standalone) ? row('Standalone game in progress', army.name,
      `<a class="button secondary" href="${escape(standalone)}" target="_blank" rel="noopener">${icon('battle')}Resume game</a>`) : '';
    const draft = playable && Aftermath.hasDraft({ primary: army.id }) ? row('Aftermath draft', army.name,
      button('Resume aftermath', 'new-battle', { type: 'primary' })) : '';
    const reviews = pendingBattleReviews().map(report => {
      const key = incomingBattleKey(report);
      const resume = Aftermath.hasDraft({ review: { reviewKey: key } });
      return row(report.title || 'Battle aftermath', `Review the report from ${names.get(report.submittedBy) || report.submittedByName || 'your opponent'}`,
        button(resume ? 'Resume aftermath' : 'Review aftermath', 'review-shared-battle', { id: key, type: 'primary' }));
    });
    const stage = campaign.stages?.active;
    const open = openStagePairings(campaign).map(pairing => {
      const game = gameFor(campaign, pairing.id);
      const details = [stage.name, pairing.round && `Round ${pairing.round}`, provinceName(campaign, game?.provinceId),
        pairing.battleplan].filter(Boolean).join(' · ');
      const label = playable && hasBattleDraft(battleSessionHash(army, pairing.id, pairing.opponent)) ? 'Resume battle' : 'Open battle';
      return row(`Battle ${names.get(pairing.opponent)}`, details,
        playable ? button(label, 'start-stage-battle', { id: pairing.id, glyph: 'battle' }) : '');
    });
    const roster = playable ? '' : row('Set up your warband', 'Choose a playable warband before opening a stage battle.',
      pageLink('Open Warbands', 'warbands', 'shield'));
    return section('Your next actions', roster + draft + reviews.join('') + open.join('') + standaloneDraft ||
      '<p class="meta">You have no battles or aftermath waiting for you.</p>', '', 'check');
  }

  function organizerQueue(campaign) {
    const names = membersById(campaign);
    const active = new Set(campaign.members.map(member => member.id));
    const reports = new Set(campaign.battles.map(battle => battle.pairingId));
    const provinceReviews = provinceBattles(campaign).filter(game => game.state === 'pending');
    const pending = campaign.games?.pendingAftermath ?? [];
    const unreported = (campaign.stages?.active?.pairings ?? []).filter(pairing => !reports.has(pairing.id));
    const partitions = [
      ['Province outcomes', provinceReviews.map(game => row(provinceName(campaign, game.provinceId) || 'Province battle',
        `${game.stageName} · ${matchName(names, game.playerOne, game.playerTwo)}`,
        button('Review outcome', 'cm-review-province', { id: game.pairingId, type: 'primary' })))],
      ['Awaiting aftermath', pending.map(item => row(item.title || 'Battle report',
        `${names.get(item.memberId) || 'Campaign member'} has aftermath to finish`,
        reportButton(campaign, item.reportId, item.submittedBy)))],
      ['Awaiting battle reports', unreported.map(pairing => row(matchName(names, pairing.playerOne, pairing.playerTwo),
        [pairing.round && `Round ${pairing.round}`,
          active.has(pairing.playerOne) && active.has(pairing.playerTwo) ? 'Ready to play' : 'Waiting for players'].filter(Boolean).join(' · ')))],
    ].filter(([, rows]) => rows.length);
    const body = partitions.map(([label, rows], index) => `<details class="cm-queue-group"${index ? '' : ' open'}>
      <summary>${escape(label)} (${fmt(rows.length)})</summary><div>${rows.join('')}</div></details>`).join('');
    return section('Organizer queue', body || '<p class="meta">The campaign is up to date.</p>',
      unreported.length ? button('Stage Planner', 'cm-tab', { id: 'stages', glyph: 'flag' }) : '', 'check');
  }

  function standingsRows(campaign) {
    const standings = new Map([
      ...campaign.members.map(member => [member, false]),
      ...(campaign.formerMembers ?? []).map(member => [member, true]),
    ].map(([member, former]) => [member.id, {
      id: member.id, name: member.name, former, played: 0, wins: 0, draws: 0, losses: 0, scored: 0,
      for: 0, against: 0, held: 0, scheduled: 0, reported: 0, points: 0,
    }]));
    const record = (id, result, score, opponentScore) => {
      const player = standings.get(id);
      if (!player) return;
      player.played++;
      if (result === 'Victory') player.wins++;
      if (result === 'Defeat') player.losses++;
      if (result === 'Draw') player.draws++;
      if (typeof score === 'number' && typeof opponentScore === 'number') {
        player.scored++;
        player.for += score;
        player.against += opponentScore;
      }
    };
    const reported = new Set();
    for (const battle of campaign.battles) {
      if (battle.pairingId) reported.add(battle.pairingId);
      const opposingResult = { Victory: 'Defeat', Defeat: 'Victory' }[battle.result] || battle.result;
      record(battle.submittedBy, battle.result, battle.victoryPoints, battle.opponentVictoryPoints);
      record(battle.opponentMemberId, opposingResult, battle.opponentVictoryPoints, battle.victoryPoints);
    }
    for (const pairing of campaign.stages?.active?.pairings ?? []) {
      for (const id of [pairing.playerOne, pairing.playerTwo]) {
        const player = standings.get(id);
        if (!player) continue;
        player.scheduled++;
        if (reported.has(pairing.id)) player.reported++;
      }
    }
    for (const province of campaign.provinces) {
      if (standings.has(province.ownerId)) standings.get(province.ownerId).held++;
    }
    const rows = [...standings.values()];
    for (const player of rows) player.points = player.wins * 3 + player.draws;
    const differential = player => player.for - player.against;
    return rows.sort((a, b) => b.points - a.points || differential(b) - differential(a) ||
      b.wins - a.wins || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  }

  function standings(campaign) {
    const map = atlasEnabled(campaign);
    const rows = standingsRows(campaign).map(player => `<tr>
      <th scope="row">${escape(player.name)}${player.former ? ' <span class="meta">(Former player)</span>' : ''}</th>
      <td>${fmt(player.points)}</td><td>${fmt(player.played)}</td><td>${player.wins}–${player.draws}–${player.losses}</td>
      <td>${player.played ? `${Math.round(player.wins * 100 / player.played)}%` : '—'}</td>
      <td>${player.scored ? fmt(player.for) : '—'}</td>
      <td>${player.scored ? fmt(player.against) : '—'}</td>
      <td>${player.scored ? signed(player.for - player.against) : '—'}</td>
      <td>${player.scheduled ? `${player.reported} / ${player.scheduled}` : '—'}</td>
      ${map ? `<td>${player.held}</td>` : ''}</tr>`).join('');
    return section('Standings', `<p class="meta">Standings use shared battle reports. A win is worth 3 standing points and a draw is worth 1. Victory-point difference breaks ties.</p>
      <div class="cm-table-wrap" role="region" aria-label="Campaign standings" tabindex="0"><table class="cm-standings">
      <thead><tr><th scope="col">Player</th><th scope="col">Standing points</th><th scope="col">Played</th><th scope="col">Win–draw–loss</th><th scope="col">Win rate</th>
      <th scope="col">VP for</th><th scope="col">VP against</th><th scope="col">VP difference</th><th scope="col">Current stage reports</th>
      ${map ? '<th scope="col">Provinces held</th>' : ''}</tr></thead><tbody>${rows}</tbody></table></div>`, '', 'star');
  }

  function reportButton(campaign, id, submitter) {
    const index = campaign.battles.findIndex(battle => battle.id === id && battle.submittedBy === submitter);
    return index >= 0 ? button('View report', 'cm-battle', { id: String(index) }) : '';
  }

  function archive(campaign, canExport) {
    const completed = campaign.games?.completedStages ?? (campaign.stages?.previous ? [campaign.stages.previous] : []);
    const names = membersById(campaign);
    const pairedReports = new Map(campaign.battles.filter(battle => battle.pairingId).map(battle => [battle.pairingId, battle]));
    const games = new Map(provinceBattles(campaign).map(game => [game.pairingId, game]));
    const stages = completed.map(stage => `<details class="cm-queue-group"><summary>${escape(stage.name)}
      <span class="meta">${escape(timestamp(stage.endedAt))}</span></summary>
      <div>${stage.pairings.map(pairing => {
        const report = pairedReports.get(pairing.id);
        const game = games.get(pairing.id);
        const details = [pairing.round && `Round ${pairing.round}`, pairing.battleplan,
          provinceName(campaign, game?.provinceId) || game?.provinceName, report?.title,
          report ? 'Report filed' : 'No report filed'].filter(Boolean).join(' · ');
        return row(matchName(names, pairing.playerOne, pairing.playerTwo), details,
          report ? reportButton(campaign, report.id, report.submittedBy) : '');
      }).join('') || '<p class="meta">No pairings were scheduled for this stage.</p>'}</div></details>`).join('');
    const actions = button('Battles Ledger', 'cm-tab', { id: 'battles', glyph: 'swords' }) +
      (canExport && campaign.games ? button('Download archive', 'cm-export-archive', { glyph: 'download' }) : '');
    return section('Campaign archive', stages || '<p class="meta">Completed stages will appear here.</p>',
      `<div class="actions">${actions}</div>`, 'book');
  }

  function provinceHistory(campaign, province) {
    const games = provinceBattles(campaign).filter(game => game.provinceId === province.id);
    const names = membersById(campaign);
    return games.map(game => {
      const status = game.state === 'resolved' && game.previousOwnerId !== game.ownerAfterId
        ? `Transferred to ${names.get(game.ownerAfterId) || 'a former player'}` : gameLabels[game.state];
      const report = campaign.battles.find(battle => battle.id === game.reportId && battle.submittedBy === game.submittedBy);
      const scores = report?.victoryPoints != null && report.opponentVictoryPoints != null
        ? `${report.submittedByName || names.get(report.submittedBy) || 'Submitter'}: ${report.victoryPoints}–${report.opponentVictoryPoints} VP` : '';
      return row(matchName(names, game.playerOne, game.playerTwo),
        [game.stageName, game.round && `Round ${game.round}`, game.reportTitle || game.battleplan,
          game.result, scores, status, timestamp(game.resolvedAt)].filter(Boolean).join(' · '));
    }).join('') || '<p class="meta">No battles have been assigned to this province.</p>';
  }

  return { nextActions, organizerQueue, standings, archive, provinceHistory, provinceBattles, atlasEnabled,
    gameFor, provinceName, membersById, matchName, gameLabels };
})();
