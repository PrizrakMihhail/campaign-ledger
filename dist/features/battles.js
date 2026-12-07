'use strict';

const filters = { query: '', result: '' };

function resetBattleFilters() {
  Object.assign(filters, { query: '', result: '' });
}

function battleRow(b, perspective) {
  const first = army(b.armyId)?.name || 'Unknown warband';
  const second = army(b.opponentArmyId)?.name || b.opponent || 'External opponent';
  const result = Ledger.resultFor(b, perspective);
  return `<div class="list-item"><button type="button" class="list-button row" data-action="view-battle" data-id="${escape(b.id)}">${tile('swords')}<span class="row-main"><strong class="row-title">${escape(b.title)}</strong><span class="meta row-sub">${escape(first)} vs ${escape(second)} · ${makeDate(b.date)}</span></span>${badge(result)}</button></div>`;
}

function battles() {
  const warband = viewedArmy();
  const hasDraft = warband && Aftermath.hasDraft({ primary: warband.id });
  const title = heading('Battles', warband?.name, warband && !warband.archived ? add(hasDraft ? 'Resume aftermath' : 'Record battle', 'new-battle') : '');
  if (!warband) return title + pendingBattleSection() + empty('No warband selected', 'Select or create a warband to view its battles.', pageLink('View warbands', 'warbands'));
  return title + pendingBattleSection() + section('Battle record',
    `<div class="filter-row" id="battle-filters">${field('Search', 'query', filters.query, { placeholder: 'Search battles', type: 'search' })}${select('Result', 'result', [['', 'All results'], ...Ledger.resultOptions], filters.result)}</div><div id="battle-results">${battleResults()}</div>`);
}

function battleResults() {
  const search = filters.query.toLowerCase().trim();
  const warband = viewedArmy();
  const battles = warbandBattles(warband);
  const rows = battles.filter(b => {
    if (filters.result && Ledger.resultFor(b, warband.id) !== filters.result) return false;
    return !search || [b.title, b.battleplan, b.opponent, b.notes, ...Ledger.participants(b).map(id => army(id)?.name)].some(v => v?.toLowerCase().includes(search));
  });
  if (rows.length) return rows.map(battle => battleRow(battle, warband.id)).join('');
  if (battles.length) return empty('No matching battles', 'Try a different search or filter.');
  return empty('No battles yet', warband?.archived ? '' : 'Record your first result to start the battle history.');
}

const resultFromScore = (your, their) => your === their ? 'Draw' : your > their ? 'Victory' : 'Defeat';

