'use strict';

function saveExpenditure(warband, transaction, apply = () => {}, undo = () => {}) {
  if (warband !== viewedArmy() || warband.archived) throw new Error('Choose an active warband before spending.');
  if (Ledger.balance(CampaignStore.data, warband, transaction.kind) < -transaction.delta) throw new Error('This warband has insufficient funds.');
  apply();
  warband.ledger.push({ id: Ledger.id(), date: Ledger.date(), ...transaction });
  if (CampaignStore.save()) return;
  warband.ledger.pop();
  undo();
  throw new Error('The purchase could not be saved to this ledger.');
}

function campaignTreasury() {
  const warband = viewedArmy();
  const title = heading('Treasury', warband?.name);
  const campaign = connectedCampaign();
  const buildings = campaign && CampaignAddons.buildingsEnabled(campaign.settings) ? constructionSection(campaign, warband) : '';
  if (!warband) return title + `<div class="stack">${empty('Choose a warband', 'A warband holds the balance for purchases.', pageLink('Warbands', 'warbands'))}${buildings}</div>`;
  const balance = Ledger.balance(CampaignStore.data, warband);
  const actions = (warband.archived ? '' : button('Spend Glory Points', 'spend-glory', { type: 'primary', glyph: 'coin' })) +
    (CampaignEconomy.pack(CampaignStore.data.campaign) ? pageLink('Battlepack Actions', 'battlepack-actions') : '');
  return title + `<div class="stack">${section('Balance', `<p><strong class="gold">${fmt(balance)}</strong> Glory Points available</p>`, actions, 'coin')}
    ${buildings}${warbandLedger(warband, Ledger.gloryPoints, 'glory')}</div>`;
}

function spendGloryForm() {
  const warband = viewedArmy();
  if (!warband || warband.archived) return;
  const balance = Ledger.balance(CampaignStore.data, warband);
  if (balance < 1) { tell('This warband has no Glory Points to spend.'); return; }
  formDialog('Spend Glory Points', field('Amount', 'amount', '', { type: 'number', min: 1, max: balance, required: true }) +
    field('Purchase or reason', 'reason', '', { required: true, full: true, maxLength: 160 }), values => {
    saveExpenditure(warband, { kind: 'glory', delta: -whole(values.amount, 'Glory Points', 1), reason: required(values.reason, 'Purchase or reason') });
    return ['Glory Points spent.', 'treasury', true];
  }, { label: 'Confirm expenditure', description: `${fmt(balance)} Glory Points available.` });
}

function campaignBattlepackActions() {
  const warband = viewedArmy();
  const pack = CampaignEconomy.pack(CampaignStore.data.campaign);
  const title = heading('Battlepack Actions', pack, pageLink('Treasury', 'treasury', 'coin'));
  if (!pack || !warband || warband.archived) return title + empty('Battlepack actions unavailable',
    'Choose a playable warband in a campaign with supported battlepack actions.');
  const emberstone = pack === 'Ravaged Coast';
  const balance = Ledger.balance(CampaignStore.data, warband, emberstone ? 'resource' : 'glory');
  const currency = emberstone ? CampaignEconomy.emberstone : Ledger.gloryPoints;
  const options = [['recruit', 'Recruit a unit'], ['reinforce', 'Reinforce a unit'],
    ...(pack === 'Blighted Wilds' ? [['landmark', 'Add a Landmark of Ghyran']] : []),
    ...(emberstone ? [['ember-path', 'Advance on a Path'], ['ember-terrain', 'Acquire faction terrain'],
      ...Object.entries(CampaignEconomy.emberstoneActions).map(([id, [label, cost]]) => [id, label, `${cost} shards`])] : [])];
  const battles = warbandBattles(warband);
  return title + section(warband.name, `<p class="meta">${fmt(balance)} ${escape(currency)} available. ${battles.length ?
    'Choose a recorded battle to use its aftermath actions.' : 'Record a battle to unlock its aftermath actions.'}</p>` +
    `<div class="cards">${options.map(([id, label, price]) => `<article class="card stack"><h3>${escape(label)}</h3>${price ? `<p class="meta">${escape(price)}</p>` : ''}
      ${button('Choose action', 'purchase-battlepack-action', { id, disabled: !battles.length, title: label })}</article>`).join('')}</div>`);
}

function eligibleReinforcement(warband, unit) {
  const record = unitCatalogueEntry(warband, unit);
  return (unit.size ?? record?.size) > 1 && !unit.reinforced && !/cannot be reinforced/i.test(record?.kind ?? '') &&
    Ledger.rosterStatus(unit, warband.id, CampaignStore.data.battles) !== 'Retired';
}

