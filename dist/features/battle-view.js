'use strict';

const battleViewTabs = { tracker: 'Battle Tracker', traits: 'Faction Traits', units: 'Units', arcana: 'Arcana' };
const battleViewIcons = { tracker: 'flag', traits: 'shield', units: 'battle', arcana: 'spell' };
let battleViewTab = 'tracker';
let battleViewChanged = false;
let battleViewExitHash = '';
let battleViewExpanded = false;

function canUseBattleViewFullscreen(page = currentPage()) {
  if (page !== 'battle-view') return false;
  const warband = battleViewArmy();
  return Boolean(warband && !warband.archived && getBattleSession());
}

function setBattleViewExpanded(expanded) {
  battleViewExpanded = expanded;
  document.querySelector('.shell').classList.toggle('battle-view-expanded', expanded);
}

async function closeBattleViewFullscreen() {
  setBattleViewExpanded(false);
  if (document.fullscreenElement && document.fullscreenElement === document.documentElement) {
    try { await document.exitFullscreen(); }
    catch { tell('Use your browser controls to exit full screen.', true); }
  }
}

async function toggleBattleViewFullscreen() {
  if (!canUseBattleViewFullscreen()) return;
  if (battleViewExpanded || document.fullscreenElement) {
    await closeBattleViewFullscreen();
    return;
  }
  if (document.fullscreenEnabled && document.documentElement.requestFullscreen) {
    try {
      await document.documentElement.requestFullscreen();
      if (!canUseBattleViewFullscreen()) await closeBattleViewFullscreen();
      return;
    } catch { /* Expand within the page if browser fullscreen is unavailable. */ }
  }
  if (canUseBattleViewFullscreen()) setBattleViewExpanded(true);
}

function markBattleViewChanged() {
  battleViewChanged = true;
}

function clearBattleViewChanges() {
  battleViewChanged = false;
  battleViewExitHash = '';
}