function battleForm(existing, seed, campaignMembers = [], review, campaign = connectedCampaign()) {
  const session = seed?.session;
  const locked = session?.draft.opponent;
  const b = existing || review || (session ? { opponent: locked.name, opponentMemberId: locked.memberId,
    opponentCampaignArmyId: locked.armyId, title: session.draft.battleplan || `Battle against ${locked.name}`,
    battleplan: session.draft.battleplan } : {});
  const c = CampaignStore.data.campaign;
  const settings = campaign?.settings ?? c;
  const pack = CampaignAddons.presetsEnabled(settings) ? settings.pack : '';
  const buildingBenefits = date => existing
    ? { glory: b.buildingGlory ?? 0, resource: b.buildingResource ?? 0, infirmary: Boolean(b.infirmaryUnit) }
    : CampaignEconomy.aftermathBenefits(connectedCampaign() ?? campaign, Account.user?.id, date, Boolean(c.resource));
  const availableBuildings = buildingBenefits();
  const treatment = availableBuildings.infirmary;
  const treatableUnits = id => (army(id)?.units ?? []).filter(unit => unit.status !== 'Retired' &&
    (unit.id === b.infirmaryUnit || Ledger.rosterStatus(unit, id, CampaignStore.data.battles) !== 'Retired'));
  const treatmentChoices = id => [['', 'Skip treatment'], ...treatableUnits(id).map(unit => [unit.id, Ledger.unitName(unit)])];
  const buildingNotes = date => {
    const benefits = buildingBenefits(date);
    return [benefits.glory && `Fortress · +${benefits.glory} Glory Points`,
      benefits.resource && `Trade Route · +${benefits.resource} ${c.resource}`].filter(Boolean).join(' · ');
  };
  const eligible = CampaignStore.data.armies.filter(a => !a.archived || (existing && Ledger.participants(b).includes(a.id)));
  const primary = b.armyId || eligible.find(a => a.id === (seed?.armyId ?? viewedArmy()?.id))?.id || eligible[0]?.id;
  if (!primary) {
    tell('Create or restore a warband to record a battle.', true);
    return;
  }
  const firstOptions = armyOptions(seed ? eligible.filter(a => a.id === primary) : eligible);
  if (b.armyId && !army(b.armyId)) firstOptions.push([b.armyId, 'Unknown warband']);
  const managed = Boolean(managedLedgerRoute());
  const shared = managed && !b.reviewKey && (!session || Boolean(locked.memberId));
  const campaignOpponents = new Map(campaignMembers.map(member => {
    const active = member.armies.find(warband => warband.active);
    return [`member:${member.id}`, { id: member.id, armyId: active?.id, name: active?.name || member.name,
      label: active ? `${active.name} · ${member.name}` : member.name }];
  }));
  const preselected = b.opponentMemberId;
  const savedOpponent = preselected ? `member:${preselected}` : b.opponentArmyId || '';
  if (b.opponentMemberId && !campaignOpponents.has(savedOpponent)) {
    campaignOpponents.set(savedOpponent, {
      id: b.opponentMemberId, armyId: b.opponentCampaignArmyId, name: b.opponent,
      label: locked?.armyName || b.opponent || 'Campaign player',
    });
  }
  const opponentOptions = yourArmy => [
    ['', 'External opponent'],
    ...[...campaignOpponents].map(([key, opponent]) => [key, opponent.label]),
    ...armyOptions(eligible.filter(a => a.id !== yourArmy)),
    ...(b.opponentArmyId && !army(b.opponentArmyId) && b.opponentArmyId !== yourArmy ? [[b.opponentArmyId, 'Unknown warband']] : []),
  ];
  const drafts = new Map();
  const pairings = shared && !session ? openStagePairings(campaign, existing).filter(pair => campaignOpponents.has(`member:${pair.opponent}`)) : [];
  const awardKey = (armyId, unitId) => JSON.stringify([armyId, unitId]);
  for (const award of b.awards ?? seed?.awards ?? []) drafts.set(awardKey(award.armyId, award.unitId), award);
  const questDrafts = new Map([[primary, b.questPoints ?? seed?.questPoints ?? seed?.awards.reduce((sum, award) => sum + award.questPoints, 0) ?? 0]]);
  const aftermath = Aftermath.draft({ primary, existing, review, session });
  let questArmyId;

  function questTarget(armyId) {
    const warband = army(armyId);
    if (b.questId && b.armyId === armyId) return warband?.quests.find(quest => quest.id === b.questId) ?? { id: b.questId, title: 'Removed quest' };
    return Ledger.activeQuest(warband);
  }

  function readRows(form) {
    return [...form.querySelectorAll('[data-award]')].map(row => {
      const { army: armyId, unit: unitId, name: unitName } = row.dataset;
      return { armyId, unitId, unitName, delta: row.querySelector('[data-renown]').value, scars: row.querySelector('[data-scars]').value };
    });
  }

  function refreshParticipants(form) {
    const fields = form.elements;
    for (const award of readRows(form)) {
      const key = awardKey(award.armyId, award.unitId);
      drafts.set(key, { ...drafts.get(key), ...award });
    }

    const yourArmy = fields.armyId.value;
    if (treatment && fields.infirmaryUnit) {
      const selected = fields.infirmaryUnit.value;
      const options = treatmentChoices(yourArmy);
      fields.infirmaryUnit.replaceChildren(...options.map(([id, label]) => new Option(label, id)));
      fields.infirmaryUnit.value = options.some(([id]) => id === selected) ? selected : '';
    }
    if (questArmyId) questDrafts.set(questArmyId, fields.questPoints.value);
    const quest = questTarget(yourArmy);
    fields.questPoints.disabled = !quest;
    fields.questPoints.value = quest ? questDrafts.get(yourArmy) ?? 0 : 0;
    form.querySelector('#battle-quest-target').textContent = quest ? quest.title : 'No active quest for this warband.';
    questArmyId = yourArmy;
    const opponent = fields.opponentArmyId.value;
    if (!locked) {
      const options = opponentOptions(yourArmy);
      fields.opponentArmyId.replaceChildren(...options.map(([key, label]) => new Option(label, key)));
      fields.opponentArmyId.value = options.some(([key]) => key === opponent) ? opponent : '';
      fields.opponent.disabled = Boolean(fields.opponentArmyId.value);
    }
    const localOpponent = campaignOpponents.has(fields.opponentArmyId.value) ? '' : fields.opponentArmyId.value;
    fields.oppDelta.disabled = b.reviewKey ? true : !localOpponent && !campaignOpponents.has(fields.opponentArmyId.value);
    if (fields.oppResourceDelta) fields.oppResourceDelta.disabled = fields.oppDelta.disabled;

    const ids = [yourArmy, localOpponent].filter(Boolean);
    let index = 0;
    form.querySelector('#battle-awards').innerHTML = ids.map(id => {
      const a = army(id);
      const units = new Map((a?.units || []).filter(u => Ledger.battleReady(u, id, CampaignStore.data.battles) || drafts.has(awardKey(id, u.id))).map(u => [u.id, u.name]));
      for (const award of drafts.values()) if (award.armyId === id && !units.has(award.unitId)) units.set(award.unitId, award.unitName || 'Removed unit');
      if (!units.size) return '';
      const rows = [...units].map(([unitId, name]) => {
        const previous = drafts.get(awardKey(id, unitId));
        const stats = battleStatsText(previous);
        const unit = a?.units.find(item => item.id === unitId);
        const keywords = previous?.dead && unit ? unitProfile(a, unit)?.keywords : undefined;
        const destroyed = keywords && !keywords.some(keyword => /^(unique|manifestation)$/i.test(keyword));
        const fieldId = `award-${++index}`;
        return `<tr data-award data-army="${escape(id)}" data-unit="${escape(unitId)}" data-name="${escape(name)}"${destroyed ? ' data-destroyed' : ''}>
          <th scope="row">${escape(name)}${stats ? `<span class="meta row-sub">${stats}</span>` : ''}</th>
          <td><input name="${fieldId}-renown" type="number" min="0" step="1" value="${escape(previous?.delta ?? '')}" placeholder="0" aria-label="Renown for ${escape(name)}" data-renown></td>
          <td><input name="${fieldId}-scars" type="number" min="0" step="1" value="${escape(previous?.scars || '')}" placeholder="0" aria-label="Battle Scars for ${escape(name)}" data-scars></td>
        </tr>`;
      }).join('');
      return `<div class="award-group"><h3>${escape(a?.name || 'Unknown warband')}</h3><div class="table-scroll">
        <table class="battle-awards"><thead><tr><th scope="col">Unit</th><th scope="col">Renown</th><th scope="col">Battle Scars</th></tr></thead><tbody>${rows}</tbody></table>
      </div></div>`;
    }).join('') || '<p class="meta">Add battle-ready units to the participating warbands to log awards here.</p>';
  }

  const trackedScore = key => seed?.rounds?.some(round => round[key] != null)
    ? seed.rounds.reduce((sum, round) => sum + (round[key] ?? 0), 0) : '';
  const yourScore = b.victoryPoints ?? trackedScore('warbandPoints');
  const theirScore = b.opponentVictoryPoints ?? trackedScore('opponentPoints');
  const inferred = yourScore !== '' && theirScore !== '' ? resultFromScore(yourScore, theirScore) : 'Victory';
  const pairingField = pairings.length ? select('Current stage pairing', 'pairingId', [['', 'Unscheduled battle'],
    ...pairings.map(pair => [pair.id, [pair.round && `Round ${pair.round}`, campaignOpponents.get(`member:${pair.opponent}`).label, pair.battleplan].filter(Boolean).join(' · ')])], b.pairingId || '') : '';
  const participants = locked ? `<div class="full battle-record-matchup"><span>${escape(army(primary)?.name)}</span><span class="meta">vs</span><strong>${escape(locked.armyName || locked.name)}</strong></div>
    <input type="hidden" name="armyId" value="${escape(primary)}"><input type="hidden" name="opponentArmyId" value="${escape(savedOpponent)}">` :
    select('Warband', 'armyId', firstOptions, primary) + select('Opponent warband', 'opponentArmyId', opponentOptions(primary), savedOpponent) +
    field('External opponent name', 'opponent', b.opponentMemberId ? '' : b.opponent);
  const discrepancies = session ? seed.rounds.flatMap((row, index) =>
    battleRoundComparison(row, session.theirs[index]).state === 'different' ? [index + 1] : []) : [];
  const trackedResult = session ? JSON.stringify([seed.rounds, discrepancies]) : '';
  const resultFields = participants + pairingField + field('Battle title', 'title', b.title, { full: true, required: true }) + field('Date', 'date', b.date || Ledger.date(), { type: 'date', required: true }) +
    field('Battleplan', 'battleplan', b.battleplan) +
    field('Your victory points', 'victoryPoints', yourScore, { type: 'number', min: 0 }) +
    field('Opponent victory points', 'opponentVictoryPoints', theirScore, { type: 'number', min: 0 }) +
    select('Result for selected warband', 'result', Ledger.resultOptions, b.result || inferred) +
    (discrepancies.length ? `<label class="full battle-record-discrepancy"><input type="checkbox" name="scoreAcknowledged" required> Save this result with score differences in ${discrepancies.length === 1 ? 'round' : 'rounds'} ${discrepancies.join(', ')}</label>` : '');
  const rewardFields = Aftermath.preset(pack, c.resource) +
    field('Warband Glory Points change', 'delta', (b.delta ?? 0) - (b.buildingGlory ?? 0), { type: 'number' }) + field('Opponent Glory Points change', 'oppDelta', b.oppDelta ?? 0, { type: 'number' }) +
    (c.resource ? field(`Warband ${c.resource} change`, 'resourceDelta', (b.resourceDelta ?? 0) - (b.buildingResource ?? 0), { type: 'number' }) +
      field(`Opponent ${c.resource} change`, 'oppResourceDelta', b.oppResourceDelta ?? 0, { type: 'number' }) : '') +
    (availableBuildings.glory || availableBuildings.resource ? `<p class="full meta" data-building-rewards>${escape(buildingNotes(b.date || Ledger.date()))}</p>` : '') +
    field('Quest points acquired', 'questPoints', 0, { type: 'number', min: 0 }) + '<p class="meta battle-quest-target" id="battle-quest-target"></p>';
  const awardsFields = `<fieldset class="awards full"><legend>Unit awards</legend><p class="meta">Enter Renown earned and Battle Scars gained in this battle.</p>
    ${Aftermath.renownGuide(pack)}<div id="battle-awards"></div></fieldset>` + (treatment ?
    '<p class="full meta">Infirmary · Choose one unit and enter your D3 roll to heal that many Battle Scars.</p>' +
    select('Unit to treat', 'infirmaryUnit', treatmentChoices(primary), b.infirmaryUnit || '') +
    field('Infirmary D3 roll', 'infirmaryRoll', b.infirmaryRoll ?? '', { type: 'number', min: 1, max: 3 }) : '');
  const fields = Aftermath.header() +
    Aftermath.step('result', 'Battle result', 'Result and scores reviewed', resultFields, true) +
    Aftermath.step('rewards', 'Campaign rewards and quest', 'Glory, resources and quest progress reviewed', rewardFields) +
    Aftermath.step('units', 'Renown and Battle Scars', 'Unit awards reviewed', awardsFields) +
    Aftermath.step('notes', 'Aftermath notes', 'Notes reviewed', area('Aftermath notes', 'notes', b.notes, 4)) +
    Aftermath.savedActions();
  formDialog(review ? 'Review battle aftermath' : existing ? 'Edit battle' : 'Record battle', fields, (v, form) => {
    if (session && (!getBattleSession() || getBattleSession() !== session || localStorage.getItem(session.key) !== session.stored)) {
      throw new Error('This game changed in another tab. Reload the draft before recording.');
    }
    if (v.opponentArmyId === v.armyId) throw new Error('Choose a different opponent warband.');
    const questPoints = whole(v.questPoints ?? 0, 'Quest points acquired', 0);
    const quest = questTarget(v.armyId);
    if (questPoints && !quest) throw new Error('Start a quest for this warband before awarding Quest Points.');
    const awards = readRows(form).flatMap(award => {
      const delta = whole(award.delta, 'Renown award', 0);
      const scars = whole(award.scars, 'Battle Scars gained', 0);
      const previous = drafts.get(awardKey(award.armyId, award.unitId));
      const stats = Ledger.unitBattleStats(previous ?? {});
      if (!delta && !scars && !stats.kills && !stats.questPoints && !stats.dead) return [];
      return [{ ...award, id: previous?.id || Ledger.id(), delta, scars, ...stats }];
    });
    const benefits = buildingBenefits(v.date);
    let infirmary = {};
    if (v.infirmaryUnit) {
      const unit = treatableUnits(v.armyId).find(item => item.id === v.infirmaryUnit);
      if (!benefits.infirmary || !unit) throw new Error('Choose a unit eligible for Infirmary treatment on this battle date.');
      const roll = whole(v.infirmaryRoll, 'Infirmary D3 roll', 1);
      if (roll > 3) throw new Error('Enter an Infirmary D3 roll from 1 to 3.');
      const award = awards.find(item => item.armyId === v.armyId && item.unitId === unit.id);
      const timeline = CampaignStore.data.battles;
      const position = existing ? timeline.indexOf(existing) : timeline.length;
      const history = timeline.filter((battle, index) => battle !== existing &&
        (battle.date < v.date || (battle.date === v.date && index < position)));
      const healed = Math.min(roll, Ledger.unitBattleScars(unit, v.armyId, history) + (award?.scars ?? 0));
      if (!healed) throw new Error('That unit has no Battle Scars to heal.');
      if (award) award.healed = healed;
      else awards.push({ id: drafts.get(awardKey(v.armyId, unit.id))?.id || Ledger.id(), armyId: v.armyId,
        unitId: unit.id, unitName: unit.name, delta: 0, scars: 0, healed });
      infirmary = { infirmaryUnit: unit.id, infirmaryRoll: roll };
    }
    const campaignOpponent = campaignOpponents.get(v.opponentArmyId);
    const sameOpponent = campaignOpponent && campaignOpponent.id === b.opponentMemberId;
    const opponentName = sameOpponent ? b.opponent : campaignOpponent?.name;
    const opponentArmyId = sameOpponent ? b.opponentCampaignArmyId : campaignOpponent?.armyId;
    const values = { title: required(v.title, 'Battle title'), date: v.date, armyId: v.armyId,
      opponentArmyId: campaignOpponent ? '' : v.opponentArmyId, opponent: opponentName || locked?.name || v.opponent?.trim() || '',
      ...(b.reviewKey ? { reviewKey: b.reviewKey } : {}),
      ...(shared && (campaignOpponent || seed || b.shared) ? { shared: true, opponentMemberId: campaignOpponent?.id || '', opponentCampaignArmyId: opponentArmyId || '' } : {}),
      ...(shared ? { pairingId: session?.route.matchId ?? v.pairingId ?? b.pairingId ?? '' } : {}),
      victoryPoints: v.victoryPoints == null || v.victoryPoints === '' ? null : whole(v.victoryPoints, 'Your victory points', 0),
      opponentVictoryPoints: v.opponentVictoryPoints == null || v.opponentVictoryPoints === '' ? null : whole(v.opponentVictoryPoints, 'Opponent victory points', 0),
      result: v.result, battleplan: v.battleplan.trim(), notes: v.notes.trim(), delta: whole(v.delta, 'Warband Glory Points change') + benefits.glory,
      oppDelta: whole(v.oppDelta ?? 0, 'Opponent Glory Points change'),
      resourceDelta: c.resource ? whole(v.resourceDelta, 'Warband campaign resource change') + benefits.resource : b.resourceDelta ?? 0,
      oppResourceDelta: c.resource ? whole(v.oppResourceDelta ?? 0, 'Opponent campaign resource change') : b.oppResourceDelta ?? 0,
      ...(benefits.glory ? { buildingGlory: benefits.glory } : {}), ...(benefits.resource ? { buildingResource: benefits.resource } : {}), ...infirmary,
      questId: quest?.id ?? '', questPoints, rounds: Ledger.normalizeBattleRounds(b.rounds ?? seed?.rounds), awards };
    const finish = result => {
      aftermath.clear();
      return result;
    };
    if (session) {
      const saved = recordBattleSession(session, values, shared);
      return shared ? saved.then(finish) : finish(saved);
    }

    const battles = CampaignStore.data.battles;
    const previous = existing && { ...existing };
    if (existing) {
      delete existing.infirmaryUnit;
      delete existing.infirmaryRoll;
      Object.assign(existing, values);
    }
    else {
      if (b.reviewKey && battles.some(battle => battle.reviewKey === b.reviewKey)) throw new Error('You already accepted this aftermath.');
      battles.push({ id: Ledger.id(), ...values });
    }
    const warband = seed?.armyId === v.armyId ? army(v.armyId) : undefined;
    const previousTracker = warband ? {
      battleView: warband.battleView, battleViewQuestPoints: warband.battleViewQuestPoints, battleRounds: warband.battleRounds,
    } : undefined;
    if (warband) Object.assign(warband, { battleView: [], battleViewQuestPoints: 0, battleRounds: Ledger.normalizeBattleRounds() });
    if (!CampaignStore.save()) {
      if (previous) {
        for (const key of Object.keys(values)) if (!Object.hasOwn(previous, key)) delete existing[key];
        Object.assign(existing, previous);
      } else battles.pop();
      if (warband) Object.assign(warband, previousTracker);
      throw new Error(CampaignStore.conflict ? 'The ledger changed in another tab. The saved aftermath draft is still available.' :
        'The result could not be saved to this ledger.');
    }
    if (warband) clearBattleViewChanges();
    resetBattleFilters();
    return finish(['Battle saved.', 'battles', true]);
  }, {
    label: review ? 'Accept aftermath' : 'Save battle',
    cancelLabel: 'Close',
    description: review ? 'Check the reported outcome and enter your Glory Points, Renown, and Battle Scars.' :
      shared ? 'Results against campaign players appear in the shared Battles Ledger.' : '',
    remove: existing ? button('Delete battle', 'remove-battle', { id: b.id, type: 'danger' }) : '',
  });

  const form = dialog.querySelector('form');
  refreshParticipants(form);
  const refreshBuildingNotes = () => {
    const element = form.querySelector('[data-building-rewards]');
    const date = form.elements.date?.value;
    if (element && date) element.textContent = buildingNotes(date);
    if (treatment && form.elements.infirmaryUnit) {
      const eligible = buildingBenefits(date).infirmary;
      form.elements.infirmaryUnit.disabled = !eligible;
      form.elements.infirmaryRoll.disabled = !eligible;
    }
  };
  if (treatment || availableBuildings.glory || availableBuildings.resource) refreshBuildingNotes();
  let overrideResult = Boolean(b.result && b.result !== inferred);
  form.addEventListener('input', ({ target }) => {
    if (target.name === 'result') overrideResult = true;
    if (overrideResult || !['victoryPoints', 'opponentVictoryPoints'].includes(target.name)) return;
    const { victoryPoints, opponentVictoryPoints, result } = form.elements;
    if (victoryPoints.value !== '' && opponentVictoryPoints.value !== '' && victoryPoints.validity.valid && opponentVictoryPoints.validity.valid) {
      result.value = resultFromScore(Number(victoryPoints.value), Number(opponentVictoryPoints.value));
    }
  });
  form.addEventListener('change', event => {
    if (event.target.name === 'date') refreshBuildingNotes();
    if (event.target.name === 'result') overrideResult = true;
    if (event.target.name === 'pairingId') {
      const pairing = pairings.find(item => item.id === event.target.value);
      if (pairing) {
        form.elements.opponentArmyId.value = `member:${pairing.opponent}`;
        if (pairing.battleplan) form.elements.battleplan.value = pairing.battleplan;
        if (!form.elements.title.value.trim()) form.elements.title.value = pairing.battleplan || `Battle against ${campaignOpponents.get(`member:${pairing.opponent}`).label}`;
        refreshParticipants(form);
      }
    }
    if (event.target.name === 'opponentArmyId' && form.elements.pairingId) form.elements.pairingId.value = '';
    if (['armyId', 'opponentArmyId'].includes(event.target.name)) refreshParticipants(form);
  });
  Aftermath.mount(form, aftermath, {
    resource: c.resource,
    buildingRewards: availableBuildings.glory || availableBuildings.resource ? buildingBenefits : undefined,
    onDraftChange: session || existing || review || seed ? undefined : exists => {
      const label = document.querySelector('[data-action="new-battle"]')?.lastChild;
      if (label?.nodeType === Node.TEXT_NODE) label.textContent = exists ? 'Resume aftermath' : 'Record battle';
    },
    restore(saved) {
      for (const award of saved.awards) {
        const key = awardKey(award.armyId, award.unitId);
        const unit = army(award.armyId)?.units.some(item => item.id === award.unitId);
        if (unit || drafts.has(key)) drafts.set(key, { ...drafts.get(key), ...award });
      }
      for (const [id, value] of saved.quests) if (army(id)) questDrafts.set(id, value);
      if (saved.fields.questPoints !== undefined) questDrafts.set(form.elements.armyId.value, saved.fields.questPoints);
      if (session && saved.trackedResult !== trackedResult) {
        form.elements.victoryPoints.value = yourScore;
        form.elements.opponentVictoryPoints.value = theirScore;
        form.elements.result.value = b.result || inferred;
        form.elements['aftermath-check-result'].checked = false;
        form.elements['aftermath-check-rewards'].checked = false;
        if (form.elements.scoreAcknowledged) form.elements.scoreAcknowledged.checked = false;
      } else overrideResult = saved.overrideResult === true;
      questArmyId = undefined;
      form.querySelector('#battle-awards').replaceChildren();
      refreshParticipants(form);
      if (treatment && form.elements.infirmaryUnit && typeof saved.fields.infirmaryUnit === 'string') {
        form.elements.infirmaryUnit.value = saved.fields.infirmaryUnit;
      }
      refreshBuildingNotes();
    },
    snapshot() {
      const awards = new Map(drafts);
      for (const award of readRows(form)) awards.set(awardKey(award.armyId, award.unitId), award);
      return { overrideResult, trackedResult, quests: [...questDrafts],
        awards: [...awards.values()].map(({ armyId, unitId, unitName, delta, scars }) => ({ armyId, unitId, unitName, delta, scars })) };
    },
    reset() { battleForm(existing, seed, campaignMembers, review, campaign); },
  });
}