function battlepackPurchase(action) {
  const warband = viewedArmy();
  const pack = CampaignEconomy.pack(CampaignStore.data.campaign);
  if (!pack || !warband || warband.archived) return;
  const emberstone = pack === 'Ravaged Coast';
  const kind = emberstone ? 'resource' : 'glory';
  const currency = emberstone ? CampaignEconomy.emberstone : Ledger.gloryPoints;
  const eligibleBattles = () => warbandBattles(warband).filter(battle => CampaignEconomy.canUseAction(warband, battle.id, action, pack));
  const battles = eligibleBattles();
  if (!battles.length) { tell('You have no recorded battles with this aftermath action available.'); return; }
  const offers = [];
  const recruit = (entry, cost) => ({ cost, label: entry.name, apply() {
    const unit = { id: Ledger.id(), name: entry.name, warscroll: entry.name, type: Ledger.unitType(entry.category), points: entry.points,
      size: entry.size || null, reviewedBasePoints: Number.isSafeInteger(entry.points) && entry.faction ?
        { key: BattleCatalogue.pointsKey(entry), points: entry.points } : undefined };
    const normalized = Ledger.normalize({ ...Ledger.blank(), armies: [{ id: warband.id, units: [unit] }] });
    warband.units.push(normalized.armies[0].units[0]);
  }, undo() { warband.units.pop(); } });
  const catalogue = BattleCatalogue.list(warband.faction);
  if (action === 'recruit') offers.push(...catalogue.filter(entry => !['Manifestation', 'Terrain'].includes(entry.category))
    .map(entry => recruit(entry, CampaignEconomy.rosterCost(pack, entry.points))));
  if (action === 'reinforce') offers.push(...warband.units.filter(unit => eligibleReinforcement(warband, unit)).map(unit => ({
    cost: CampaignEconomy.rosterCost(pack, unit.points), label: unit.name,
    apply() { if (!eligibleReinforcement(warband, unit)) throw new Error('This unit cannot be reinforced.'); unit.reinforced = true; },
    undo() { unit.reinforced = false; },
  })));
  const hasTerrain = name => warband.units.some(unit => unit.type === 'Terrain' && (!name || unit.warscroll === name) &&
    Ledger.rosterStatus(unit, warband.id, CampaignStore.data.battles) !== 'Retired');
  if (action === 'ember-terrain' && emberstone && !hasTerrain()) offers.push(...catalogue.filter(entry => entry.category === 'Terrain').map(entry => recruit(entry, 3)));
  const landmark = action === 'landmark' && pack === 'Blighted Wilds' && !hasTerrain('Landmark of Ghyran');
  const ranks = ['Aspiring', 'Elite', 'Mighty', 'Legendary'];
  if (action === 'ember-path' && emberstone) offers.push(...warband.units.filter(unit => !['Terrain', 'Manifestation'].includes(unit.type) &&
    Ledger.rosterStatus(unit, warband.id, CampaignStore.data.battles) !== 'Retired' &&
    !unitProfile(warband, unit)?.keywords?.some(keyword => /^unique$/i.test(keyword)) && unit.rank !== 'Legendary').map(unit => {
    const oldRank = unit.rank;
    const oldPath = unit.path;
    const next = ranks.indexOf(oldRank) + 1;
    return { cost: [1, 2, 4, 6][next], label: `${unit.name} · ${ranks[next]}`, apply(values) {
      unit.path = oldPath || required(values.path, 'Path');
      unit.rank = ranks[next];
    }, undo() { unit.rank = oldRank; unit.path = oldPath; } };
  }));
  const logged = emberstone && Object.hasOwn(CampaignEconomy.emberstoneActions, action) ? CampaignEconomy.emberstoneActions[action] : null;
  if (!offers.length && !landmark && !logged) { tell('There are no eligible units for this action.'); return; }
  const label = { recruit: 'Recruit a unit', reinforce: 'Reinforce a unit', landmark: 'Add a Landmark of Ghyran',
    'ember-terrain': 'Acquire faction terrain', 'ember-path': 'Advance on a Path' }[action] || logged[0];
  formDialog(label, select('Recorded battle', 'battleId', battles.map(battle => [battle.id, `${battle.title} · ${makeDate(battle.date)}`]), battles[0].id) +
    (offers.length ? select('Unit', 'offer', offers.map(({ label: name, cost }, index) => [String(index), `${name} · ${fmt(cost)} ${currency}`]), '0') : '') +
    (action === 'ember-path' ? field('Path for units starting a new Path', 'path', '') : '') +
    (landmark ? field('Landmark points value', 'points', '', { type: 'number', min: 1, required: true }) : '') +
    (logged ? field('Purchase details', 'details', '', { required: true, full: true, maxLength: 160 }) : ''), values => {
    if (CampaignEconomy.pack(CampaignStore.data.campaign) !== pack) throw new Error('The active battlepack has changed.');
    if (!eligibleBattles().some(battle => battle.id === values.battleId)) throw new Error('This aftermath action has already been used for that battle.');
    const entry = landmark ? recruit({ name: 'Landmark of Ghyran', category: 'Terrain', size: 1,
      points: whole(values.points, 'Landmark points', 1) }, whole(values.points, 'Landmark points', 1)) : offers[Number(values.offer)];
    const detail = logged ? required(values.details, 'Purchase details') : entry?.label;
    const cost = logged ? logged[1] : entry?.cost;
    if (!Number.isSafeInteger(cost) || cost < 0) throw new Error('Choose an eligible purchase.');
    saveExpenditure(warband, { kind, delta: -cost, reason: `${label} · ${detail}`, action, battleId: values.battleId, source: 'battlepack' },
      () => entry?.apply(values), () => entry?.undo());
    return ['Battlepack purchase saved.', 'battlepack-actions', true];
  }, { label: 'Confirm purchase', description: logged ? `${logged[1]} ${currency}. This records the purchase. Enter the selected rules in your roster or Arcane Tome.` :
    action === 'ember-path' ? 'After advancing, enter your chosen Path ability in the unit profile.' : '' });
}