function battleViewShouldWarn(targetHash) {
  if (openBattleSession && battleViewChanged) {
    const target = battleSessionRoute(targetHash);
    return targetHash !== '#main' && (!target || battleSessionKey(target) !== openBattleSession.key);
  }
  const target = String(targetHash || '#campaigns').replace(/^#/, '');
  const managed = managedLedgerRoute(target);
  return battleViewChanged && target !== 'main' && (managed
    ? managed.id !== openLedgerId || managed.page !== 'battle-view'
    : Boolean(openLedgerId) || target !== 'battle-view');
}

function requestBattleViewExit(targetHash) {
  if (!battleViewShouldWarn(targetHash)) return false;
  battleViewExitHash = targetHash || '#campaigns';
  if (!dialog.open) viewDialog('Leave Battle View?', `<p class="copy">Battle View changed during this session. The draft is saved, but it has not been recorded in battle history.</p>
    <p class="meta">You can return later, or record the battle now to apply its results and aftermath.</p>`,
  `${button('Stay in Battle View', 'close')}${button('Leave Battle View', 'leave-battle-view', { type: 'danger' })}`);
  return true;
}

function leaveBattleView() {
  const target = battleViewExitHash || ledgerHash('warbands');
  clearBattleViewChanges();
  dialog.close();
  location.hash = target;
}

function selectBattleViewTab(tab, { focus = true } = {}) {
  if (!Object.hasOwn(battleViewTabs, tab) || currentPage() !== 'battle-view') return;
  const stickySelector = window.matchMedia?.('(max-width: 1000px)').matches ? '.battle-view-tabs' : '.battle-view-header';
  const pinned = document.querySelector(stickySelector)?.getBoundingClientRect?.().top === 0;
  const changed = battleViewTab !== tab;
  battleViewTab = tab;
  render();
  if (pinned && changed) {
    const header = document.querySelector(stickySelector).getBoundingClientRect();
    const panel = document.querySelector('#battle-tab-panel').getBoundingClientRect();
    if (panel.top < header.bottom) window.scrollBy(0, panel.top - header.bottom - 12);
  }
  if (focus) document.querySelector(`#battle-tab-${tab}`)?.focus({ preventScroll: true });
}

function bindBattleViewSwipe(container) {
  let start;
  const passive = { passive: true };
  container.addEventListener('touchstart', event => {
    start = undefined;
    if (event.touches.length !== 1 || !event.target.closest('#battle-tab-panel') ||
        event.target.closest('button, input, label, select, textarea, a')) return;
    const touch = event.touches[0];
    start = { id: touch.identifier, x: touch.clientX, y: touch.clientY };
  }, passive);
  container.addEventListener('touchcancel', () => { start = undefined; }, passive);
  container.addEventListener('touchend', event => {
    const origin = start;
    start = undefined;
    if (!origin || event.touches.length) return;
    const touch = [...event.changedTouches].find(item => item.identifier === origin.id);
    if (!touch) return;
    const dx = touch.clientX - origin.x;
    const dy = touch.clientY - origin.y;
    if (Math.abs(dx) < 55 || Math.abs(dx) < 1.5 * Math.abs(dy)) return;
    const tabs = Object.keys(battleViewTabs);
    const next = tabs[tabs.indexOf(battleViewTab) + (dx < 0 ? 1 : -1)];
    if (!next) return;
    selectBattleViewTab(next, { focus: false });
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    document.querySelector('#battle-tab-panel')?.animate([
      { transform: `translateX(${dx < 0 ? 28 : -28}px)`, opacity: .72 },
      { transform: 'translateX(0)', opacity: 1 },
    ], { duration: 180, easing: 'ease-out' });
  }, passive);
}

function navigateBattleViewTabs(event) {
  const target = event.target.closest('[data-action="battle-view-tab"]');
  if (!target) return;
  const tabs = Object.keys(battleViewTabs);
  const position = tabs.indexOf(target.dataset.id);
  const next = { Home: 0, End: tabs.length - 1, ArrowLeft: (position + tabs.length - 1) % tabs.length, ArrowRight: (position + 1) % tabs.length };
  if (!Object.hasOwn(next, event.key)) return;
  event.preventDefault();
  selectBattleViewTab(tabs[next[event.key]]);
}

function battleMatchSelection(warband) {
  const campaign = connectedCampaign();
  const stage = campaign?.stages?.active;
  const pairings = openStagePairings(campaign);
  const standalone = battleSessionHash(warband, 'standalone');
  let hasStandalone = false;
  try { hasStandalone = Boolean(localStorage.getItem(battleSessionKey(battleSessionRoute(standalone)))); } catch {}
  const matches = pairings.map(pairing => {
    const member = campaign.members.find(item => item.id === pairing.opponent);
    const game = CampaignGames.gameFor(campaign, pairing.id);
    const province = CampaignGames.provinceName(campaign, game?.provinceId);
    const details = [pairing.round && `Round ${pairing.round}`, pairing.battleplan, province].filter(Boolean).join(' · ');
    const hash = battleSessionHash(warband, pairing.id, pairing.opponent);
    let hasDraft = false;
    try { hasDraft = Boolean(localStorage.getItem(battleSessionKey(battleSessionRoute(hash)))); } catch {}
    return `<div class="battle-match-row"><div><strong>${escape(member.name)}</strong>${details ? `<p class="meta">${escape(details)}</p>` : ''}</div>
      ${button(hasDraft ? 'Resume battle' : 'Open battle', 'start-stage-battle', { id: pairing.id, type: 'primary' })}</div>`;
  }).join('');
  const status = stage ? 'You have no open pairings in this stage.' : campaign ? 'There is no current stage.' :
    managedLedgerRoute() ? (ManagedLedger.current?.campaignError ? 'Stage pairings could not be loaded.' : 'Loading stage pairings…') :
      'Stage battles are available in shared campaigns.';
  return `<div class="battle-setup-grid">
    <section class="panel battle-setup-card">
      <div class="battle-setup-heading">${tile('flag')}<div><h2>Campaign battles</h2>${stage ? `<p class="meta">${escape(stage.name)}</p>` : ''}</div></div>
      ${matches || `<p class="meta">${status}</p>`}
    </section>
    <section class="panel battle-setup-card">
      <div class="battle-setup-heading">${tile('swords')}<h2>Standalone game</h2></div>
      <p class="meta">Play an unscheduled match in a separate tab.</p>
      <a class="button secondary" href="${escape(standalone)}" target="_blank" rel="noopener">${hasStandalone ? 'Resume standalone game' : 'Open standalone game'}</a>
    </section>
  </div>`;
}

function standaloneBattleSetup(warband) {
  const legacy = warband.battleView.length || warband.battleViewQuestPoints || warband.battleRounds.some(row =>
    row.warbandPoints !== null || row.opponentPoints !== null || row.initiative || row.extension);
  return `<section class="panel battle-standalone-setup"><form id="standalone-battle-form" class="stack">
    <div class="form-grid">${field('Opponent name', 'opponent', '', { required: true, maxLength: 100 })}
    ${field('Battleplan', 'battleplan', '', { maxLength: 120 })}
    ${legacy ? '<label class="full"><input type="checkbox" name="previous" checked> Carry over your previous Battle View draft</label>' : ''}</div>
    <div class="actions"><button type="submit" class="button primary">${icon('battle')}Start game</button></div>
  </form></section>`;
}

function battleView() {
  const route = battleSessionRoute();
  const warband = battleViewArmy();
  const back = pageLink('Warbands', 'warbands');
  const playable = warband && !warband.archived;
  const session = playable && route ? getBattleSession(route) : null;
  if (!playable) return heading('Battle View', '', back) + empty('No playable warband selected', 'Select an unarchived warband.');
  if (!route) return heading('Battle View', warband.name, back) + battleMatchSelection(warband);
  const choose = pageLink('Back to battle selection', 'battle-view');
  if (!session) return route.matchId === 'standalone'
    ? heading('Standalone game', warband.name, choose) + standaloneBattleSetup(warband)
    : heading('Battle View', warband.name, choose) + empty('Open this battle from the current stage', '');

  const draft = session.draft;
  const report = battleSessionReport(session);
  const pendingReview = report && pendingBattleReviews().some(item => incomingBattleKey(item) === incomingBattleKey(report));
  const review = pendingReview && incomingBattleKey(report);
  const record = review ? button(Aftermath.hasDraft({ review: { reviewKey: review } }) ? 'Resume aftermath' : 'Review aftermath',
    'review-shared-battle', { id: review, type: 'primary' }) :
    report || session.closed ? badge('Result submitted', 'good') :
      button(Aftermath.hasDraft({ session }) ? 'Resume aftermath' : 'Record battle', 'record-battle-view', { type: 'primary', glyph: 'battle' });
  if (draft.opponent.memberId && !session.started) {
    session.started = true;
    queueMicrotask(() => syncBattleScores(session));
  }
  const fullscreen = canUseBattleViewFullscreen('battle-view') ? `<button type="button" class="button secondary battle-view-fullscreen" data-action="battle-view-fullscreen">
    <span class="fullscreen-enter">Full screen</span><span class="fullscreen-exit">Exit full screen</span><span class="expanded-exit">Exit expanded view</span></button>` : '';
  const campaign = connectedCampaign();
  const game = campaign && CampaignGames.gameFor(campaign, route.matchId);
  const province = campaign && CampaignGames.provinceName(campaign, game?.provinceId);
  const details = [draft.stage || 'Standalone game', draft.pairingRound && `Round ${draft.pairingRound} pairing`, province].filter(Boolean).join(' · ');
  const title = heading(draft.battleplan || 'Battle View', details, choose + fullscreen + record);

  const battles = CampaignStore.data.battles;
  const tabs = Object.entries(battleViewTabs).map(([id, label]) => {
    const selected = id === battleViewTab;
    return `<button class="button secondary" type="button" role="tab" id="battle-tab-${id}" data-action="battle-view-tab" data-id="${id}" aria-selected="${selected}" aria-controls="battle-tab-panel" tabindex="${selected ? 0 : -1}">${icon(battleViewIcons[id])}${label}</button>`;
  }).join('');
  let cards;
  let emptyTitle;
  if (battleViewTab === 'traits') {
    cards = factionTraitCards(warband);
    emptyTitle = 'No faction traits added';
  } else if (battleViewTab !== 'tracker') {
    const arcana = battleViewTab === 'arcana';
    const units = battleReadyUnits(warband, battles).filter(unit => (unitRosterType(warband, unit) === 'Manifestation') === arcana);
    const unitCards = battleViewUnitCards(warband, units, battles, draft);
    cards = arcana ? [...arcanaActionCards(warband), ...unitCards] : unitCards;
    emptyTitle = arcana ? 'No arcana added' : 'No battle-ready units';
  }
  const opponentName = draft.opponent.armyName || draft.opponent.name;
  return title + `<div class="battle-view-header">${battleScoreboard(warband, session)}
    <div class="battle-view-card-toolbar"><div class="battle-view-tabs" role="tablist" aria-label="Battle View">${tabs}</div>${cardThemeSwitch('battle-view')}</div>
    </div>${battleScorePrompt(session)}
    <section id="battle-tab-panel" role="tabpanel" aria-labelledby="battle-tab-${battleViewTab}" tabindex="0">
      ${battleViewTab === 'tracker' ? battleRoundTracker(draft, warband.name, opponentName, session) : cards.length ? `<style>${datacardStyles}</style><div class="dc-cards" data-card-theme="${cardTheme}">${cards.join('')}</div>` : empty(emptyTitle, '')}
    </section>`;
}

function battleScore(rounds) {
  const total = key => rounds.reduce((sum, row) => sum + (row[key] ?? 0), 0);
  return `${fmt(total('warbandPoints'))} – ${fmt(total('opponentPoints'))}`;
}

function visibleBattleRounds(rounds) {
  const stop = rounds.findIndex((row, index) => Ledger.canExtendBattle(index + 1) && row.extension !== 'yes');
  return stop < 0 ? rounds : rounds.slice(0, stop + 1);
}

function battleScoreboard(warband, session) {
  const { opponent, battleRounds } = session.draft;
  const [ours, theirs] = battleScore(visibleBattleRounds(battleRounds)).split(' – ');
  const side = (name, score, key, player = '') => `<div class="battle-score-side ${key}">
    <span class="battle-score-name">${escape(name)}</span>${player ? `<span class="meta battle-score-player">${escape(player)}</span>` : ''}
    <output id="battle-total-${key}" aria-label="Victory points for ${escape(name)}" aria-live="polite">${score}</output></div>`;
  return `<section class="battle-scoreboard" aria-label="Total victory points">
    ${side(warband.name, ours, 'ours')}
    <span class="battle-score-divider" aria-hidden="true">VS</span>
    ${side(opponent.armyName || opponent.name, theirs, 'theirs', opponent.armyName ? opponent.name : '')}
    ${opponent.memberId ? `<div class="battle-score-sync"><span id="battle-sync-status" role="status">${escape(session.status)}</span>
      ${button('Opponent roster', 'preview-connected-opponent')}</div>` : ''}
  </section>`;
}

function battleScoreControls(label, key, value, index, differentScore) {
  const quest = index === undefined;
  const name = quest ? key : `${key}-${index}`;
  const action = quest ? 'adjust-battle-quest' : 'adjust-battle-round';
  const hint = `battle-difference-${name}`;
  const differs = differentScore !== undefined;
  const step = delta => `<button class="button secondary counter-step" type="button" data-action="${action}" data-delta="${delta}"
    aria-label="${delta > 0 ? 'Add' : 'Subtract'} ${Math.abs(delta)} ${escape(label)}">${delta > 0 ? '+' : '−'}${Math.abs(delta)}</button>`;
  return `<div class="counter-field battle-points ${key}">
    <label for="field-${name}">${escape(label)}</label>
    <div class="battle-point-controls">${step(-1)}
      <input id="field-${name}" name="${name}" value="${value ?? ''}" type="number" min="0" max="2147483647" step="1" inputmode="numeric" placeholder="—"${quest ? ' data-battle-quest-points' :
        ` aria-describedby="${hint}"${differs ? ' aria-invalid="true"' : ''}`}>
      ${step(1)}</div>${quest ? '' : `<div class="battle-point-quick">${step(5)}</div>`}
    ${quest ? '' : `<p class="battle-field-difference" id="${hint}"${differs ? '' : ' hidden'}>${differs ? battleDifferenceHint(differentScore) : ''}</p>`}
  </div>`;
}

function battleRoundNav(rounds, session) {
  const score = value => value === null ? '—' : fmt(value);
  return visibleBattleRounds(rounds).map((row, index) => {
    const state = session?.draft.opponent.memberId ? battleRoundComparison(row, session.theirs[index]).state : '';
    return `<button type="button" class="button secondary battle-round-link" data-action="select-battle-round" data-id="${index}"
      data-round-state="${state}"${index === battleRoundIndex ? ' aria-current="step"' : ''}>
      <strong>Round ${index + 1}</strong><span data-round-score>${score(row.warbandPoints)} – ${score(row.opponentPoints)}</span></button>`;
  }).join('');
}

function battleRoundTracker(draft, yourName = 'You', opponentName = 'Opponent', session = null) {
  const rounds = Ledger.normalizeBattleRounds(draft.battleRounds);
  const visible = visibleBattleRounds(rounds);
  battleRoundIndex = Math.min(battleRoundIndex, visible.length - 1);
  return `<div class="stack battle-round-tracker">
    <nav id="battle-round-nav" class="battle-round-nav" aria-label="Battle rounds">${battleRoundNav(rounds, session)}</nav>
    ${session?.draft.opponent.memberId ? battleAdvanceWarning(session) : ''}
    ${rounds.map((row, index) => {
      const [yourDifference, opponentDifference] = battleScoreDifferences(row, session?.theirs[index]);
      return `<section class="panel battle-round" data-battle-round="${index}"${index !== battleRoundIndex ? ' hidden' : ''}
      aria-labelledby="battle-round-title-${index}">
      <div class="battle-round-header"><h2 id="battle-round-title-${index}" tabindex="-1">Round ${index + 1}</h2>
        <div class="battle-round-arrows">${button('Previous', 'select-battle-round', { id: String(index - 1), disabled: index === 0 })}
          ${button('Next round', 'select-battle-round', { id: String(index + 1), disabled: index >= visible.length - 1 })}</div></div>
      <div class="battle-round-points">
        ${battleScoreControls(yourName, 'warbandPoints', row.warbandPoints, index, yourDifference)}
        ${battleScoreControls(opponentName, 'opponentPoints', row.opponentPoints, index, opponentDifference)}
      </div>
      ${session?.draft.opponent.memberId ? `<div class="battle-round-comparison" data-battle-comparison="${index}" role="status">${battleComparisonMarkup(row, session, index)}</div>` : ''}
      <div class="battle-round-options">
        <div data-initiative-disputed="${battleInitiativeDiffers(row, session?.theirs[index])}">${select('Initiative', `initiative-${index}`, [['', 'Undecided'], ['warband', yourName], ['opponent', opponentName]], row.initiative)}</div>
        ${Ledger.canExtendBattle(index + 1) ? select('After this round', `extension-${index}`, Ledger.roundExtensions, row.extension) : ''}
      </div></section>`;
    }).join('')}
    <section class="panel battle-quest-counter">${battleScoreControls('Quest Points', 'battleViewQuestPoints', draft.battleViewQuestPoints ?? 0)}</section>
  </div>`;
}

function battleDifferenceHint(points) {
  return `Opponent entered ${fmt(points)}`;
}

function battleAdvanceWarning(session) {
  return `<div id="battle-advance-warning" class="battle-score-prompt" role="status">${battleAdvanceWarningContent(session)}</div>`;
}

function battleAdvanceWarningContent(session) {
  const index = session.warnedRound;
  if (index == null || session.closed || battleSessionReport(session)) return '';
  const [ours, theirs, initiative] = session.theirs[index] ?? [];
  const pending = [ours == null || theirs == null ? 'victory points' : '',
    session.initiativeSupported !== false && !initiative ? 'initiative' : ''].filter(Boolean);
  return pending.length ? `<p>Your opponent still has ${pending.join(' and ')} to enter for round ${index + 1}.</p>
    <div class="actions">${button(`Review round ${index + 1}`, 'review-battle-round', { id: String(index) })}</div>` : '';
}

function battleScorePrompt(session) {
  if (!session.draft.opponent.memberId) return '';
  const rounds = battleDisputedRounds(session);
  return `<div id="battle-score-prompt" class="battle-score-prompt" data-rounds="${rounds.join(',')}"${rounds.length ? '' : ' hidden'}>
    <p id="battle-score-prompt-text" role="alert">${battleScorePromptText(rounds, session)}</p>
    <div class="actions" id="battle-score-prompt-actions">${battleScoreReviewButtons(rounds)}</div>
  </div>`;
}

function battleScorePromptText(rounds, session) {
  if (!rounds.length) return '';
  const label = rounds.length === 1 ? 'round' : 'rounds';
  const numbers = rounds.map(index => index + 1).join(', ');
  return rounds.some(index => battleInitiativeDiffers(session.draft.battleRounds[index], session.theirs[index]))
    ? `Your entries differ in ${label} ${numbers}. Review the highlighted scores or initiative.`
    : `Your scores differ in ${label} ${numbers}. Review the highlighted victory points.`;
}

function battleDisputedRounds(session) {
  return visibleBattleRounds(session.draft.battleRounds).flatMap((row, index) =>
    battleRoundComparison(row, session.theirs[index]).state === 'different' ? [index] : []);
}

function battleScoreReviewButtons(rounds) {
  return rounds.map(index => button(`Review round ${index + 1}`, 'review-battle-round', { id: String(index) })).join('');
}

function battleComparisonMarkup(row, session, index) {
  const theirs = session.theirs[index];
  const comparison = battleRoundComparison(row, theirs);
  const opponent = session.draft.opponent;
  const initiative = theirs?.[2] === 'warband' ? battleViewArmy()?.name : theirs?.[2] === 'opponent' ? opponent.armyName || opponent.name : '';
  const details = [comparison.score, session.initiativeSupported ? `Initiative · ${initiative || 'pending'}` : ''].filter(Boolean);
  return `<strong class="battle-comparison-${comparison.state}">${comparison.label}</strong>${details.length ? `<span>Opponent’s scorecard · ${details.map(escape).join(' · ')}</span>` : ''}`;
}

function refreshBattleComparison(session) {
  refreshBattleAdvanceWarning(session);
  const status = document.querySelector('#battle-sync-status');
  if (status && status.textContent !== session.status) status.textContent = session.status;
  const prompt = document.querySelector('#battle-score-prompt');
  const disputed = battleDisputedRounds(session);
  const roundList = disputed.join(',');
  if (prompt && prompt.dataset.rounds !== roundList) {
    prompt.dataset.rounds = roundList;
    prompt.hidden = !disputed.length;
    document.querySelector('#battle-score-prompt-actions').innerHTML = battleScoreReviewButtons(disputed);
  }
  if (prompt) {
    const text = document.querySelector('#battle-score-prompt-text');
    const message = battleScorePromptText(disputed, session);
    if (text.textContent !== message) text.textContent = message;
  }
  for (const [index, row] of session.draft.battleRounds.entries()) {
    const navButton = document.querySelector(`.battle-round-link[data-id="${index}"]`);
    if (navButton) navButton.dataset.roundState = battleRoundComparison(row, session.theirs[index]).state;
    const target = document.querySelector(`[data-battle-comparison="${index}"]`);
    const markup = battleComparisonMarkup(row, session, index);
    if (target && target.innerHTML !== markup) target.innerHTML = markup;
    const initiative = document.querySelector(`#field-initiative-${index}`);
    const initiativeDiffers = battleInitiativeDiffers(row, session.theirs[index]);
    const initiativeField = initiative?.closest?.('[data-initiative-disputed]');
    if (initiativeField) initiativeField.dataset.initiativeDisputed = String(initiativeDiffers);
    if (initiativeDiffers) initiative?.setAttribute('aria-invalid', 'true');
    else initiative?.removeAttribute('aria-invalid');
    battleScoreDifferences(row, session.theirs[index]).forEach((differentScore, side) => {
      const name = `${side === 0 ? 'warbandPoints' : 'opponentPoints'}-${index}`;
      const input = document.querySelector(`#field-${name}`);
      const hint = document.querySelector(`#battle-difference-${name}`);
      if (!input || !hint) return;
      const differs = differentScore !== undefined;
      if (differs && !input.hasAttribute('aria-invalid')) input.setAttribute('aria-invalid', 'true');
      if (!differs && input.hasAttribute('aria-invalid')) input.removeAttribute('aria-invalid');
      const message = differs ? battleDifferenceHint(differentScore) : '';
      if (hint.textContent !== message) hint.textContent = message;
      if (hint.hidden === differs) hint.hidden = !differs;
    });
  }
}

function refreshBattleAdvanceWarning(session) {
  const warning = document.querySelector('#battle-advance-warning');
  if (!warning) return;
  const markup = battleAdvanceWarningContent(session);
  if (warning.innerHTML !== markup) warning.innerHTML = markup;
}

function reviewBattleRound(id) {
  if (battleViewTab !== 'tracker') selectBattleViewTab('tracker', { focus: false });
  selectBattleRound(id, undefined, { warn: false });
  document.querySelector(`#battle-round-title-${id}`)?.scrollIntoView?.({ block: 'center' });
}

function refreshBattleScorecard(session, replaceNav = false) {
  const rounds = session.draft.battleRounds;
  const visible = visibleBattleRounds(rounds);
  const [ours, theirs] = battleScore(visible).split(' – ');
  const ownTotal = document.querySelector('#battle-total-ours');
  const otherTotal = document.querySelector('#battle-total-theirs');
  if (ownTotal && ownTotal.textContent !== ours) ownTotal.textContent = ours;
  if (otherTotal && otherTotal.textContent !== theirs) otherTotal.textContent = theirs;
  const nav = document.querySelector('#battle-round-nav');
  if (nav && replaceNav) nav.innerHTML = battleRoundNav(rounds, session);
  visible.forEach((row, index) => {
    const navButton = nav?.querySelector(`[data-id="${index}"]`);
    const roundScore = navButton?.querySelector('[data-round-score]');
    if (roundScore) roundScore.textContent = `${row.warbandPoints === null ? '—' : fmt(row.warbandPoints)} – ${row.opponentPoints === null ? '—' : fmt(row.opponentPoints)}`;
    for (const key of ['warbandPoints', 'opponentPoints', 'initiative']) {
      const input = document.querySelector(`#field-${key}-${index}`);
      const value = String(row[key] ?? '');
      if (input && input !== document.activeElement && input.value !== value) input.value = value;
    }
    const next = document.querySelector(`[data-battle-round="${index}"] [data-id="${index + 1}"]`);
    if (next) next.disabled = index >= visible.length - 1;
  });
  if (session.draft.opponent.memberId) refreshBattleComparison(session);
}

function selectBattleRound(id, trigger, { warn = true } = {}) {
  const session = getBattleSession();
  const index = Number(id);
  if (!session || !visibleBattleRounds(session.draft.battleRounds)[index]) return;
  if (index !== battleRoundIndex && session.draft.opponent.memberId) {
    session.warnedRound = warn && index > battleRoundIndex ? battleRoundIndex : undefined;
    refreshBattleAdvanceWarning(session);
    if (session.warnedRound != null) void syncBattleScores(session);
  }
  battleRoundIndex = index;
  for (const panel of main.querySelectorAll('[data-battle-round]')) panel.hidden = Number(panel.dataset.battleRound) !== index;
  for (const step of main.querySelectorAll('.battle-round-link')) {
    if (Number(step.dataset.id) === index) step.setAttribute('aria-current', 'step');
    else step.removeAttribute('aria-current');
  }
  if (!trigger?.classList.contains('battle-round-link')) document.querySelector(`#battle-round-title-${index}`)?.focus({ preventScroll: true });
}

function updateBattleRound(input) {
  const group = input.closest('[data-battle-round]');
  if (!group || !input.validity.valid) return;
  const session = getBattleSession();
  const draft = session?.draft ?? battleViewArmy();
  const rounds = Ledger.normalizeBattleRounds(draft.battleRounds);
  const index = Number(group.dataset.battleRound);
  const key = input.name.split('-')[0];
  const value = input.type === 'number' ? input.value === '' ? null : Number(input.value) : input.value;
  if (!rounds[index] || !Object.hasOwn(rounds[index], key) || rounds[index][key] === value) return;
  rounds[index][key] = value;
  draft.battleRounds = rounds;
  if (session) {
    if (session.draft.opponent.memberId && ['warbandPoints', 'opponentPoints', 'initiative'].includes(key)) {
      const { warbandPoints, opponentPoints, initiative } = rounds[index];
      const scorecard = [warbandPoints, opponentPoints];
      if (key === 'initiative' || initiative || session.draft.pending[index]?.length === 3) scorecard.push(initiative || null);
      session.draft.pending[index] = scorecard;
      queueBattleScoreSync(session);
    }
    refreshBattleScorecard(session, key === 'extension');
  }
  saveBattleDraft(session);
  markBattleViewChanged();
}

function saveBattleDraft(session) {
  if (session) persistBattleSession(session);
  else if (!CampaignStore.save()) tell('Battle Tracker changes could not be saved in this browser.', true);
}

function updateBattleQuestPoints(input) {
  if (!input.validity.valid) return;
  const session = getBattleSession();
  const draft = session?.draft ?? battleViewArmy();
  if (!draft) return;
  const value = Math.max(0, Ledger.integer(input.value));
  input.value = value;
  if ((draft.battleViewQuestPoints ?? 0) === value) return;
  draft.battleViewQuestPoints = value;
  saveBattleDraft(session);
  markBattleViewChanged();
}

function adjustBattleCounter(trigger, update) {
  const field = trigger.closest('.counter-field');
  const input = field?.querySelector('input[type="number"]');
  if (!input) return;
  const points = Math.max(0, Ledger.integer(input.value) + Ledger.integer(trigger.dataset.delta));
  input.value = input.max ? Math.min(Number(input.max), points) : points;
  update(input, true);
}

function recordedBattleRounds(rounds, first, second) {
  const rows = Ledger.normalizeBattleRounds(rounds).map((row, index) => {
    if (!row.initiative && row.warbandPoints === null && row.opponentPoints === null && !row.extension) return '';
    const initiative = row.initiative === 'warband' ? first : row.initiative === 'opponent' ? second : '—';
    const extension = Ledger.roundExtensions.find(([key]) => key === row.extension)?.[1] ?? '—';
    const format = score => score === null ? '—' : fmt(score);
    return `<tr><th scope="row">${index + 1}</th><td>${escape(initiative)}</td><td>${format(row.warbandPoints)}</td><td>${format(row.opponentPoints)}</td>
      <td>${row.extension ? extension : '—'}</td></tr>`;
  }).join('');
  return rows ? `<section><h3>Battle Tracker</h3><p class="meta">${escape(first)} ${battleScore(Ledger.normalizeBattleRounds(rounds))} ${escape(second)}</p>
    <div class="table-scroll"><table><thead><tr><th scope="col">Round</th><th scope="col">Initiative</th><th scope="col">Warband pts</th><th scope="col">Opponent pts</th><th scope="col">Extension</th></tr></thead>
    <tbody>${rows}</tbody></table></div></section>` : '';
}

function battleViewUnitCards(warband, units, battles, stats = warband) {
  const draft = new Map(stats.battleView.map(row => [row.id, row]));
  units.sort((a, b) => Number(Boolean(draft.get(a.id)?.dead)) - Number(Boolean(draft.get(b.id)?.dead)));
  return units.map(unit => {
    const row = draft.get(unit.id);
    const name = Ledger.unitName(unit);
    const counter = (key, label) => `<div class="counter-field"><label>${label}<input type="number" name="${key}" min="0" step="1" inputmode="numeric" value="${row?.[key] ?? 0}"
      data-battle-counter data-id="${escape(unit.id)}" aria-label="${label} for ${escape(name)}"></label>
      <div class="counter-adjustments" aria-label="Adjust ${label} for ${escape(name)}">${[1, -1].map(delta =>
        `<button class="button secondary counter-step" type="button" data-action="adjust-battle-unit" data-delta="${delta}" aria-label="${delta > 0 ? 'Add' : 'Subtract'} 1 ${label} for ${escape(name)}">${delta > 0 ? '+' : ''}${delta}</button>`).join('')}</div></div>`;
    const controls = `<div class="battle-view-controls">
        ${counter('kills', 'Kills')}
        <label class="battle-view-dead"><input type="checkbox" name="dead" data-battle-counter data-id="${escape(unit.id)}"
          aria-label="Mark ${escape(name)} dead"${row?.dead ? ' checked' : ''}> Dead</label>
      </div>`;
    return `<section class="battle-view-unit${row?.dead ? ' is-dead' : ''}">
      ${controls}
      ${unitDatacard(warband, unit, battles)}
    </section>`;
  });
}

function updateBattleView(input, finalize = false) {
  const warband = battleViewArmy();
  const session = getBattleSession();
  const unit = warband?.units.find(item => item.id === input.dataset.id);
  if (!unit || warband.archived || !Ledger.battleReady(unit, warband.id, CampaignStore.data.battles)) return;
  const rows = (session?.draft ?? warband).battleView;
  const index = rows.findIndex(row => row.id === unit.id);
  const previous = rows[index] ?? Ledger.unitBattleStats({});
  const key = input.name;
  if (!['kills', 'dead'].includes(key)) return;
  const value = key === 'dead' ? input.checked : input.validity.valid ? Ledger.integer(input.value, previous[key]) : previous[key];
  if (key !== 'dead' && finalize) input.value = value;
  if (value === previous[key]) return;
  const row = { ...previous, id: unit.id, [key]: value };
  if (row.dead || row.kills || row.questPoints) {
    if (index < 0) rows.push(row);
    else rows[index] = row;
  } else if (index >= 0) {
    rows.splice(index, 1);
  }
  saveBattleDraft(session);
  markBattleViewChanged();
  if (key === 'dead') {
    render();
    [...main.querySelectorAll('[data-battle-counter][name="dead"]')].find(control => control.dataset.id === unit.id)?.focus({ preventScroll: true });
  }
}

function battleViewSeed(warband, battles, session = null) {
  const stats = session?.draft ?? warband;
  const draft = new Map(stats.battleView.map(row => [row.id, row]));
  return {
    armyId: warband.id,
    questPoints: stats.battleViewQuestPoints ?? 0,
    rounds: visibleBattleRounds(Ledger.normalizeBattleRounds(stats.battleRounds)),
    ...(session ? { session } : {}),
    awards: battleReadyUnits(warband, battles).map(unit => ({
      ...Ledger.unitBattleStats(draft.get(unit.id) ?? {}), questPoints: 0, armyId: warband.id, unitId: unit.id, unitName: Ledger.unitName(unit), scars: 0,
    })),
  };
}

window.addEventListener('beforeunload', event => {
  if (!battleViewChanged) return;
  event.preventDefault();
  event.returnValue = '';
});