function recordBattleSession(session, values, shared) {
  const battle = { id: session.draft.recordId, ...values };
  const finish = () => {
    finishBattleSession(session);
    viewedArmyId = values.armyId;
    resetBattleFilters();
    return ['Battle saved.', 'battles', true];
  };
  if (shared) {
    return ManagedLedger.recordStageBattle(session.route.campaignId, battle).then(finish).catch(error => {
      if (error.code !== '23505') throw error;
      void loadConnectedCampaign(true);
      throw new Error('This pairing already has a result. Return to Battle View to review the submitted aftermath.');
    });
  }
  const warband = army(values.armyId);
  const previous = session.draft.carriedDraft ? {
    battleView: warband.battleView, battleViewQuestPoints: warband.battleViewQuestPoints, battleRounds: warband.battleRounds,
  } : null;
  if (previous) Object.assign(warband, { battleView: [], battleViewQuestPoints: 0, battleRounds: Ledger.normalizeBattleRounds() });
  const battles = CampaignStore.data.battles;
  battles.push(battle);
  if (!CampaignStore.save()) {
    battles.pop();
    if (previous) Object.assign(warband, previous);
    throw new Error('The result could not be saved to this ledger. Your game draft is still available.');
  }
  return finish();
}

function battleStatsText(stats) {
  if (!stats) return '';
  return [
    stats.kills ? `${fmt(stats.kills)} ${stats.kills === 1 ? 'kill' : 'kills'}` : '',
    stats.questPoints ? `${fmt(stats.questPoints)} Quest ${stats.questPoints === 1 ? 'Point' : 'Points'}` : '',
    stats.dead ? 'Dead' : '',
  ].filter(Boolean).join(' · ');
}