function constructionSection(campaign, warband) {
  const owned = CampaignEconomy.ownedBuildings(campaign, Account.user?.id);
  const stage = campaign.stages?.active;
  const builtThisStage = campaign.buildings?.some(building => building.stageId === stage?.id && building.builtBy === Account.user?.id);
  const canBuild = stage && warband && !warband.archived && !builtThisStage && Array.isArray(campaign.buildings);
  const cards = Object.entries(CampaignEconomy.buildings).map(([kind, option]) => `<article class="card stack"><h3>${escape(option.name)}</h3>
    <p class="meta">${escape(option.description)} ${option.capital ? 'Capital province required.' : ''}${option.resource ? 'A campaign resource is required.' : ''}</p>
    <p class="meta">${option.cost} Glory Points</p>${button('Build', 'construct-building', { id: kind, disabled: !canBuild, title: `Build ${option.name}` })}</article>`).join('');
  const message = !campaign.buildings ? 'Construction is unavailable until the database update is installed.' :
    !stage ? 'Construction opens when a stage starts.' : builtThisStage ? `You already built during ${stage.name}.` : `You can build once during ${stage.name}.`;
  return section('Province buildings', `<div class="stack"><p class="meta">${escape(message)}</p><div class="cards">${cards}</div>
    ${owned.length ? `<div><h3>Your buildings</h3><ul>${owned.map(building => `<li>${escape(CampaignEconomy.buildings[building.kind]?.name)} · ${escape(CampaignGames.provinceName(campaign, building.provinceId))}</li>`).join('')}</ul></div>` : ''}</div>`);
}

function constructBuilding(kind) {
  const campaign = connectedCampaign();
  const stage = campaign?.stages?.active;
  const warband = viewedArmy();
  const option = CampaignEconomy.buildings[kind];
  if (!stage || !warband || warband.archived || !Object.hasOwn(CampaignEconomy.buildings, kind) ||
    !CampaignAddons.buildingsEnabled(campaign.settings) || !campaign.buildings) return;
  if (option.resource && !campaign.settings.resource) { tell('A Trade Route requires a campaign resource.'); return; }
  const provinces = campaign.provinces.filter(province => province.ownerId === Account.user?.id && (!option.capital || province.kingdom) &&
    !campaign.buildings.some(building => building.provinceId === province.id && building.kind === kind));
  if (!provinces.length) { tell(option.capital ? 'You need to control an eligible capital province.' : 'You have no eligible provinces.'); return; }
  formDialog(`Build ${option.name}`, select('Province', 'provinceId', provinces.map(province => [String(province.id), province.name]), String(provinces[0].id)), async values => {
    await ManagedLedger.build(campaign.id, stage.id, Number(values.provinceId), kind, warband.id);
    await loadConnectedCampaign(true);
    return [`${option.name} built.`, 'treasury', true];
  }, { label: `Spend ${option.cost} Glory Points`, description: option.description });
}