function viewBattle(b) {
  const first = army(b.armyId)?.name || 'Unknown warband';
  const second = army(b.opponentArmyId)?.name || b.opponent || 'External opponent';
  const resource = CampaignStore.data.campaign.resource;
  const quest = army(b.armyId)?.quests.find(quest => quest.id === b.questId);
  const changes = (label, delta, opponentDelta) => `<p class="meta">${escape(label)} · ${escape(first)} ${signed(delta)}${b.opponentArmyId ? ` · ${escape(second)} ${signed(opponentDelta)}` : ''}</p>`;
  const awards = b.awards.map(a => {
    const owner = army(a.armyId);
    const name = owner?.units.find(u => u.id === a.unitId)?.name || a.unitName || 'Removed unit';
    const stats = battleStatsText(a);
    return `<div class="list-item split"><p>${escape(name)} <span class="meta">${escape(owner?.name || '')}</span></p><div class="facts meta">
      ${a.delta ? `<span>${signed(a.delta)} Renown</span>` : ''}${a.scars ? `<span>${signed(a.scars)} Battle Scars</span>` : ''}${a.healed ? `<span>Infirmary healed ${fmt(a.healed)} Battle Scars</span>` : ''}
      ${stats ? `<span>${stats}</span>` : ''}</div></div>`;
  }).join('');
  viewDialog(b.title, `<div class="split"><p class="meta">${makeDate(b.date)}${b.battleplan ? ` · ${escape(b.battleplan)}` : ''}</p>${badge(b.result)}</div>
    ${b.victoryPoints != null && b.opponentVictoryPoints != null ? span('Victory points', `${b.victoryPoints} – ${b.opponentVictoryPoints}`) : ''}
    <p><strong>${escape(first)}</strong> vs ${escape(second)}</p>${changes(Ledger.gloryPoints, b.delta, b.oppDelta)}
    ${resource ? changes(resource, b.resourceDelta, b.oppResourceDelta) : ''}
    ${b.buildingGlory ? span('Fortress bonus', `+${fmt(b.buildingGlory)} Glory Points`) : ''}${b.buildingResource && resource ? span('Trade Route bonus', `+${fmt(b.buildingResource)} ${resource}`) : ''}
    ${b.questPoints ? span('Quest Points acquired', `${fmt(b.questPoints)} · ${quest?.title ?? 'Removed quest'}`) : ''}${b.notes ? `<p class="copy">${escape(b.notes)}</p>` : ''}
    ${recordedBattleRounds(b.rounds, first, second)}
    ${awards ? `<div><h3>Unit aftermath</h3>${awards}</div>` : ''}`, button('Edit battle', 'edit-battle', { id: b.id, type: 'primary' }));
}

function updateFilters(event) {
  const input = event.target;
  if (!input.closest('#battle-filters')) return;
  filters[input.name] = input.value;
  document.querySelector('#battle-results').innerHTML = battleResults();
}
