import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Script, createContext, runInContext } from 'node:vm';

const site = new URL('../dist/', import.meta.url);
const html = await readFile(new URL('index.html', site), 'utf8');
const entries = [...html.matchAll(/<script src="([^"]+)" defer><\/script>/g)].map(match => match[1]);
const entryPaths = entries.map(path => path.split(/[?#]/, 1)[0]);
const asset = (path, base = site) => {
  const url = new URL(path, base);
  assert.ok(url.href.startsWith(site.href), `Asset must be inside dist: ${path}`);
  url.search = '';
  url.hash = '';
  return url;
};
assert.equal(entryPaths.at(-1), 'app.js', 'App must start after its dependencies');
assert.equal(entries.length, new Set(entries).size, 'Each script should load only once');
assert.ok(entryPaths.includes('config.js'), 'Public Supabase configuration must load before the app');
assert.ok(entryPaths.includes('storage/account.js'), 'Account support must load before the app');
assert.ok(entryPaths.includes('storage/campaign-cloud.js'), 'Cloud campaign sync must load before the app');
const cloudSource = await readFile(new URL('storage/campaign-cloud.js', site), 'utf8');
assert.match(cloudSource, /function resolve\(choice\)/, 'Cloud conflicts must have a resolution handler');
assert.match(cloudSource, /Use cloud version[\s\S]*Use local version/,
  'Cloud conflicts must require an explicit local-or-cloud choice');
assert.ok(entryPaths.includes('data/wahapedia-catalogue-data.js'), 'Deployment catalogue must load before the app');
const scripts = await Promise.all(entries.map(async path => new Script(await readFile(asset(path), 'utf8'), { filename: path })));
for (const [, stylesheet] of html.matchAll(/<link rel="stylesheet" href="([^"]+)"/g)) {
  const url = asset(stylesheet);
  const css = await readFile(url, 'utf8');
  for (const [, path] of css.matchAll(/url\(['"]([^'"]+)['"]\)/g)) await readFile(asset(path, url));
}

const key = 'ptg_campaign_ledger_v2';
const fixture = {
  version: 3, activeWarbandId: 'forge',
  campaign: {
    name: 'Verification Campaign', pack: 'Ascension', location: 'The Ashen Marches', resource: '', pointsLimit: 1000,
    notes: 'Two rival warbands follow the old beacon road into the Ashen Marches. Whoever lights the final beacon will command the crossing.',
  },
  armies: [
    {
      id: 'forge', name: 'Forge of the Sunset', faction: 'Khazalite Holds', warlord: 'Dagna Emberhand', color: '#ca935d',
      notes: 'Dagna and her company seek the last surviving beacon of their ancestral hold.',
      units: [
        { id: 'dagna', name: 'Dagna Emberhand', type: 'Hero', points: 280, renown: 4, path: 'Path of the Warrior' },
        { id: 'oath', name: 'The Oathkeepers', type: 'Infantry', points: 300, renown: 2 },
        { id: 'flint', name: 'Flintguard', type: 'Infantry', points: 240, renown: 1, battleScars: 5, scars: 'Still bearing wounds from the fight at the crossing.' },
      ],
      quests: [
        { id: 'beacons', title: 'Relight the Watchfires', goal: 'Secure three abandoned beacons along the old road.', reward: 'Control of the beacon road', target: 3, progress: 2 },
        { id: 'standard', title: 'Recover the Fallen Standard', goal: 'Find the company standard in the ruins of Cinderfall.', reward: 'The lost company banner' },
      ],
      ledger: [{ id: 'supply', date: '2026-10-04', reason: 'Supplies for the beacon road', delta: -2 }],
    },
    {
      id: 'veil', name: 'The Hollow Host', faction: 'Nighthaunt', warlord: 'The Veiled Marshal', color: '#8eaa98',
      units: [
        { id: 'marshal', name: 'The Veiled Marshal', type: 'Hero', points: 280, renown: 3 },
        { id: 'bound', name: 'The Oathbound Dead', type: 'Infantry', points: 460, renown: 2 },
      ],
    },
  ],
  battles: [
    { id: 'crossing', title: 'The Cinderfall Crossing', date: '2026-11-14', battleplan: 'Hold the Crossing', armyId: 'forge', opponentArmyId: 'veil', result: 'Victory', delta: 4, oppDelta: 2,
      notes: 'The Oathkeepers held the bridge long enough for Dagna to light the second beacon.',
      awards: [{ id: 'award-crossing', armyId: 'forge', unitId: 'oath', unitName: 'The Oathkeepers', delta: 2 }] },
    { id: 'gate', title: 'Siege of the Ember Gate', date: '2026-10-31', battleplan: 'The Broken Gate', armyId: 'forge', opponent: 'The Iron Maw', result: 'Draw', delta: 2 },
    { id: 'valley', title: 'Into the Ashen Vale', date: '2026-10-17', armyId: 'forge', opponentArmyId: 'veil', result: 'Defeat', delta: 2, oppDelta: 3 },
  ],
  entries: [{ id: 'entry', title: 'A Light on the Old Road', date: '2026-11-14', armyId: 'forge', body: 'The second beacon burned through the night. Even from the valley floor, Dagna could see the old road take shape in its light.' }],
};

function boot({ page = 'overview', saved = new Map(), session = new Map(), fresh = false, beforeCatalogue } = {}) {
  if (!fresh && saved.size === 0) saved.set(key, JSON.stringify(fixture));
  const elements = new Map();
  const events = new Map();
  const element = () => ({
    classList: { toggle() {} }, dataset: {}, eventHandlers: new Map(), attributes: new Map(), focus() {}, children: [],
    replaceChildren(...children) {
      for (const child of this.children) {
        child.parentNode = null;
        child.isConnected = false;
      }
      this.children = [];
      this.append(...children);
    },
    append(...children) {
      this.children.push(...children);
      for (const child of children) {
        child.parentNode = this;
        child.isConnected = true;
      }
    },
    setAttribute(name, value) { this.attributes.set(name, value); },
    getAttribute(name) { return this.attributes.get(name) ?? null; },
    hasAttribute(name) { return this.attributes.has(name); },
    removeAttribute(name) { this.attributes.delete(name); },
    addEventListener(name, callback) { this.eventHandlers.set(name, callback); },
    showModal() { this.open = true; }, close() { this.open = false; }, querySelector() { return { focus() {}, querySelector() { return null; } }; },
  });
  const context = createContext({
    fixture,
    document: {
      createElement: element,
      querySelector(id) {
        if (!elements.has(id)) elements.set(id, element());
        return elements.get(id);
      },
      addEventListener: (name, callback) => events.set(name, callback),
    },
    localStorage: { getItem: key => saved.get(key) ?? null, setItem: (key, value) => saved.set(key, value), removeItem: key => saved.delete(key) },
    sessionStorage: { getItem: key => session.get(key) ?? null, setItem: (key, value) => session.set(key, value) },
    window: { addEventListener: (name, callback) => events.set(name, callback), scrollTo() {} },
    FormData: class { constructor(form) { return Object.entries(form.values); } },
    location: { hash: `#${page}` },
    setTimeout() {}, clearTimeout() {}, queueMicrotask, structuredClone,
  });
  for (const [index, script] of scripts.entries()) {
    if (beforeCatalogue && entryPaths[index] === 'domain/battle-catalogue.js') runInContext(beforeCatalogue, context);
    script.runInContext(context);
  }
  return { elements, events, context, run: code => runInContext(code, context) };
}

const app = boot();
const retired = boot({ beforeCatalogue: `
  const original = { faction: 'Khazalite Holds', name: 'Old guard', kind: '', category: 'Infantry', size: 5, points: 90, profile: { health: '2' } };
  BattleCatalogueData.entries.push(original);
  WahapediaCatalogueData.entries.push({ ...original, name: 'Old guard (deprecated)', deprecated: true, points: 120 });
` });
retired.run(`
  const legacyArmy = activeArmy();
  const legacyUnit = legacyArmy.units[0];
  legacyUnit.warscroll = 'Old guard';
  const legacyProfile = BattleCatalogue.find(legacyArmy.faction, 'Old guard (deprecated)');
  legacyUnit.points = legacyProfile.points + 10;
`);
assert.equal(retired.run('unitCatalogueEntry(legacyArmy, legacyUnit) === legacyProfile'), true);
assert.equal(retired.run('BattleCatalogue.list(legacyArmy.faction).some(e => e.name.startsWith("Old guard"))'), false);
assert.equal(retired.run('legacyProfile.points'), 120);
assert.match(retired.run('libraryResults({ group: legacyArmy.faction, query: "Old guard" })'), /Old guard \(deprecated\)/);
assert.equal(retired.run('basePointsReference(legacyArmy, legacyUnit)'), undefined);
assert.match(retired.run('unitCard(legacyArmy, legacyUnit)'), /Dagna Emberhand \(deprecated\)/);
assert.match(retired.run('unitDatacard(legacyArmy, legacyUnit, [])'), /Dagna Emberhand \(deprecated\)/);
assert.equal(retired.run('legacyUnit.name'), 'Dagna Emberhand');
const buildingsSettingsApp = boot();
let buildingsInstall = 'missing';
let savedBuildings;
let settingsWrites = 0;
buildingsSettingsApp.context.testAccount = { user: { id: 'master' }, client: { async rpc(name, args) {
  if (name === 'managed_campaign_buildings') {
    if (buildingsInstall === 'missing') return { error: { code: 'PGRST202' } };
    if (args.p_campaign === null) return { error: { code: '42501' } };
    return { data: [] };
  }
  if (name === 'managed_campaign_update_settings') {
    settingsWrites++;
    savedBuildings = buildingsInstall === 'old-settings' ? undefined : args.p_settings.addons.buildings;
    return { data: null };
  }
  if (name === 'managed_campaign_get') return { data: { settings: { addons: { buildings: savedBuildings } } } };
  if (name === 'managed_campaign_create') return { data: 'created-campaign' };
  assert.fail(`Unexpected Province buildings RPC ${name}`);
} } };
buildingsSettingsApp.run(`
  Object.defineProperties(Account, { user: { get: () => testAccount.user }, client: { get: () => testAccount.client } });
  const buildingSettings = { ...Ledger.blank().campaign, addons: { map: true, buildings: true } };
`);
await assert.rejects(buildingsSettingsApp.run(`ManagedCampaigns.updateSettings('campaign', buildingSettings)`), /campaign_buildings\.sql/);
await assert.rejects(buildingsSettingsApp.run(`ManagedCampaigns.create({ settings: buildingSettings, startingPlayers: 1 })`), /campaign_buildings\.sql/);
assert.equal(settingsWrites, 0);
buildingsInstall = 'old-settings';
await assert.rejects(buildingsSettingsApp.run(`ManagedCampaigns.updateSettings('campaign', buildingSettings)`), /campaign_buildings\.sql/);
buildingsInstall = 'complete';
await buildingsSettingsApp.run(`ManagedCampaigns.updateSettings('campaign', buildingSettings)`);
assert.equal(savedBuildings, true);
assert.equal(await buildingsSettingsApp.run(`ManagedCampaigns.create({ settings: buildingSettings, startingPlayers: 1 })`), 'created-campaign');
assert.equal(app.run(`CampaignEconomy.rosterCost('Ravaged Coast', 0)`), 2);
assert.equal(app.run(`CampaignEconomy.rosterCost('Ravaged Coast', 601)`), 15);
assert.equal(app.run(`CampaignEconomy.rosterCost('Ascension', 140)`), 140);
assert.equal(app.run(`CampaignEconomy.canUseAction({ ledger: [{ battleId: 'one', action: 'recruit' }] },
  'one', 'reinforce', 'Blighted Wilds')`), false);
assert.equal(app.run(`CampaignEconomy.canUseAction({ ledger: [{ battleId: 'one', action: 'recruit' }] },
  'one', 'reinforce', 'Ascension')`), true);
assert.equal(app.run(`Ledger.unitBattleScars({ id: 'hero', battleScars: 2 }, 'army', [{ awards: [
  { armyId: 'army', unitId: 'hero', scars: 2, healed: 3 }] }])`), 1);
assert.deepEqual(JSON.parse(app.run(`JSON.stringify(CampaignEconomy.aftermathBenefits({
  settings: { addons: { map: true, buildings: true } }, provinces: [{ id: 1, ownerId: 'you' }, { id: 2, ownerId: 'rival' }],
  buildings: [{ kind: 'fortress', provinceId: 1, date: '2026-12-01' }, { kind: 'fortress', provinceId: 1, date: '2026-12-02' },
    { kind: 'infirmary', provinceId: 1, date: '2026-12-08' }, { kind: 'trade-route', provinceId: 2, date: '2026-12-01' }]
}, 'you', '2026-12-07', true))`)), { glory: 10, resource: 0, infirmary: false });
const aftermathStorage = new Map();
const draftApp = boot({ saved: aftermathStorage });
assert.equal(draftApp.run("Aftermath.glory('Ascension', 1250, 'major', true)"), 55);
assert.equal(draftApp.run("Aftermath.glory('Ascension', 1251, 'minor', false)"), 80);
assert.equal(draftApp.run("Aftermath.glory('Ascension', 999, 'major', true)"), null);
assert.equal(draftApp.run("Aftermath.glory('Blighted Wilds', 2000, 'minor', true)"), 250);
assert.equal(draftApp.run("Aftermath.glory('Blighted Wilds', 2001, 'none', false)"), 200);
assert.equal(draftApp.run("Aftermath.emberstone('Victory', NaN, true, 2, 4)"), 9);
assert.equal(draftApp.run("Aftermath.emberstone('Draw', 1, false, NaN, 0)"), 1);
assert.equal(draftApp.run("Aftermath.emberstone('Defeat', 0, false, NaN, 0)"), null);
assert.equal(draftApp.run("Aftermath.emberstone('Draw', 2, true, NaN, 0)"), null);
assert.equal(draftApp.run(`
  const newAftermath = { primary: 'forge' };
  const draftData = { fields: { title: 'Unfinished battle', 'aftermath-check-result': true }, awards: [{ armyId: 'forge', unitId: 'dagna', delta: '3' }], quests: [['forge', '1']] };
  const firstDraft = Aftermath.draft(newAftermath);
  firstDraft.save(draftData);
`), 'saved');
assert.equal(draftApp.run('CampaignStore.data.battles.length'), fixture.battles.length, 'Progress must not apply rewards before submission');
assert.match(draftApp.run('battles()'), /Resume aftermath/);
const resumedAftermath = boot({ saved: aftermathStorage });
assert.equal(resumedAftermath.run("Aftermath.draft({ primary: 'forge' }).value.fields['aftermath-check-result']"), true);
assert.equal(resumedAftermath.run("Aftermath.draft({ primary: 'forge' }).value.awards[0].delta"), '3');
assert.equal(resumedAftermath.run("Aftermath.hasDraft({ primary: 'veil' })"), false, 'Another warband must not load this draft');
assert.equal(resumedAftermath.run("Aftermath.hasDraft({ review: { reviewKey: 'member/report' } })"), false, 'Incoming reports have their own drafts');
assert.equal(resumedAftermath.run("Aftermath.draft({ primary: 'forge' }).clear()"), 'saved');
assert.equal(draftApp.run('firstDraft.save(draftData)'), 'conflict', 'A stale tab must not recreate a completed or discarded draft');
const factionAssets = [...app.run('BattleCatalogue.factions.map(factionLogo)')];
assert.ok(factionAssets.every(Boolean), 'Every catalogue faction has a logo');
assert.equal(new Set(factionAssets).size, factionAssets.length, 'Catalogue factions have distinct logo files');
for (const path of factionAssets) {
  const png = await readFile(asset(path));
  assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', `Logo must be a PNG: ${path}`);
}
assert.match(app.run('overview()'), /warband-banner[^>]*><img src="assets\/faction-logos\/khazalite-holds\.png"/);
assert.match(app.run('overview()'), /Battle View<\/a>[\s\S]*data-action="new-battle"[^>]*>[\s\S]*?Record battle/);
assert.match(app.run('warbands()'), /warband-banner[^>]*><img src="assets\/faction-logos\/khazalite-holds\.png"/);
assert.match(app.run("warbandBanner({ faction: 'Custom faction' })"), /data-icon="shield"/);
const atlas = app.run(`renderCampaignMap({
  mapStyle: { theme: 'old-world', width: 290, height: 110 },
  provinces: [
    { id: 'owned', name: 'Owned', ownerId: 'player', center: [50, 50], points: [[10, 10], [90, 10], [50, 90]], neighbors: [] },
    { id: 'free', name: 'Free', center: [150, 50], points: [[110, 10], [190, 10], [150, 90]], neighbors: [] },
  ],
  members: [{ id: 'player', name: 'Player', armies: [
    { faction: 'Nighthaunt', active: false }, { faction: ' LUMINETH REALM–LORDS ', color: '#123456', active: true },
  ] }],
  canEdit: true,
})`);
assert.match(atlas, /data-id="owned"[\s\S]*?class="campaign-map-faction"[^>]*--province-owner:#123456[^>]*>[\s\S]*?<image href="assets\/faction-logos\/lumineth-realm-lords\.png"/);
assert.match(atlas, /data-id="free"[\s\S]*?class="campaign-map-landmark"/);
assert.doesNotMatch(atlas, /nighthaunt\.png/);

const pointsStorage = new Map();
const pointsReview = boot({ saved: pointsStorage });
pointsReview.run(`
  const reviewArmy = activeArmy();
  const profile = BattleCatalogue.list(reviewArmy.faction).find(item => Number.isSafeInteger(item.points) && item.points > 0);
  const makeReviewUnit = (name, points) => ({ ...reviewArmy.units[0], id: Ledger.id(), name,
    warscroll: profile.name, points, reinforced: true, upgrades: [{ name: 'Upgrade', cost: 15 }] });
  const equalBase = makeReviewUnit('Equal base', profile.points);
  const updateBase = makeReviewUnit('Update base', profile.points + 10);
  const keepBase = makeReviewUnit('Keep base', profile.points + 20);
  reviewArmy.units = [equalBase, updateBase, keepBase];
  location.hash = '#warbands';
  render();
`);
await Promise.resolve();
assert.match(pointsReview.elements.get('#dialog').innerHTML, /Review points changes[\s\S]*Update base[\s\S]*Keep base/);
assert.doesNotMatch(pointsReview.elements.get('#dialog').innerHTML, /Equal base/);
const pendingPointsReview = boot({ page: 'warbands', saved: pointsStorage });
await Promise.resolve();
assert.equal(pendingPointsReview.run('activeArmy().checkedPointsVersion'), pointsReview.run('BattleCatalogue.pointsVersion'));
assert.match(pendingPointsReview.elements.get('#dialog').innerHTML, /Review points changes[\s\S]*Update base[\s\S]*Keep base/);
pointsReview.run(`dialogEditor()({ 'base-points-0': 'apply', 'base-points-1': 'keep' }); dialog.close();`);
assert.equal(pointsReview.run('updateBase.points === profile.points && Ledger.unitPoints(updateBase) === profile.points * 2 + 15'), true);
assert.equal(pointsReview.run('keepBase.points === profile.points + 20'), true);
assert.equal(pointsReview.run('basePointChanges(reviewArmy).length'), 0);
assert.equal(pointsReview.run('Ledger.normalize(CampaignStore.data).armies[0].checkedPointsVersion'), pointsReview.run('BattleCatalogue.pointsVersion'));
assert.equal(pointsReview.run('Ledger.normalize(CampaignStore.data).armies[0].units[2].reviewedBasePoints.points'), pointsReview.run('profile.points'));
pointsReview.run(`BattleCatalogue.find = () => ({ ...profile, points: profile.points + 30 }); keepBase.lockBasePoints = true;`);
assert.equal(pointsReview.run('basePointChanges(reviewArmy).map(({unit}) => unit.name).join()'), 'Equal base,Update base');
const matchingPointsStorage = new Map();
const matchingPoints = boot({ saved: matchingPointsStorage });
matchingPoints.run(`
  const armyToCheck = activeArmy();
  const matchingProfile = BattleCatalogue.list(armyToCheck.faction).find(item => Number.isSafeInteger(item.points) && item.points > 0);
  armyToCheck.units = [{ ...armyToCheck.units[0], warscroll: matchingProfile.name, points: matchingProfile.points }];
  location.hash = '#warbands';
  render();
`);
await Promise.resolve();
assert.equal(matchingPoints.run('activeArmy().checkedPointsVersion'), matchingPoints.run('BattleCatalogue.pointsVersion'));
assert.doesNotMatch(matchingPoints.elements.get('#dialog').innerHTML ?? '', /Review points changes/);
assert.equal(boot({ saved: matchingPointsStorage }).run('activeArmy().checkedPointsVersion'), matchingPoints.run('BattleCatalogue.pointsVersion'));
const menu = app.elements.get('#menu-toggle');
assert.equal(menu.getAttribute('aria-expanded'), 'false');
menu.eventHandlers.get('click')();
assert.equal(menu.getAttribute('aria-expanded'), 'true');
app.events.get('keydown')({ key: 'Escape', preventDefault() {} });
assert.equal(menu.getAttribute('aria-expanded'), 'false');
assert.equal(app.run('new Set(Ledger.unitTypes.map(unitIcon).filter(Boolean)).size'), app.run('Ledger.unitTypes.length'));
const battleWorkflow = boot({ page: 'battle-view' });
assert.match(battleWorkflow.run('battleView()'), /Campaign battles[\s\S]*href="#battle-view\/[^/]+\/forge\/standalone" target="_blank" rel="noopener"/);
battleWorkflow.run(`
  const warband = viewedArmy();
  const battleLog = CampaignStore.data.battles;
  warband.battleTraits.push({ id: 'trait', name: 'Faction test trait', timing: 'Combat', declare: 'Choose <target>', effect: 'Gain a bonus.' });
  warband.battleView = [{ id: 'dagna', dead: true, kills: 2, questPoints: 0 }];
  warband.units.find(unit => unit.id === 'flint').status = 'In Reserves';
  const standaloneHash = battleSessionHash(warband, 'standalone');
  location.hash = standaloneHash;
  if (!battleView().includes('Carry over your previous Battle View draft')) throw new Error('Legacy draft recovery missing');
  createBattleSession(standaloneHash, { name: 'Stone Company' }, { battleplan: 'Broken Gate' }, warband);
  getBattleSession();
  selectBattleViewTab('units');
`);
battleWorkflow.elements.get('#main').eventHandlers.get('input')({ target: {
  type: 'number', name: 'battleViewQuestPoints', value: '3', validity: { valid: true },
  hasAttribute: name => name === 'data-battle-quest-points', closest: () => null,
} });
assert.match(battleWorkflow.run('warbands()'), /Battle Traits[\s\S]*Faction test trait/);
assert.match(battleWorkflow.run('warbandDatacards(CampaignStore.data.campaign, warband, battleLog)'),
  /Battle Trait · Khazalite Holds[\s\S]*Faction test trait[\s\S]*Choose &lt;target&gt;/);
const liveView = battleWorkflow.run('battleView()');
assert.match(liveView, /name="card-theme-battle-view" value="warscrolls"[^>]* checked/);
assert.match(liveView, /class="dc-cards" data-card-theme="warscrolls"/);
assert.match(liveView, /The Oathkeepers[\s\S]*battle-view-unit is-dead[\s\S]*Dagna Emberhand/);
assert.match(liveView, /data-action="adjust-battle-unit" data-delta="1"[\s\S]*data-delta="-1"/);
assert.doesNotMatch(liveView, /Flintguard/);
assert.match(battleWorkflow.run('quests()'), /data-action="new-quest" disabled/);
assert.match(battleWorkflow.run('quests()'), /data-action="forfeit-quest"/);
assert.equal(battleWorkflow.run('warband.quests[1].status'), 'Forfeited');
const battleSeed = JSON.parse(battleWorkflow.run('JSON.stringify(battleViewSeed(warband, battleLog, getBattleSession()))'));
assert.equal(battleSeed.armyId, 'forge');
assert.equal(battleSeed.questPoints, 3);
assert.deepEqual(battleSeed.awards.map(({ unitId, delta, questPoints }) => [unitId, delta, questPoints]), [['dagna', undefined, 0], ['oath', undefined, 0]]);
battleWorkflow.run(`
  const active = Ledger.activeQuest(warband);
  battleLog[0].questId = active.id;
  battleLog[0].questPoints = 3;
  actions['forfeit-quest'](active.id);
  dialogEditor()();
`);
assert.match(battleWorkflow.run('quests()'), /Forfeited quests[\s\S]*Relight the Watchfires[\s\S]*5 \/ 3/);
assert.doesNotMatch(battleWorkflow.run('quests()'), /data-action="new-quest" disabled/);
assert.equal(battleWorkflow.run('Ledger.normalize(CampaignStore.data).armies[0].battleViewQuestPoints'), 0);
assert.equal(battleWorkflow.run('openBattleSession = undefined; getBattleSession().draft.battleViewQuestPoints'), 3);
battleWorkflow.run("selectBattleViewTab('units')");
battleWorkflow.run(`
  warband.units.push({ ...warband.units[0], id: 'manifestation', type: 'Other', name: 'Molten Infernoth', warscroll: 'Molten Infernoth' });
  warband.lores.push(
    { kind: 'spell', name: 'Test lore', entries: [{ name: 'Test spell' }] },
    { kind: 'prayer', name: 'Test lore', entries: [{ name: 'Test prayer' }] },
    { kind: 'manifestation', name: 'Test lore', entries: [{ name: 'Test summon action' }] },
  );
`);
assert.doesNotMatch(battleWorkflow.run('battleView()'), /Molten Infernoth|Faction test trait|Test spell/);
battleWorkflow.run("selectBattleViewTab('traits')");
assert.match(battleWorkflow.run('battleView()'), /Faction test trait/);
assert.doesNotMatch(battleWorkflow.run('battleView()'), /Molten Infernoth|Dagna Emberhand/);
battleWorkflow.run("selectBattleViewTab('arcana')");
assert.match(battleWorkflow.run('battleView()'), /Test spell[\s\S]*Test prayer[\s\S]*Test summon action[\s\S]*Molten Infernoth/);
assert.doesNotMatch(battleWorkflow.run('battleView()'), /Dagna Emberhand|Faction test trait/);
assert.match(battleWorkflow.run('warbandCardList(warband, battleLog)'), /Test summon action[\s\S]*Molten Infernoth/);
assert.equal(battleWorkflow.run('sortedWarbandUnits(warband).at(-1).id'), 'manifestation');
battleWorkflow.run("selectBattleViewTab('tracker')");
const tracker = battleWorkflow.run('battleView()');
assert.match(liveView, /data-action="battle-view-fullscreen"/);
assert.match(tracker, /data-action="battle-view-fullscreen"/);
await battleWorkflow.run('actions["battle-view-fullscreen"]()');
assert.equal(battleWorkflow.run('battleViewExpanded'), true);
for (const tab of ['units', 'traits', 'arcana', 'tracker']) {
  battleWorkflow.run(`selectBattleViewTab('${tab}')`);
  assert.equal(battleWorkflow.run('battleViewExpanded'), true);
  assert.match(battleWorkflow.elements.get('#main').innerHTML, /data-action="battle-view-fullscreen"/);
}
battleWorkflow.run("location.hash = '#warbands'; render(); location.hash = standaloneHash; render();");
assert.equal(battleWorkflow.run('battleViewExpanded'), false);
await battleWorkflow.run(`
  selectBattleViewTab('arcana');
  document.fullscreenEnabled = true;
  document.documentElement = { async requestFullscreen() { document.fullscreenElement = this; } };
  document.exitFullscreen = async () => { document.fullscreenElement = null; };
  actions['battle-view-fullscreen']();
`);
assert.equal(battleWorkflow.run('document.fullscreenElement === document.documentElement'), true);
battleWorkflow.run("selectBattleViewTab('units')");
assert.equal(battleWorkflow.run('document.fullscreenElement === document.documentElement'), true);
await battleWorkflow.run('actions["battle-view-fullscreen"]()');
assert.equal(battleWorkflow.run('document.fullscreenElement'), null);
battleWorkflow.run("selectBattleViewTab('tracker')");
assert.match(tracker, /name="battleViewQuestPoints"[\s\S]*data-action="adjust-battle-quest"/);
assert.match(tracker, /data-action="adjust-battle-round" data-delta="-1"[\s\S]*data-delta="1"[\s\S]*data-delta="5"/);
assert.equal((tracker.match(/<select id="field-initiative-/g) || []).length, 7);
assert.match(tracker, /name="initiative-0"><option value="" selected>Undecided/);
assert.match(tracker, /data-battle-round="4" hidden/);
assert.equal((tracker.match(/>After this round</g) || []).length, 3);
assert.deepEqual([...tracker.matchAll(/name="extension-(\d+)"/g)].map(match => Number(match[1]) + 1), [4, 5, 6]);
assert.match(tracker, /id="battle-round-title-6" tabindex="-1">Round 7/);
const enterRound = (index, key, value) => battleWorkflow.elements.get('#main').eventHandlers.get('input')({ target: {
  type: 'number', name: `${key}-${index}`, value, validity: { valid: true },
  hasAttribute: () => false, closest: () => ({ dataset: { battleRound: String(index) } }),
} });
enterRound(0, 'warbandPoints', '0');
enterRound(4, 'warbandPoints', '4');
battleWorkflow.run(`const draftRounds = getBattleSession().draft.battleRounds;
  draftRounds[3].extension = 'yes'; draftRounds[4].initiative = 'opponent'; draftRounds[4].extension = 'yes';`);
assert.equal(battleWorkflow.run('visibleBattleRounds(draftRounds).length'), 6);
assert.equal(battleWorkflow.run('draftRounds[0].warbandPoints'), 0);
assert.equal(battleWorkflow.run('battleScore(draftRounds)'), '4 – 0');
assert.equal(battleWorkflow.run('battleScore(warband.battleRounds)'), '0 – 0');
assert.match(battleWorkflow.run("recordedBattleRounds(battleViewSeed(warband, battleLog, getBattleSession()).rounds, 'Forge', 'Opponent')"), /<th scope="row">5<\/th><td>Opponent<\/td><td>4<\/td>[\s\S]*Continue/);
battleWorkflow.run("dialog.close(); requestBattleViewExit('#warbands')");
assert.match(battleWorkflow.elements.get('#dialog').innerHTML, /Leave Battle View\?[\s\S]*draft is saved[\s\S]*Leave Battle View/);
const freshStorage = new Map();
const fresh = boot({ page: 'warbands', saved: freshStorage, fresh: true });
const setup = fresh.elements.get('#main').innerHTML;
assert.match(setup, /<h1>Campaigns<\/h1>/);
assert.match(setup, /assets\/fortress\.jpg/);
assert.match(setup, /No campaigns yet/);
assert.match(setup, /Import backup/);
assert.equal(fresh.run('CampaignStore.data'), null);
assert.equal(freshStorage.size, 0);
fresh.run('actions.start()');
const campaignDialog = fresh.elements.get('#dialog').innerHTML;
for (const name of ['name', 'pack', 'location', 'resource', 'pointsLimit', 'notes']) assert.ok(campaignDialog.includes(`name="${name}"`));
const startError = { scrollIntoView() {} };
const startForm = { id: 'editor-form', querySelector: () => startError, values: {
  name: ' ', pack: 'Custom', location: 'The Marches', resource: 'Emberstone', pointsLimit: '1250', notes: 'Use agreed house rules.',
} };
const submitStart = () => fresh.events.get('submit')({ target: startForm, preventDefault() {} });
submitStart();
assert.match(startError.textContent, /Campaign name is required/);
assert.equal(freshStorage.size, 0);
startForm.values.name = 'A New Campaign';
submitStart();
assert.match(fresh.context.location.hash, /^#?overview$/);
fresh.events.get('hashchange')();
assert.match(fresh.elements.get('#main').innerHTML, /<h1>A New Campaign<\/h1>/);
const [{ data: created }] = JSON.parse(freshStorage.get(key)).campaigns;
assert.equal(created.campaign.pointsLimit, 1250);
assert.equal(created.campaign.resource, 'Emberstone');
assert.deepEqual([created.armies, created.battles, created.entries], [[], [], []]);
assert.equal(boot({ saved: freshStorage }).run('currentPage()'), 'overview');
assert.match(fresh.elements.get('#main').innerHTML, /href="#campaigns"/);
fresh.context.location.hash = '#campaigns';
fresh.events.get('hashchange')();
assert.match(fresh.elements.get('#main').innerHTML, /A New Campaign/);
const importFile = fresh.elements.get('#import-file');
importFile.files = [{ text: async () => JSON.stringify(fixture) }];
await importFile.eventHandlers.get('change')();
assert.match(fresh.elements.get('#dialog').innerHTML, /Import Verification Campaign/);
fresh.events.get('submit')({ target: { id: 'editor-form', values: {} }, preventDefault() {} });
assert.equal(fresh.run('CampaignStore.data.campaign.name'), 'Verification Campaign');
assert.deepEqual(JSON.parse(freshStorage.get(key)).campaigns.map(({ data }) => data.campaign.name), ['A New Campaign', 'Verification Campaign']);
const campaignSession = new Map();
const campaignPicker = boot({ page: 'campaigns', saved: freshStorage, session: campaignSession });
assert.match(campaignPicker.elements.get('#main').innerHTML, /A New Campaign[\s\S]*Verification Campaign/);
campaignPicker.run("actions['open-campaign'](CampaignStore.campaigns[1].id)");
assert.match(campaignPicker.context.location.hash, /^#?overview$/);
assert.equal(campaignPicker.run('viewedArmy().id'), 'forge');
assert.equal(boot({ saved: freshStorage, session: campaignSession }).run('viewedArmy().id'), 'forge');
campaignPicker.run("actions['open-campaign'](CampaignStore.campaigns[0].id)");
assert.equal(campaignPicker.run('CampaignStore.data.armies.length'), 0);
assert.equal(campaignPicker.run('CampaignStore.data.battles.length'), 0);
campaignPicker.run("actions['remove-campaign'](CampaignStore.campaigns[0].id)");
assert.match(campaignPicker.elements.get('#dialog').innerHTML, /Delete A New Campaign\?[\s\S]*browser only[\s\S]*Delete campaign/);
await campaignPicker.run("actions['confirm-remove-campaign'](CampaignStore.campaigns[0].id)");
assert.equal(campaignPicker.run('CampaignStore.campaigns.length'), 1);
assert.equal(campaignPicker.run('CampaignStore.campaigns[0].data.campaign.name'), 'Verification Campaign');
assert.equal(JSON.parse(freshStorage.get(key)).campaigns.length, 1);
const legacyPicker = boot({ page: 'campaigns' });
assert.match(legacyPicker.elements.get('#main').innerHTML, /Verification Campaign/);
legacyPicker.run('actions.start()');
legacyPicker.events.get('submit')({ target: startForm, preventDefault() {} });
assert.equal(legacyPicker.run('CampaignStore.campaigns.length'), 2);
assert.equal(legacyPicker.run('CampaignStore.data.campaign.name'), 'A New Campaign');
legacyPicker.run("actions['open-campaign'](CampaignStore.campaigns[0].id)");
assert.equal(legacyPicker.run('CampaignStore.data.battles.length'), fixture.battles.length);

const sharedId = 'c7305d59-edae-4bd6-9aa4-91a2d993ac0b';
const signedOutPortal = boot({ page: 'campaign-management', fresh: true });
await Promise.resolve();
assert.match(signedOutPortal.elements.get('#main').children[0].children[0].innerHTML, /Campaign Management[\s\S]*Sign in to manage campaigns/);
const sharedStorage = new Map(freshStorage);
const originalCampaigns = sharedStorage.get(key);
const shared = boot({ page: 'campaigns', saved: sharedStorage });
await Promise.resolve();
let sharedRevision = 1;
let armyImported = false;
let sharedData = { ...fixture, campaign: { ...fixture.campaign, name: 'Shared Marches' }, battles: [] };
let createRequest;
let saveRequest;
let stageRequest;
let scoreRequest;
let opponentScores = {};
let initiativeSupported = false;
let scoreSyncFailure = false;
shared.context.testAccount = { id: '60efa421-6b59-4711-88c4-4798ecac0733' };
shared.context.testClient = { async rpc(name, args) {
  switch (name) {
    case 'managed_campaign_create':
      createRequest = args;
      return { data: sharedId };
    case 'managed_campaign_list':
      return { data: [{ id: sharedId, settings: sharedData.campaign, role: 'master', isOwner: true }] };
    case 'managed_campaign_save_stage':
      stageRequest = args;
      return { data: null };
    case 'managed_campaign_get':
      return { data: {
        id: sharedId, settings: createRequest.p_settings, startingPlayers: 4, role: 'master', isOwner: true,
        joinCode: 'ABCD-EF01-2345-6789', members: [{ id: shared.context.testAccount.id, name: 'Owner', armies: [] }],
        provinces: createRequest.p_provinces, mapStyle: createRequest.p_map_style, battles: [],
        stages: { active: null, next: { id: 'opening', name: 'Opening', pairings: [] }, previous: null },
      } };
    case 'managed_campaign_game_features':
      return { data: { provinceBattles: [], pendingAftermath: [] } };
    case 'managed_campaign_get_ledger':
      return { data: { data: sharedData, revision: sharedRevision, armyImported } };
    case 'managed_campaign_opponents':
      return { data: [{ id: 'player-two', name: 'Second Player', armies: [{ id: 'warband-two', name: 'Briar Guard', active: true }] }] };
    case 'managed_campaign_pairing_scores':
      scoreRequest = args;
      return scoreSyncFailure ? { error: { code: 'offline' } } :
        { data: { yours: args.p_changes, theirs: opponentScores, closed: false, initiativeSupported } };
    case 'managed_campaign_save_ledger':
    case 'managed_campaign_import_army':
      if (args.p_revision !== sharedRevision) return { error: { code: 'P0002', message: 'Conflict' } };
      if (name === 'managed_campaign_import_army') armyImported = true;
      saveRequest = args;
      sharedData = args.p_ledger;
      return { data: { revision: ++sharedRevision } };
    default:
      assert.fail(`Unexpected RPC ${name}`);
  }
} };
shared.run(`Object.defineProperties(Account, {
  user: { get: () => testAccount },
  client: { get: () => testClient },
}); render();`);
await new Promise(setImmediate);
assert.match(shared.elements.get('#main').innerHTML, /Shared Marches[\s\S]*Verification Campaign <span class="meta">\(Private\)<\/span>/);
assert.ok(shared.elements.get('#main').innerHTML.includes(`href="#ledger/${sharedId}/overview"`));
shared.run("location.hash = '#campaign-management'; render();");
await new Promise(setImmediate);
const campaignCards = shared.elements.get('#main').children[0].children[0].innerHTML;
assert.ok(campaignCards.includes(`data-action="cm-choose-owner" data-id="${sharedId}"`));
assert.ok(campaignCards.includes(`data-action="cm-delete-campaign" data-id="${sharedId}"`));
assert.doesNotMatch(campaignCards.split('Existing ledgers')[1], /cm-choose-owner|cm-delete-campaign/);
shared.run("location.hash = '#campaigns'; render();");
shared.run('actions.start()');
assert.match(shared.elements.get('#dialog').innerHTML, /name="startingPlayers"[^>]+max="32"/);
assert.match(shared.elements.get('#dialog').innerHTML, /<select[^>]+name="location"[\s\S]*value="classic" selected[\s\S]*value="aqshy"/);
assert.match(shared.elements.get('#dialog').innerHTML, /name="addonMap">/);
assert.match(shared.elements.get('#dialog').innerHTML, /name="addonBattlepacks">/);
await shared.run(`dialogEditor()({ name: 'Shared Marches', pack: 'Ascension', location: 'aqshy', resource: '', notes: '', pointsLimit: '1000', startingPlayers: '4', addonMap: 'on', addonBattlepacks: 'on' })`);
assert.equal(shared.run('currentPage()'), 'campaign-management');
shared.events.get('hashchange')();
await new Promise(setImmediate);
assert.match(shared.elements.get('#main').children[0].children[0].innerHTML, /Shared Marches[\s\S]*ABCD-EF01-2345-6789/);
assert.equal(createRequest.p_settings.stage, 'Opening');
assert.equal(createRequest.p_settings.addons.map, true);
assert.equal(createRequest.p_settings.addons.battlepacks, true);
assert.equal(shared.run('CampaignAddons.mapEnabled(Ledger.blank().campaign)'), true);
assert.equal(shared.run(`CampaignAddons.mapEnabled({ addons: { map: false } })`), false);
assert.equal(shared.run('CampaignAddons.presetsEnabled(Ledger.blank().campaign)'), false);
assert.equal(createRequest.p_map_style.worldType, 'aqshy');
assert.match(createRequest.p_settings.location, /Realm of Fire/);
assert.equal(createRequest.p_provinces.length, 16);
const kingdoms = createRequest.p_provinces.filter(province => province.kingdom);
assert.equal(kingdoms.length, 4);
for (const province of kingdoms) {
  assert.ok(province.neighbors.filter(id => !kingdoms.some(kingdom => kingdom.id === id)).length >= 3);
  const holding = createRequest.p_provinces.filter(other => other.kingdomId === province.id);
  assert.equal(holding.length, 4);
  assert.ok(holding.every(other => other === province || province.neighbors.includes(other.id)));
}
const worldSettings = shared.run("campaignFields(Ledger.blank().campaign, { managed: true, worldType: 'aqshy', worldName: 'Ash March' })");
assert.match(worldSettings, /name="location"[\s\S]*value="aqshy" selected/);
assert.match(worldSettings, /name="worldName" value="Ash March"/);
for (const size of [2, 4, 5, 12, 32]) {
  const players = Array.from({ length: size }, (_, i) => ({ id: String(i), placeholder: i >= 2 }));
  shared.context.plannerPlayers = players;
  const schedule = shared.run("CampaignStages.generate(plannerPlayers, 'everyone')");
  assert.equal(schedule.length, size * (size - 1) / 2);
  assert.equal(new Set(schedule.map(({ one, two }) => [one, two].sort().join(','))).size, schedule.length);
  const rounds = Map.groupBy(schedule, pair => pair.round);
  assert.equal(rounds.size, size - 1 + size % 2);
  for (const pairs of rounds.values()) {
    assert.equal(pairs.length, Math.floor(size / 2));
    assert.equal(new Set(pairs.flatMap(({ one, two }) => [one, two])).size, pairs.length * 2);
  }
  if (size % 2 === 0) {
    const fixed = shared.run("CampaignStages.generate(plannerPlayers, 'fixed', 1)");
    assert.equal(fixed.length, size / 2);
    assert.ok(fixed.some(({ one, two }) => [one, two].sort().join(',') === '0,1'));
  } else assert.throws(() => shared.run("CampaignStages.generate(plannerPlayers, 'fixed', 1)"), /even roster/);
}
shared.context.plannerPlayers = [1, 2, 3, 4].map(rank => ({
  id: String(rank), armies: [{ active: true, points: rank * 250, wins: rank, battles: 4 }],
}));
assert.deepEqual(Array.from(shared.run("CampaignStages.generate(plannerPlayers, 'close-points')"), p => p.one + p.two), ['43', '21']);
assert.deepEqual(Array.from(shared.run("CampaignStages.generate(plannerPlayers, 'high-low')"), p => p.one + p.two), ['41', '32']);
const planner = shared.elements.get('#main').children[0];
await planner.eventHandlers.get('click')({ target: { closest: () => ({ dataset: { action: 'cm-tab', id: 'stages' } }) } });
assert.match(planner.children[0].innerHTML, /No stage in progress[\s\S]*Opening[\s\S]*Start now/);
await shared.run("ManagedCampaigns.saveStage('" + sharedId + "', 'opening', { name: 'First Muster', start: '2027-01-05T15:00:00.000Z', end: null })");
assert.equal(stageRequest.p_stage, 'opening');
assert.equal(stageRequest.p_start, '2027-01-05T15:00:00.000Z');
assert.equal(stageRequest.p_end, null);
shared.run(`openManagedLedger('${sharedId}'); render();`);
await shared.run('ManagedLedger.current.loading');
assert.match(shared.elements.get('#main').innerHTML, /<h1>Shared Marches<\/h1>/);
assert.match(shared.elements.get('#nav').innerHTML, new RegExp(`href="#ledger/${sharedId}/battles"`));
assert.doesNotMatch(shared.run('settings()'), /id="settings-form"/);
const reportDialog = shared.elements.get('#dialog');
const dialogQuery = reportDialog.querySelector;
shared.context.Option = class {};
shared.context.testBattleForm = {
  elements: {
    armyId: { value: 'forge' }, opponentArmyId: { value: '', replaceChildren() {} },
    questPoints: {}, opponent: {}, oppDelta: {},
  },
  querySelector() { return {}; },
  querySelectorAll() { return []; },
  addEventListener() {},
};
reportDialog.querySelector = selector => selector === 'form' ? shared.context.testBattleForm : dialogQuery(selector);
await shared.run(`location.hash = ledgerHash('battles'); actions['new-battle']();`);
assert.match(reportDialog.innerHTML, /value="member:player-two">Briar Guard · Second Player/);
shared.run(`
  const reportResult = dialogEditor()({
    title: 'The Cinderfall Crossing', date: '2026-11-14', armyId: 'forge', opponentArmyId: 'member:player-two',
    result: 'Victory', battleplan: 'Hold the Crossing', notes: '', delta: '4', victoryPoints: '21', opponentVictoryPoints: '18',
  }, testBattleForm);
  commit(...reportResult);
`);
await shared.run(`ManagedLedger.flush('${sharedId}')`);
assert.equal(saveRequest.p_ledger.battles[0].shared, true);
assert.equal(saveRequest.p_ledger.battles[0].opponentCampaignArmyId, 'warband-two');
assert.equal(saveRequest.p_ledger.battles[0].victoryPoints, 21);
assert.equal(saveRequest.p_ledger.battles[0].opponentVictoryPoints, 18);
assert.equal(saveRequest.p_armies.find(army => army.active).wins, 1);
assert.equal(shared.run('ManagedLedger.current.dirty'), false);
assert.equal(sharedStorage.get(key), originalCampaigns, 'Managed edits must not change legacy local storage');
const imports = await shared.run('managedWarbandImportChoices()');
const imported = imports.find(({ campaignName, armyName }) => campaignName === 'Verification Campaign' && armyName === 'Forge of the Sunset');
assert.ok(imported);
assert.equal(imported.ledger.armies[0].units.find(unit => unit.id === 'oath').renown, 4);
assert.equal(imported.ledger.battles.length, 0);
assert.equal(imported.ledger.armies[0].ledger.length, 0);
sharedRevision += 1;
shared.run(`CampaignStore.data.armies[0].name = 'Local draft'; CampaignStore.save();`);
await shared.run(`ManagedLedger.flush('${sharedId}')`);
assert.equal(shared.run('ManagedLedger.current.conflict'), 'cloud');
assert.equal(shared.run('CampaignStore.data.armies[0].name'), 'Local draft');
await shared.run(`ManagedLedger.resolve('${sharedId}', false)`);
assert.equal(shared.run('CampaignStore.data.armies[0].name'), 'Forge of the Sunset');
assert.match(shared.run('settings()'), /Import a warband from another campaign/);
shared.context.importCandidate = imported.ledger.armies[0];
await shared.run(`ManagedLedger.importArmy('${sharedId}', importCandidate)`);
assert.equal(shared.run('CampaignStore.data.armies.length'), 3);
assert.equal(shared.run('CampaignStore.data.activeWarbandId'), 'forge');
assert.doesNotMatch(shared.run('settings()'), /Import a warband from another campaign/);
shared.run(`
  const connected = ManagedLedger.current.campaign;
  connected.members.push({ id: 'player-two', name: 'Second Player', armies: [{ id: 'warband-two', name: 'Briar Guard', active: true }] });
  connected.stages.active = { name: 'First Muster', pairings: [
    { id: 'fixture', round: 1, playerOne: testAccount.id, playerTwo: 'player-two', battleplan: 'Broken Gate' },
    { id: 'other', round: 2, playerOne: testAccount.id, playerTwo: 'player-two', battleplan: 'The Crossing' },
  ] };
  connected.provinces[0].ownerId = testAccount.id;
  connected.battles.push({ id: 'reported', submittedBy: 'player-two', submittedByName: 'Second Player',
    title: 'Reported Crossing', date: '2026-11-15', result: 'Victory', opponentMemberId: testAccount.id,
    opponentCampaignArmyId: 'forge', victoryPoints: 28, opponentVictoryPoints: 23, opponentGlory: 2 });
`);
assert.match(shared.run('overview()'), /Review aftermath[\s\S]*1 province held/);
assert.equal(shared.run('openStagePairings(connectedCampaign()).map(pair => pair.id).join()'), 'fixture,other');
shared.run("reviewConnectedBattle('player-two/reported')");
assert.match(reportDialog.innerHTML, /name="victoryPoints" value="23"[\s\S]*name="opponentVictoryPoints" value="28"/);
shared.run(`
  const aftermath = dialogEditor()({ title: 'Reported Crossing', date: '2026-11-15', armyId: 'forge',
    opponentArmyId: 'member:player-two', result: 'Defeat', battleplan: '', notes: '', delta: '2' }, testBattleForm);
  commit(...aftermath);
`);
assert.equal(shared.run('pendingBattleReviews().length'), 0);
assert.equal(shared.run('CampaignStore.data.battles.at(-1).shared'), undefined);
shared.run(`dialog.close(); location.hash = ledgerHash('battle-view'); render();`);
assert.match(shared.run('battleView()'), /First Muster[\s\S]*Broken Gate[\s\S]*The Crossing/);
shared.run("startStageBattle('fixture'); render();");
assert.match(shared.run('battleView()'), /Broken Gate[\s\S]*Briar Guard[\s\S]*Second Player/);
assert.doesNotMatch(shared.run('battleView()'), /Choose an opponent|name="connected-opponent"/);
shared.run(`
  const stageSession = getBattleSession();
  const scoreInput = (name, value) => ({ name, value, type: 'number', validity: { valid: true },
    closest: () => ({ dataset: { battleRound: '0' } }) });
  updateBattleRound(scoreInput('warbandPoints-0', '8'));
  updateBattleRound(scoreInput('opponentPoints-0', '0'));
  updateBattleQuestPoints(scoreInput('battleViewQuestPoints', '3'));
`);
scoreSyncFailure = true;
await shared.run('syncBattleScores()');
assert.equal(shared.run('stageSession.status'), 'Score sync paused · retrying');
assert.equal(shared.run('stageSession.draft.pending[0][0]'), 8);
scoreSyncFailure = false;
opponentScores = { 0: [0, 7] };
await shared.run('syncBattleScores()');
assert.equal(scoreRequest.p_pairing, 'fixture');
assert.equal(scoreRequest.p_opponent, 'player-two');
assert.deepEqual(JSON.parse(JSON.stringify(scoreRequest.p_changes)), { 0: [8, 0] });
assert.match(shared.run('battleView()'), /Scores differ[\s\S]*Opponent’s scorecard · 7 – 0/);
assert.match(shared.run('battleView()'), /role="alert">Your scores differ in round 1[\s\S]*Review round 1/);
assert.match(shared.run('battleView()'), /name="warbandPoints-0"[^>]+aria-invalid="true"[\s\S]*?Opponent entered 7/);
assert.doesNotMatch(shared.run('battleView()'), /name="(?:opponentPoints-0|battleViewQuestPoints)"[^>]+aria-invalid/);
assert.equal(shared.elements.get('#field-warbandPoints-0').getAttribute('aria-invalid'), 'true');
assert.equal(shared.elements.get('#battle-difference-warbandPoints-0').textContent, 'Opponent entered 7');
assert.equal(shared.elements.get('#battle-score-prompt').hidden, false);
assert.match(shared.run("selectBattleViewTab('units'); battleView()"), /Review round 1/);
shared.elements.get('#main').querySelectorAll = () => [];
shared.run("actions['review-battle-round']('0')");
assert.equal(shared.run('battleViewTab'), 'tracker');
opponentScores = { 0: [0, 8] };
await shared.run('syncBattleScores()');
assert.match(shared.run('battleView()'), /Scores match/);
assert.equal(shared.elements.get('#field-warbandPoints-0').hasAttribute('aria-invalid'), false);
assert.equal(shared.elements.get('#battle-score-prompt').hidden, true);
assert.equal(shared.run('stageSession.draft.battleViewQuestPoints'), 3);
initiativeSupported = true;
opponentScores = { 0: [0, 8, 'warband'] };
shared.run(`updateBattleRound({ ...scoreInput('initiative-0', 'warband'), type: 'select-one' });`);
await shared.run('syncBattleScores()');
assert.equal(shared.run('stageSession.theirs[0][2]'), 'opponent');
assert.deepEqual(JSON.parse(JSON.stringify(scoreRequest.p_changes)), { 0: [8, 0, 'warband'] });
assert.match(shared.run('battleView()'), /Initiative differs[\s\S]*Briar Guard/);
assert.equal(shared.elements.get('#field-initiative-0').getAttribute('aria-invalid'), 'true');
opponentScores = { 0: [0, null, null] };
await shared.run('syncBattleScores()');
shared.run("actions['select-battle-round']('1')");
assert.equal(shared.run('battleRoundIndex'), 1);
assert.match(shared.run('battleAdvanceWarningContent(stageSession)'), /victory points and initiative to enter for round 1/);
await new Promise(setImmediate);
opponentScores = { 0: [0, 8, 'opponent'] };
await shared.run('syncBattleScores()');
assert.equal(shared.run('battleAdvanceWarningContent(stageSession)'), '');
assert.match(shared.run('battleView()'), /Scores and initiative match/);
shared.run("location.hash = ledgerHash('battle-view'); startStageBattle('other'); render();");
assert.equal(shared.run('getBattleSession().draft.battleRounds[0].warbandPoints'), null);
shared.run("location.hash = battleSessionHash(viewedArmy(), 'fixture', 'player-two'); render();");
assert.equal(shared.run('getBattleSession().draft.battleRounds[0].warbandPoints'), 8);
shared.run("testBattleForm.elements.opponentArmyId.value = 'member:player-two'; actions['record-battle-view']();");
assert.match(reportDialog.innerHTML, /type="hidden" name="opponentArmyId" value="member:player-two"/);
assert.doesNotMatch(reportDialog.innerHTML, /name="pairingId"/);
await shared.run(`dialogEditor()({ title: 'Broken Gate', date: '2026-11-16', armyId: 'forge', opponentArmyId: 'member:player-two',
  result: 'Victory', battleplan: 'Broken Gate', notes: '', delta: '4', victoryPoints: '8', opponentVictoryPoints: '0' }, testBattleForm)`);
assert.equal(saveRequest.p_ledger.battles.at(-1).pairingId, 'fixture');
assert.equal(saveRequest.p_ledger.battles.at(-1).opponentCampaignArmyId, 'warband-two');
assert.equal(shared.run('getBattleSession()'), null);

const selectedSave = new Map();
const selection = boot({ page: 'warbands', saved: selectedSave });
const selectionInitial = selectedSave.get(key);
selection.run(`
  CampaignStore.data.battles.push({ ...CampaignStore.data.battles[0], id: 'veil-only', title: 'Veil-only battle', armyId: 'veil', opponentArmyId: '' });
  CampaignStore.data.entries.push({ id: 'veil-note', armyId: 'veil', title: 'Veil-only entry', date: '', body: '' });
  CampaignStore.data.entries.push({ id: 'shared-note', armyId: '', title: 'Shared entry', date: '', body: '' });
  army('veil').quests.push({ id: 'veil-quest', title: 'Veil-only quest', status: 'Active' });
  CampaignStore.data.armies[1].lores.push({ id: 'veil-lore', kind: 'spell', name: 'Veil-only lore', points: 0, entries: [] });
`);
for (const [page, content] of [['warbands', 'The Oathkeepers'], ['overview', 'Relight the Watchfires'], ['battles', 'Siege of the Ember Gate'], ['chronicle', 'A Light on the Old Road'], ['quests', 'Relight the Watchfires']]) {
  assert.match(selection.run(`${page}()`), new RegExp(content));
  assert.doesNotMatch(selection.run(`${page}()`), /Veil-only/);
}
selection.run("selectWarband('veil')");
assert.equal(selection.run('activeArmy().id'), 'forge');
assert.equal(selection.run('viewedArmy().id'), 'veil');
assert.equal(selectedSave.get(key), selectionInitial);
assert.match(selection.elements.get('#topbar').innerHTML, /Forge Of The Sunset \(Active\)[\s\S]*value="veil" selected/);
for (const [page, content] of [['warbands', 'The Oathbound Dead'], ['overview', 'Veil-only battle'], ['battles', 'Veil-only battle'], ['chronicle', 'Veil-only entry'], ['quests', 'Veil-only quest'], ['arcaneTome', 'Veil-only lore']]) {
  assert.match(selection.run(`${page}()`), new RegExp(content));
  assert.doesNotMatch(selection.run(`${page}()`), /The Oathkeepers|Relight the Watchfires|Siege of the Ember Gate|A Light on the Old Road/);
}
assert.match(selection.run('chronicle()'), /Shared entry/);
selection.run("actions['make-active-warband']()");
assert.equal(boot({ saved: selectedSave }).run('activeArmy().id'), 'veil');
selection.run(`
  const olderCampaign = Ledger.normalize(fixture);
  delete olderCampaign.activeWarbandId;
  olderCampaign.activeArmyId = 'forge';
  Object.assign(CampaignStore.data, Ledger.normalize(olderCampaign));
`);
assert.equal(selection.run('activeArmy().id'), 'veil');
selection.run("actions['archive-warband']()");
assert.equal(selection.run('activeArmy().id'), 'forge');
selection.run(`
  mountTextPicker = () => {};
  warbandForm();
  dialogEditor()({ name: 'Newest warband', faction: 'Custom', formation: '', color: '#ca935d', notes: '' });
`);
assert.equal(selection.run('activeArmy().name'), 'Newest warband');
assert.equal(selection.run('viewedArmy().name'), 'Newest warband');
const aftermath = boot();
aftermath.run(`
  const state = CampaignStore.data;
  const warband = activeArmy();
  const unit = warband.units.find(unit => unit.id === 'flint');
  const battle = state.battles[0];
  battle.awards.push({ id: 'scar-test', armyId: warband.id, unitId: unit.id, unitName: unit.name, delta: 0, scars: 13 });
`);
assert.equal(aftermath.run('Ledger.unitBattleScars(unit, warband.id, state.battles)'), 18);
assert.equal(aftermath.run('Ledger.points(warband, state.battles)'), 580);
assert.match(aftermath.run('warbands()'), /<h2>Retired<\/h2>[\s\S]*Flintguard/);
assert.doesNotMatch(aftermath.run('warbandDatacards(state.campaign, warband, state.battles)'), /Flintguard/);
assert.equal(aftermath.run('Ledger.normalize(state).battles[0].awards.at(-1).scars'), 13);
aftermath.run('battle.awards.at(-1).scars = 4');
assert.equal(aftermath.run('Ledger.unitBattleScars(unit, warband.id, state.battles)'), 9);
assert.equal(aftermath.run('Ledger.points(warband, state.battles)'), 820);
aftermath.run('battle.awards.pop()');
assert.equal(aftermath.run('Ledger.unitBattleScars(unit, warband.id, state.battles)'), 5);
const resources = boot({ page: 'warbands' });
assert.equal(resources.run('CampaignStore.data.campaign.resource'), '');
assert.equal(resources.run('Ledger.balance(CampaignStore.data, activeArmy())'), 6);
assert.match(resources.run('warbands()'), /data-icon="coin"[^>]*aria-hidden="true"[\s\S]*?<\/svg>Glory Points ledger<\/h2>/);
assert.doesNotMatch(resources.run('warbands()'), /Campaign Resources ledger<\/h2>/);
resources.run(`
  const oldCampaign = Ledger.normalize(fixture);
  oldCampaign.version = 2;
  oldCampaign.campaign.pack = 'Ravaged Coast';
  oldCampaign.campaign.resource = 'Emberstone Shards';
  Object.assign(CampaignStore.data, Ledger.normalize(oldCampaign));
`);
assert.equal(resources.run('Ledger.balance(CampaignStore.data, activeArmy())'), 0);
assert.equal(resources.run("Ledger.balance(CampaignStore.data, activeArmy(), 'resource')"), 6);
assert.equal(resources.run("Ledger.balance(CampaignStore.data, CampaignStore.data.armies[1], 'resource')"), 5);
assert.match(resources.run('warbands()'), /Glory Points ledger[\s\S]*Emberstone Shards ledger/);
resources.run(`
  CampaignStore.data.battles[0].delta = 3;
  CampaignStore.data.campaign.resource = '';
  Object.assign(CampaignStore.data, Ledger.normalize(CampaignStore.data));
`);
assert.equal(resources.run('Ledger.balance(CampaignStore.data, activeArmy())'), 3);
assert.equal(resources.run("Ledger.balance(CampaignStore.data, activeArmy(), 'resource')"), 6);
assert.doesNotMatch(resources.run('warbands()'), /Emberstone Shards ledger/);
const editing = boot();
const editorDialog = editing.elements.get('#dialog');
const closePrompt = editing.elements.get('#unsaved-dialog');
const nameInput = { name: 'name', value: 'Original' };
let submitRequests = 0;
const editorForm = { querySelectorAll: () => [nameInput], requestSubmit: () => { submitRequests++; } };
const editorQuery = editorDialog.querySelector;
editorDialog.querySelector = selector => selector === '#editor-form' ? editorForm : editorQuery(selector);
for (const element of [editorDialog, closePrompt]) {
  element.close = () => { element.open = false; element.eventHandlers.get('close')?.(); };
}
editing.run("formDialog('Edit card', field('Name', 'name', 'Original'), () => [])");
await Promise.resolve();
editing.run('requestDialogClose()');
assert.equal(editorDialog.open, false);
assert.ok(!closePrompt.open);
editing.run("formDialog('Edit card', field('Name', 'name', 'Original'), () => [])");
await Promise.resolve();
nameInput.value = 'Edited';
editorDialog.eventHandlers.get('cancel')({ preventDefault() {} });
assert.equal(closePrompt.open, true);
closePrompt.returnValue = 'cancel';
closePrompt.close();
assert.equal(editorDialog.open, true);
assert.equal(nameInput.value, 'Edited');
editing.run('requestDialogClose()');
closePrompt.returnValue = 'save';
closePrompt.close();
assert.equal(submitRequests, 1);
editing.run('requestDialogClose()');
closePrompt.returnValue = 'discard';
closePrompt.close();
assert.equal(editorDialog.open, false);
assert.equal(submitRequests, 1);
const reserves = boot({ page: 'warbands' });
reserves.run(`
  const warband = activeArmy();
  warband.units.find(unit => unit.id === 'oath').status = 'In Reserves';
  warband.units.find(unit => unit.id === 'flint').battleScars = ['Serious', 'Critical'];
  warband.units.push({ ...warband.units[0], id: 'retired', name: 'Retired example', battleScars: 18 });
  Object.assign(CampaignStore.data, Ledger.normalize(CampaignStore.data));
`);
reserves.run('const scarWarband = activeArmy()');
assert.equal(reserves.run('Ledger.points(scarWarband)'), 820);
assert.equal(reserves.run("Ledger.battleReady(warband.units.find(unit => unit.id === 'oath'))"), false);
assert.match(reserves.run('warbands()'), /<h2>Reserved<\/h2>[\s\S]*The Oathkeepers[\s\S]*<h2>Retired<\/h2>[\s\S]*Retired example/);
const reserveCards = reserves.run('warbandDatacards(CampaignStore.data.campaign, scarWarband, CampaignStore.data.battles)');
assert.match(reserveCards, /Dagna Emberhand<\/h2>[\s\S]*dc-warlord">Warlord<\/span>[\s\S]*Flintguard<\/h2>[\s\S]*dc-status">Scarred<\/span>/);
assert.equal(reserves.run("scarWarband.units.find(unit => unit.id === 'flint').battleScars"), 13);
assert.doesNotMatch(reserveCards, /The Oathkeepers|Retired example|>Active<|>In Reserves</);
assert.deepEqual(JSON.parse(reserves.run('JSON.stringify([0, 4, 5, 8, 9, 12, 13, 17, 18, 25].map(Ledger.battleScarSeverity))')),
  ['-', '-', 'Serious', 'Serious', 'Severe', 'Severe', 'Critical', 'Critical', 'Succumbed to injuries', 'Succumbed to injuries']);
const formationApp = boot({ page: 'warbands' });
assert.equal(formationApp.run('activeArmy().formation'), '');
formationApp.run(`
  activeArmy().formation = '  Custom Vanguard  ';
  Object.assign(CampaignStore.data, Ledger.normalize(CampaignStore.data));
`);
assert.equal(formationApp.run('activeArmy().formation'), 'Custom Vanguard');
assert.match(formationApp.run('warbands()'), /Battle Formation[\s\S]*Custom Vanguard/);
for (const page of ['overview', 'warbands', 'battle-view', 'battles', 'arcane-tome', 'quests', 'chronicle', 'settings']) {
  app.context.location.hash = `#${page}`;
  app.events.get('hashchange')();
  assert.ok(app.elements.get('#main').innerHTML.includes('<h1>'), `Page did not render: ${page}`);
}
const tomeSave = new Map();
const tome = boot({ page: 'arcane-tome', saved: tomeSave });
assert.equal(tome.run('Ledger.lorePoints(activeArmy())'), 0);
assert.match(tome.elements.get('#main').innerHTML, /Spell Lore[\s\S]*Prayer Lore[\s\S]*Manifestation Lore/);
tome.run(`
  const firstArmy = activeArmy();
  const firstArmyBasePoints = Ledger.points(firstArmy);
  actions['new-lore']('spell');
`);
assert.match(tome.elements.get('#dialog').innerHTML, /Battle point cost[\s\S]*value="0"/);
assert.throws(() => tome.run("dialogEditor()({ name: 'Ember Lore', points: '-1' })"), /valid whole number/);
tome.run(`
  dialogEditor()({ name: 'Ember Lore', points: '40' });
  const spellLore = firstArmy.lores[0];
  actions['new-lore-entry'](spellLore.id);
`);
const entryForm = tome.elements.get('#dialog').innerHTML;
assert.match(entryForm, /class="field"><label for="field-name">Name<\/label>[\s\S]*class="field"><label for="field-value">Casting value<\/label>/);
assert.match(entryForm, /Declare<\/label><textarea[\s\S]*Effect<\/label><textarea/);
assert.doesNotMatch(entryForm, /field-timing/);
tome.run(`
  dialogEditor()({ name: 'Watchfire', value: '6', declare: '<target>', effect: '<effect>' });
  actions['new-lore']('prayer');
  dialogEditor()({ name: 'Ashen Rites', points: '' });
  actions['new-lore-entry'](firstArmy.lores[1].id);
  dialogEditor()({ name: 'Ashen Prayer', value: '4', declare: '', effect: '' });
  actions['new-lore']('manifestation');
  dialogEditor()({ name: 'Flames of Ember', points: '20' });
  actions['new-lore-entry'](firstArmy.lores[2].id);
  dialogEditor()({ name: 'Ember Spirit', value: '7', declare: '', effect: '' });
  commit('Lore added.');
`);
assert.equal(tome.run('Ledger.points(firstArmy) - firstArmyBasePoints'), 60);
assert.match(tome.run('warbands()'), /Includes 60 battle pts from Arcane Tome/);
assert.match(tome.elements.get('#main').innerHTML, /Watchfire[\s\S]*Casting value[\s\S]*Declare<\/strong> &lt;target&gt;[\s\S]*Effect<\/strong> &lt;effect&gt;/);
assert.match(tome.elements.get('#main').innerHTML, /Add prayer[\s\S]*Ashen Prayer[\s\S]*Chanting value[\s\S]*Add manifestation[\s\S]*Ember Spirit[\s\S]*Summoning value/);
const reloadedTome = boot({ page: 'arcane-tome', saved: tomeSave });
const arcaneExport = reloadedTome.run(`
  const tomeWarband = activeArmy();
  const loreOnlyWarband = { ...tomeWarband, units: [] };
  warbandDatacards(CampaignStore.data.campaign, loreOnlyWarband, CampaignStore.data.battles);
`);
assert.equal((arcaneExport.match(/class="datacard dc-lore-card"/g) || []).length, 3);
assert.match(arcaneExport, /Spell Lore · Ember Lore[\s\S]*Watchfire[\s\S]*Casting value 6[\s\S]*Print card[\s\S]*&lt;target&gt;[\s\S]*&lt;effect&gt;/);
assert.match(arcaneExport, /Ashen Prayer[\s\S]*Chanting value 4[\s\S]*Ember Spirit[\s\S]*Summoning value 7/);
assert.match(arcaneExport, /grid-template-columns: repeat\(2, minmax\(0, 1fr\)\)/);
assert.match(arcaneExport, /@media screen and \(max-width: 720px\)/);
assert.doesNotMatch(arcaneExport, /<link rel="stylesheet"/, 'Standalone export must embed its styles');
assert.equal(reloadedTome.run('hasWarbandDatacards(loreOnlyWarband)'), true);
assert.doesNotMatch(reloadedTome.run('warbandCardList(tomeWarband, CampaignStore.data.battles, { unit: tomeWarband.units[0] })'), /Watchfire/);
assert.equal(reloadedTome.run('Ledger.lorePoints(activeArmy())'), 60);
assert.match(reloadedTome.elements.get('#main').innerHTML, /Watchfire/);
assert.equal(reloadedTome.run('activeArmy().lores[0].entries[0].declare'), '<target>');
assert.equal(reloadedTome.run(`
  const olderTome = JSON.parse(JSON.stringify(CampaignStore.data));
  const olderEntry = olderTome.armies[0].lores[0].entries[0];
  delete olderEntry.declare;
  olderEntry.timing = 'Your Hero Phase';
  Ledger.normalize(olderTome).armies[0].lores[0].entries[0].declare;
`), 'Your Hero Phase');
tome.run('selectWarband(CampaignStore.data.armies[1].id)');
assert.doesNotMatch(tome.elements.get('#main').innerHTML, /Ember Lore|Watchfire/);
tome.run(`
  selectWarband(firstArmy.id);
  const entryRef = JSON.stringify([spellLore.id, spellLore.entries[0].id]);
  actions['edit-lore-entry'](entryRef);
  dialogEditor()({ name: 'Watchfire', value: '7', declare: 'Pick a target.', effect: '' });
`);
assert.equal(tome.run('spellLore.entries[0].value'), '7');
tome.run(`
  actions['remove-lore-entry'](entryRef);
  dialogEditor()();
  actions['edit-lore'](spellLore.id);
`);
assert.match(tome.elements.get('#dialog').innerHTML, /Watchfire[\s\S]*name="keep-entry-0">/);
assert.equal(tome.run('Ledger.normalize(CampaignStore.data).armies[0].lores[0].entries[0].enabled'), false);
assert.doesNotMatch(tome.run('arcaneTome()'), /Watchfire/);
assert.doesNotMatch(tome.run('warbandCardList(firstArmy, CampaignStore.data.battles)'), /Watchfire/);
tome.run(`dialogEditor()({ name: 'Ember Lore', points: '30', 'keep-entry-0': 'on' });`);
assert.equal(tome.run('Ledger.points(firstArmy) - firstArmyBasePoints'), 50);
assert.equal(tome.run('spellLore.entries[0].value'), '7');
assert.match(tome.run('warbandCardList(firstArmy, CampaignStore.data.battles)'), /Watchfire/);
tome.run(`
  actions['remove-lore'](spellLore.id);
  dialogEditor()();
`);
assert.equal(tome.run('Ledger.points(firstArmy) - firstArmyBasePoints'), 20);
assert.ok(app.run('CampaignStore.data.armies.length > 0'));
assert.match(app.run('warbands()'), /Export datacards/);
const normalCards = app.run('warbandDatacards(CampaignStore.data.campaign, activeArmy(), CampaignStore.data.battles)');
assert.equal((normalCards.match(/<article class="datacard"/g) || []).length, app.run('activeArmy().units.length'));
assert.match(normalCards, /Print or save PDF/);
assert.match(normalCards, /@media print/);
const themeStorage = new Map();
const themeApp = boot({ saved: themeStorage });
themeApp.run(`
  viewWarbandDatacards(activeArmy());
  const mountedGrid = { dataset: { cardTheme: 'battle-cards' } };
  const mountedChoices = [{ value: 'battle-cards' }, { value: 'warscrolls' }];
  document.querySelectorAll = selector => selector === '[data-card-theme]' ? [mountedGrid] : mountedChoices;
  setCardTheme('warscrolls');
`);
assert.equal(themeApp.run('mountedGrid.dataset.cardTheme'), 'warscrolls');
assert.equal(themeApp.run('mountedChoices[1].checked'), true);
const reloadedTheme = boot({ saved: themeStorage });
reloadedTheme.run('viewWarbandDatacards(activeArmy())');
assert.match(reloadedTheme.elements.get('#dialog').innerHTML, /value="warscrolls"[^>]* checked[\s\S]*data-card-theme="warscrolls"/);
assert.match(reloadedTheme.run(`datacard({ name: 'Test unit', keywords: ['HERO'] }, { name: 'Test unit', points: 90, size: 2 }, 4)`),
  /<h3>Keywords<\/h3>[\s\S]*dc-campaign-stats[\s\S]*Points <strong>90<\/strong>[\s\S]*Models <strong>2<\/strong>[\s\S]*Renown <strong>4<\/strong>/);
assert.doesNotMatch(reloadedTheme.run('warbandDatacards(CampaignStore.data.campaign, activeArmy(), CampaignStore.data.battles)'), /<(?:div|input)\b[^>]*data-card-theme/);
const savedBattleCards = boot({ saved: new Map([['ptg_card_theme', 'battle-cards']]) });
assert.equal(savedBattleCards.run('cardTheme'), 'battle-cards');
assert.match(reloadedTheme.run(`
  const progressionUnit = activeArmy().units[0];
  progressionUnit.renownTarget = 21;
  unitCard(activeArmy(), progressionUnit);
`), /Campaign progression[\s\S]*Renown goal[\s\S]*<progress[^>]*max="21"/);
assert.equal(reloadedTheme.run('Ledger.normalize(CampaignStore.data).armies[0].units[0].renownTarget'), 21);
reloadedTheme.run('CampaignStore.data.campaign.addons = { battlepacks: true }; delete progressionUnit.renownTarget;');
assert.match(reloadedTheme.run(`progressionContent(activeArmy(), progressionUnit, [], 12, { keywords: [] })`), /Elite[\s\S]*max="15"/);
assert.doesNotMatch(reloadedTheme.run(`progressionContent(activeArmy(), progressionUnit, [], 12, { keywords: ['UNIQUE'] })`), /max="15"/);
const ruleApp = boot();
ruleApp.run(`
  const armyForFile = activeArmy();
  const unitForFile = armyForFile.units[0];
  unitForFile.renown = 3;
  unitForFile.battleScars = 8;
  unitForFile.profileEdits = Ledger.normalizeProfileEdits({ abilityDetailsVersion: 2,
    melee: [['Custom sword', '4', '3+', '4+', '1', '2', '', { conditional: [0, 0, 7], ability: 'Cracked blade' }]],
    abilities: [{ name: 'Cracked blade', timing: 'Passive', category: 'Battle Damaged', effect: 'The sword has D3 attacks.' },
      { name: 'Ward spell', timing: 'Your Hero Phase', restriction: 'Once Per Battle', category: 'Spell', value: '7', declare: 'Pick this unit.', effect: 'Add a ward.', keywords: ['SPELL'] }],
  });
  const exchangeFile = JSON.parse(JSON.stringify(warscrollFile(armyForFile, unitForFile)));
  const importedUnit = readWarscrollFile(exchangeFile);
`);
assert.equal(ruleApp.run('importedUnit.profileEdits.melee[0].at(-1).conditional.join()'), '0');
assert.equal(ruleApp.run('importedUnit.profileEdits.abilities[1].declare'), 'Pick this unit.');
assert.equal(ruleApp.run("['id', 'renown', 'battleScars'].some(key => key in importedUnit)"), false);
const linkedCard = ruleApp.run('unitDatacard(armyForFile, unitForFile, CampaignStore.data.battles)');
assert.match(linkedCard, /\* See below[\s\S]*data-weapon-rule="0">Cracked blade/);
assert.match(linkedCard, /Once Per Battle · Your Hero Phase[\s\S]*Spell 7[\s\S]*<strong>Declare<\/strong> Pick this unit\./);
assert.throws(() => ruleApp.run('readWarscrollFile({ ...exchangeFile, version: 7 })'), /unsupported version/);
ruleApp.run(`const creatorImport = readWarscrollFile({ characteristics: { warscrollName: 'Custom', warscrollSubtype: 'on mount' },
  weapons: { meleeWeaponStats: [{ name: 'Blade', atk: 'D3', isBattleDamaged: true, isOverride: true, override: [{ toHit: true }] }], rangedWeaponStats: [] },
  abilities: { abilities: [{ name: 'Broken blade', isBattleDamaged: true, effect_desc: 'Use the second profile.' }] }, keywords: { keywordAbilities: ['Hero'] } });`);
assert.equal(ruleApp.run('creatorImport.name'), 'Custom on mount');
assert.equal(ruleApp.run('creatorImport.type'), 'Hero');
assert.equal(ruleApp.run('creatorImport.profileEdits.melee[0].at(-1).ability'), 'Broken blade');
assert.equal(ruleApp.run('creatorImport.profileEdits.melee[0].at(-1).conditional.join()'), '1');
assert.match(app.run('warbands()'), /Dagna Emberhand[\s\S]*Flintguard[\s\S]*The Oathkeepers/);
assert.match(normalCards, /Dagna Emberhand[\s\S]*Flintguard[\s\S]*The Oathkeepers/);
assert.deepEqual(JSON.parse(app.run(`JSON.stringify(Ledger.sortedUnits([
  {name:'Alpha',type:'Cavalry'}, {name:'Zora',type:'Hero'}, {name:'beta',type:'Hero'}, {name:'Amber',type:'Infantry'}
]).map(unit=>unit.name))`)), ['beta', 'Zora', 'Amber', 'Alpha']);

app.run(`activeArmy().faction = 'Khazalite Holds';
  const checkedUnit = activeArmy().units[0];
  checkedUnit.warscroll = 'Auric Runemaster';
  checkedUnit.profileEdits = { abilities: [
    { name: 'MASTER OF THE RUNES', kind: 'Ability', timing: '', effect: '' },
    { name: 'Test Path upgrade', kind: 'Path upgrade', timing: 'Combat Phase', effect: '<example>' },
  ] };`);
const customCards = app.run('warbandDatacards(CampaignStore.data.campaign, activeArmy(), CampaignStore.data.battles)');
assert.match(customCards, /MASTER OF THE RUNES/);
assert.match(customCards, /Your Hero Phase/);
assert.match(customCards, /Test Path upgrade/);
assert.match(customCards, /&lt;example&gt;/);
assert.doesNotMatch(customCards, /<example>/);
assert.equal(app.run('unitCatalogueEntry(activeArmy(), checkedUnit).name'), 'Auric Runemaster');
assert.deepEqual(JSON.parse(app.run('JSON.stringify(Ledger.unitTypes)')), ['Hero', 'Infantry', 'Cavalry', 'War Machine', 'Monster', 'Terrain', 'Other', 'Manifestation']);
assert.equal(app.run('BattleCatalogueData.entries.every(entry => Ledger.unitTypes.includes(entry.category))'), true);
assert.equal(app.run('WahapediaCatalogueData.entries.every(entry => Ledger.unitTypes.includes(entry.category))'), true);
assert.equal(app.run(`BattleCatalogue.find('Khazalite Holds', 'Oathkeeper Cannon').category`), 'War Machine');
assert.match(app.run('profileEditorFields(true)'), /Add Path upgrade/);
assert.match(customCards, /<h3>Keywords<\/h3>[\s\S]*?<li>HERO<\/li>/);
assert.match(app.run(`profileContent(BattleCatalogue.find('Slaves to Darkness', 'Legion of the First Prince Bloodletters').profile)`), /<li>LEGION OF THE FIRST PRINCE<\/li>/);
assert.equal(app.run(`(() => {
  const base = Ledger.profileDefaults({ keywords: ['HERO'] });
  return Ledger.normalizeProfileEdits(Ledger.profileChanges(base, { ...base })) === null;
})()`), true);
assert.equal(app.run(`(() => {
  const hero = { ...checkedUnit, warscroll: 'Anvil of Apotheosis - Veteran', profileEdits: Ledger.normalizeProfileEdits({ keywords: ['  HERO  ', 'WARD (5+)', 'HERO'] }) };
  return unitProfile(activeArmy(), hero).keywords.join(', ');
})()`), 'HERO, WARD (5+)');
assert.doesNotMatch(app.run(`profileContent(unitProfile(activeArmy(), { ...checkedUnit, profileEdits: Ledger.normalizeProfileEdits({ keywords: [] }) }, unitCatalogueEntry(activeArmy(), checkedUnit)))`), /<h3>Keywords<\/h3>/);
assert.match(app.run(`textPicker('Warscroll','warscroll','Custom <hero>')`), /value="Custom &lt;hero&gt;"[\s\S]*role="combobox"/);
assert.match(app.run(`textPicker('Faction','faction','',{required:true})`), /name="faction"[\s\S]*required[\s\S]*id="faction-options"/);
assert.equal(app.run(`textPickerChoices(BattleCatalogue.list('Khazalite Holds'), 'rune master')[0].name`), 'Auric Runemaster');
assert.equal(app.run(`textPickerChoices(BattleCatalogue.list('Khazalite Holds'), 'Auric Runemaster').some(choice => choice.custom)`), false);
assert.equal(app.run(`textPickerChoices([{name:'Khazalite Holds'}], ' My custom faction ').at(-1).name`), 'My custom faction');
app.run('viewWarbandDatacards(activeArmy(), checkedUnit)');
assert.match(app.elements.get('#dialog').innerHTML, /Test Path upgrade/);
app.run(`checkedUnit.type = 'Terrain'; viewWarbandDatacards(activeArmy(), checkedUnit);`);
assert.match(app.elements.get('#dialog').innerHTML, /class="dc-unit-type">Terrain(?: · [^<]+)?<\/span>/);

app.run(`
  checkedUnit.points = 120;
  checkedUnit.size = 5;
  const baseRosterPoints = Ledger.points(activeArmy());
  checkedUnit.reinforced = true;
`);
assert.equal(app.run('Ledger.unitPoints(checkedUnit)'), 240);
assert.equal(app.run('Ledger.unitSize(checkedUnit)'), 10);
assert.equal(app.run('Ledger.points(activeArmy()) - baseRosterPoints'), 120);
assert.match(app.run('unitCard(activeArmy(), checkedUnit)'), /Reinforced[\s\S]*240 pts[\s\S]*10<\/strong> models/);
const reinforcedCards = app.run('warbandDatacards(CampaignStore.data.campaign, activeArmy(), CampaignStore.data.battles)');
assert.match(reinforcedCards, /Reinforced[\s\S]*Points<\/dt><dd>240<\/dd>[\s\S]*Models<\/dt><dd>10<\/dd>/);
assert.deepEqual(JSON.parse(app.run(`JSON.stringify(Ledger.normalize(CampaignStore.data).armies[0].units[0])`)),
  JSON.parse(app.run('JSON.stringify(checkedUnit)')));
app.run('checkedUnit.reinforced = false');
assert.equal(app.run('Ledger.points(activeArmy()) - baseRosterPoints'), 0);
assert.equal(app.run('Ledger.unitSize(checkedUnit)'), 5);

assert.match(app.run('warbands()'), /Add Anvil hero/);
const newAnvilFields = app.run('anvilFields()');
assert.match(newAnvilFields, /name="anvil-limit" value=""/);
assert.match(newAnvilFields, /id="anvil-choices"><\/div>/);
assert.match(newAnvilFields, /^<details[^>]*>\s*<summary>Anvil of Apotheosis<\/summary>/);
assert.match(app.run('unitUpgradeFields()'), /^<details[^>]*><summary>Upgrades<\/summary>/);
const upgradedUnit = { id: 'upgraded', name: 'Test Hero', type: 'Hero', status: 'Active', points: 120, reinforced: true, upgrades: [
  { type: 'Hero Trait', name: 'Battle Wisdom', cost: 25, description: 'Example rule' },
  { type: 'Enhancement', name: 'Banner', cost: 0, description: '' },
] };
app.context.upgradeFixture = upgradedUnit;
assert.equal(app.run('Ledger.unitPoints(upgradeFixture)'), 265);
assert.equal(app.run("Ledger.points({ units: [upgradeFixture, { ...upgradeFixture, status: 'Retired' }] })"), 265);
assert.match(app.run('unitCard(activeArmy(), upgradeFixture)'), /265 pts/);
assert.deepEqual(JSON.parse(app.run(`
  const upgradedCampaign = Ledger.normalize(fixture);
  upgradedCampaign.armies[0].units.push(upgradeFixture);
  JSON.stringify(Ledger.normalize(upgradedCampaign).armies[0].units.at(-1).upgrades);
`)), upgradedUnit.upgrades);
const stageLabels = ['Archetype', 'Origin', 'Flaw', 'Battle Mount', 'Battle Mount Upgrades', 'Other Upgrades'];
const stageField = app.run(`anvilStageField('anvil-choice-1-stage')`);
assert.deepEqual([...stageField.matchAll(/<option value="([^"]+)"(?: selected)?>/g)].map(match => match[1]), stageLabels);
assert.match(stageField, /<option value="" selected disabled>Choose A Stage<\/option>/);
assert.match(app.run(`anvilStageField('anvil-choice-1-stage', 'battle mount')`), /<option value="Battle Mount" selected>/);
assert.match(app.run(`anvilStageField('anvil-choice-1-stage','Legacy & stage')`), /<option value="Legacy &amp; stage" selected disabled>/);
const anvilPresets = [
  ['Anvil of Apotheosis - Novice', { limit: 10, points: 150 }],
  ['Anvil of Apotheosis - Veteran', { limit: 30, points: 250 }],
  ['Anvil of Apotheosis - Lord', { limit: 50, points: 350 }],
];
assert.deepEqual(JSON.parse(app.run('JSON.stringify([...anvilWarscrolls])')), anvilPresets);
assert.deepEqual([...app.run('anvilWarscrollField()').matchAll(/<option value="([^"]+)">/g)].map(match => match[1]), anvilPresets.map(([name]) => name));
assert.match(app.run(`anvilWarscrollField('Previous custom hero')`), /<option value="Previous custom hero" selected disabled>/);
app.run(`checkedUnit.type = 'Hero';
  checkedUnit.anvil = Ledger.normalizeAnvil({ limit: 20, rules: 'Campaign variant', choices: [
    { stage: 'Origin', name: 'Stone-born', cost: 4, notes: 'Original origin' },
    { stage: 'Flaw', name: 'Oathbound', cost: -2 },
  ] });`);
assert.equal(app.run('Ledger.destinySpent(checkedUnit.anvil)'), 2);
assert.equal(app.run('Ledger.unitPoints(checkedUnit)'), 120);
assert.match(app.run('anvilSummary(checkedUnit.anvil)'), /2 \/ 20 Destiny Points spent · 18 remaining/);
app.run('viewWarbandDatacards(activeArmy(), checkedUnit)');
for (const card of [
  app.elements.get('#dialog').innerHTML,
  app.run('battleViewUnitCards(activeArmy(), [checkedUnit], CampaignStore.data.battles).join("")'),
  app.run('warbandDatacards(CampaignStore.data.campaign, activeArmy(), CampaignStore.data.battles)'),
]) {
  assert.match(card, /Anvil of Apotheosis/);
  assert.doesNotMatch(card, /Stone-born|Oathbound|Original origin/);
}
assert.equal(app.run('JSON.stringify(Ledger.normalize(CampaignStore.data).armies[0].units[0].anvil)'), app.run('JSON.stringify(checkedUnit.anvil)'));
app.run(`checkedUnit.warscroll = 'Anvil of Apotheosis - Veteran'; checkedUnit.points = 260; checkedUnit.anvil.limit = 32;`);
assert.deepEqual(JSON.parse(app.run(`JSON.stringify((() => {
  const hero = Ledger.normalize(CampaignStore.data).armies[0].units[0];
  return [hero.warscroll, hero.points, hero.anvil.limit];
})())`)), ['Anvil of Apotheosis - Veteran', 260, 32]);
assert.equal(app.run('Ledger.normalizeAnvil({ limit: "" }).limit'), null);

app.run(`BattleCatalogue.rules = () => ({
  battleTraits: [{ name: 'Faction trait', timing: 'Passive', declare: '', effect: 'Faction effect' }],
  battleFormations: [{ name: 'Test formation', abilities: [{ name: 'Formation trait', timing: 'Combat', declare: 'Pick a unit', effect: 'Formation effect' }] }],
  lores: { spell: [{ name: 'Test spell lore', kind: 'spell', points: 0, entries: [{ name: 'Test spell', value: '7', declare: 'Pick a caster', effect: 'Spell effect' }] }], prayer: [] },
});`);
const importedRules = JSON.parse(app.run(`JSON.stringify(importedWarbandRules('Test faction', 'Test formation'))`));
assert.deepEqual(importedRules.battleTraits.map(trait => trait.name), ['Faction trait', 'Formation trait']);
assert.deepEqual(importedRules.lores.map(lore => [lore.kind, lore.name, lore.entries[0].value]), [['spell', 'Test spell lore', '7']]);

// Exercise the reference picker through its events and save callbacks, including
// customization and a second import into a lore that already contains edits.
const importEditor = boot();
importEditor.run(`
  const referenceRules = {
    battleTraits: [{ name: 'Imported trait', timing: 'Passive', effect: 'Original trait' }],
    battleFormations: [{ name: 'Imported formation', abilities: [{ name: 'Formation ability', timing: 'Combat', effect: 'Formation effect' }] }],
    lores: { spell: [{ name: 'Imported lore', kind: 'spell', points: 20, entries: [
      { name: 'Imported spell', value: '6', declare: 'Choose a caster', effect: 'Original spell' },
      { name: 'Second spell', value: '7', effect: 'Second effect' },
    ] }] },
  };
  BattleCatalogue.rules = () => referenceRules;
  BattleCatalogue.lores = (faction, kind) => referenceRules.lores[kind] || [];
  globalThis.Event = class { constructor(type) { this.type = type; } };
  const controls = Object.fromEntries(['name', 'timing', 'value', 'declare', 'effect', 'points', 'importedChoice'].map(key => [key, {
    value: '', handlers: {}, addEventListener(type, callback) { this.handlers[type] = callback; },
  }]));
  const applyReference = { handlers: {}, addEventListener(type, callback) { this.handlers[type] = callback; } };
  const editorStatus = {};
  const editorForm = { elements: controls, querySelectorAll() { return []; }, dispatchEvent() {}, querySelector(selector) {
    return selector === '#apply-imported-choice' ? applyReference : editorStatus;
  } };
  dialog.querySelector = selector => selector === '#editor-form' ? editorForm : { focus() {} };
  function useReference(index) {
    controls.importedChoice.value = String(index);
    controls.importedChoice.handlers.change();
    applyReference.handlers.click();
  }
  battleTraitForm(activeArmy());
  useReference(0);
  controls.effect.value = 'Customized trait';
  dialogEditor()({ name: controls.name.value, timing: controls.timing.value, declare: controls.declare.value, effect: controls.effect.value });
`);
assert.equal(importEditor.run('activeArmy().battleTraits.at(-1).effect'), 'Customized trait');
assert.equal(importEditor.run('referenceRules.battleTraits[0].effect'), 'Original trait');
importEditor.run(`
  loreForm(activeArmy(), 'spell');
  useReference(0);
  if (!editorStatus.innerHTML.includes('Second spell')) throw new Error('Reference entries are missing from the lore dialog');
  dialogEditor()({ name: 'My customized lore', points: '25', 'add-entry-0': 'on' });
  const myLore = activeArmy().lores.at(-1);
  if (myLore.entries.length !== 1) throw new Error('An unchecked spell was imported');
  myLore.entries[0].effect = 'Keep my spell edit';
  loreForm(activeArmy(), 'spell', myLore);
  useReference(0);
  dialogEditor()({ name: myLore.name, points: '25', 'keep-entry-0': 'on', 'add-entry-1': 'on' });
`);
assert.equal(importEditor.run('myLore.entries.length'), 2);
assert.equal(importEditor.run('myLore.entries[0].effect'), 'Keep my spell edit');
assert.equal(importEditor.run('referenceRules.lores.spell[0].entries[0].effect'), 'Original spell');
importEditor.run(`
  loreEntryForm(myLore, myLore.entries[1]);
  useReference(0);
  dialogEditor()({ name: 'Custom spell name', value: '8', declare: controls.declare.value, effect: 'Custom spell effect' });
`);
assert.equal(importEditor.run('myLore.entries[1].value'), '8');
assert.equal(importEditor.run('myLore.entries[1].name'), 'Custom spell name');
assert.equal(importEditor.run('Ledger.normalize(CampaignStore.data).armies[0].lores.at(-1).entries[0].effect'), 'Keep my spell edit');
importEditor.run(`
  loreForm(activeArmy(), 'spell', myLore);
  dialogEditor()({ name: myLore.name, points: '25', 'keep-entry-0': 'on', customName: 'Path spell', customEffect: 'A homebrew spell' });
`);
assert.deepEqual(JSON.parse(importEditor.run('JSON.stringify(enabledLoreEntries(myLore).map(entry => entry.name))')), ['Imported spell', 'Path spell']);
assert.equal(importEditor.run('myLore.entries[1].enabled'), false);
importEditor.run("loreForm(activeArmy(), 'spell', myLore)");
assert.match(importEditor.elements.get('#dialog').innerHTML, /name="keep-entry-0" checked[\s\S]*name="keep-entry-2" checked[\s\S]*name="keep-entry-1">/);

const manifestationApp = boot();
assert.doesNotMatch(manifestationApp.run('battleTraitsSection(activeArmy())'), /Import faction rules/);
assert.match(manifestationApp.run('warbandImportFields("Khazalite Holds")'), /Manifestation Lore to import/);
assert.equal(manifestationApp.run('BattleCatalogue.factions.includes("Endless Spells")'), false);
manifestationApp.run(`
  const shared = BattleCatalogue.lores('Khazalite Holds', 'manifestation');
  const sharedIndex = shared.findIndex(lore => lore.name === 'Morbid Conjuration');
  const privateIndex = shared.findIndex(lore => lore.name === 'Magmic Invocations');
  if (sharedIndex < 0 || privateIndex < 0) throw new Error('Missing shared or faction manifestation lores');
  const manifestationArmy = activeArmy();
  const manifestationSettings = { includeFactionRules: 'on', 'import-manifestation': String(sharedIndex), includeManifestationUnits: 'on', 'import-manifestation-entry-0': 'on' };
  // Emulate an older warband with no optional collections.
  delete manifestationArmy.battleTraits;
  delete manifestationArmy.lores;
  applyWarbandImport(manifestationArmy, manifestationSettings);
  if (manifestationArmy.lores[0].entries.length !== 1 || manifestationArmy.units.filter(unit => unit.type === 'Manifestation').length !== 1) throw new Error('An unchecked manifestation was imported');
  manifestationArmy.battleTraits[0].effect = 'Keep trait customization';
  manifestationArmy.lores[0].entries[0].effect = 'Keep summon customization';
  const counts = [manifestationArmy.battleTraits.length, manifestationArmy.lores.length, manifestationArmy.units.length];
  applyWarbandImport(manifestationArmy, manifestationSettings);
  if (JSON.stringify(counts) !== JSON.stringify([manifestationArmy.battleTraits.length, manifestationArmy.lores.length, manifestationArmy.units.length])) throw new Error('Repeated import created duplicate records');
  const selectAll = index => Object.fromEntries(shared[index].entries.map((_, entry) => ['import-manifestation-entry-' + entry, 'on']));
  applyWarbandImport(manifestationArmy, { ...manifestationSettings, ...selectAll(sharedIndex) });
  applyWarbandImport(manifestationArmy, { 'import-manifestation': String(privateIndex), includeManifestationUnits: 'on', ...selectAll(privateIndex) });
`);
assert.equal(manifestationApp.run('manifestationArmy.battleTraits[0].effect'), 'Keep trait customization');
assert.equal(manifestationApp.run('manifestationArmy.lores[0].entries[0].effect'), 'Keep summon customization');
assert.equal(manifestationApp.run('manifestationArmy.lores.length'), 2);
assert.equal(manifestationApp.run('manifestationArmy.units.filter(unit => unit.type === "Manifestation").length'), 7);
assert.ok(manifestationApp.run('catalogueProfile(unitCatalogueEntry(manifestationArmy, manifestationArmy.units.find(unit => unit.warscroll === "Purple Sun of Shyish")))?.health'));
assert.ok(manifestationApp.run('catalogueProfile(unitCatalogueEntry(manifestationArmy, manifestationArmy.units.find(unit => unit.warscroll === "Runic Fyrewall")))?.health'));
assert.equal(manifestationApp.run('Ledger.normalize(CampaignStore.data).armies[0].lores[0].entries[0].effect'), 'Keep summon customization');
assert.match(manifestationApp.run('warbandDatacards(CampaignStore.data.campaign, manifestationArmy, CampaignStore.data.battles)'), /Purple Sun of Shyish/);

manifestationApp.run(`
  const summonLore = manifestationArmy.lores[0];
  const summonEntry = summonLore.entries.find(entry => entry.manifestationWarscroll === 'Purple Sun of Shyish');
  const summonUnit = manifestationArmy.units.find(unit => unit.warscroll === 'Purple Sun of Shyish');
  const summonRef = JSON.stringify([summonLore.id, summonEntry.id]);
  delete summonEntry.manifestationWarscroll;
  actions['remove-lore-entry'](summonRef);
`);
assert.match(manifestationApp.elements.get('#dialog').innerHTML, /Delete manifestation\?[\s\S]*name="remove-unit-0"> Remove Purple Sun of Shyish from the roster too/);
manifestationApp.run(`
  dialogEditor()({});
  if (!manifestationArmy.units.includes(summonUnit)) throw new Error('Unchecked roster removal deleted a unit');
  const spellLore = { id: Ledger.id(), kind: 'spell', name: 'Linked spells', points: 0,
    entries: [{ ...summonEntry, name: 'Renamed summoning spell', manifestationWarscroll: summonUnit.warscroll }] };
  manifestationArmy.lores.push(spellLore);
  const award = { id: Ledger.id(), armyId: manifestationArmy.id, unitId: summonUnit.id, unitName: 'Old name' };
  CampaignStore.data.battles[0].awards.push(award);
  manifestationArmy.battleView.push({ id: summonUnit.id });
  actions['remove-lore-entry'](JSON.stringify([spellLore.id, spellLore.entries[0].id]));
`);
assert.match(manifestationApp.elements.get('#dialog').innerHTML, /Delete spell\?[\s\S]*Remove Purple Sun of Shyish from the roster too/);
manifestationApp.run(`dialogEditor()({ 'remove-unit-0': 'on' });`);
assert.equal(manifestationApp.run('manifestationArmy.units.includes(summonUnit)'), false);
assert.equal(manifestationApp.run('manifestationArmy.battleView.some(row => row.id === summonUnit.id)'), false);
assert.equal(manifestationApp.run('award.unitName'), 'Purple Sun of Shyish');
manifestationApp.run(`
  const privateLore = manifestationArmy.lores[1];
  const wallIndex = privateLore.entries.findIndex(entry => entry.manifestationWarscroll === 'Runic Fyrewall');
  const wall = manifestationArmy.units.find(unit => unit.warscroll === 'Runic Fyrewall');
  const keepOtherEntries = Object.fromEntries(privateLore.entries.flatMap((_, index) => index === wallIndex ? [] : [['keep-entry-' + index, 'on']]));
  loreForm(manifestationArmy, privateLore.kind, privateLore);
  dialogEditor()({ name: privateLore.name, points: '0', ...keepOtherEntries, ['remove-unit-' + wallIndex]: 'on' });
  actions['remove-lore'](privateLore.id);
`);
assert.equal(manifestationApp.run('manifestationArmy.units.includes(wall)'), false);
assert.match(manifestationApp.elements.get('#dialog').innerHTML, /Delete lore\?[\s\S]*from the roster too/);

assert.equal(manifestationApp.run(`optionTitle('THORGRIM’S BEARD! mixed CASE')`), 'Thorgrim’s Beard! Mixed Case');
assert.match(manifestationApp.run(`select('Test', 'test', [['RAW_ID', 'ALL CAPS mixed']], 'RAW_ID')`), /value="RAW_ID" selected>All Caps Mixed/);
manifestationApp.run(`
  const armyGroup = traitRulesets(manifestationArmy).find(group => group.name === 'Lofnir Drothkeepers');
  if (!armyGroup) throw new Error('Missing Army of Renown traits');
  importTraitList(manifestationArmy, armyGroup.id);
  const importedArmyTrait = manifestationArmy.battleTraits.find(trait => trait.ruleset === armyGroup.id);
  importedArmyTrait.effect = 'Custom Army of Renown effect';
  if (importTraitList(manifestationArmy, armyGroup.id) !== 0) throw new Error('Repeated full-list import created duplicates');
`);
assert.equal(manifestationApp.run('importedArmyTrait.effect'), 'Custom Army of Renown effect');
assert.match(manifestationApp.run('battleTraitsSection(manifestationArmy)'), /Standard Faction[\s\S]*Lofnir Drothkeepers/);
assert.equal(manifestationApp.run('Ledger.normalize(CampaignStore.data).armies[0].battleTraits.find(trait => trait.id === importedArmyTrait.id).ruleset'), 'lofnir-drothkeepers');

const deletion = boot();
deletion.run(`
  CampaignStore.data.entries.push({ id: 'shared-note', armyId: '', title: 'Shared', body: 'Keep', date: '2026-11-20' });
  CampaignStore.data.battles[0].awards.push({ id: 'survivor-award', armyId: 'veil', unitId: 'marshal', delta: 3, scars: 2 });
  actions['remove-warband']();
`);
assert.match(deletion.elements.get('#dialog').innerHTML, /Permanently removes[\s\S]*Remove warband/);
assert.equal(deletion.run('CampaignStore.data.armies.length'), 2, 'Opening confirmation must not delete');
deletion.run('dialogEditor()()');
assert.equal(deletion.run('activeArmy().id'), 'veil');
assert.equal(deletion.run('viewedArmy().id'), 'veil');
assert.equal(deletion.run('CampaignStore.data.battles.length'), 2);
assert.equal(deletion.run('CampaignStore.data.battles[0].result'), 'Defeat');
assert.equal(deletion.run('CampaignStore.data.battles[0].delta'), 2);
assert.equal(deletion.run('CampaignStore.data.battles[0].opponent'), 'Forge of the Sunset');
assert.equal(deletion.run('CampaignStore.data.battles[0].awards[0].armyId'), 'veil');
assert.equal(deletion.run('CampaignStore.data.entries[0].id'), 'shared-note');
deletion.run(`actions['remove-warband'](); dialogEditor()();`);
assert.equal(deletion.run('CampaignStore.data.armies.length'), 0);
assert.equal(deletion.run('CampaignStore.data.activeWarbandId'), '');
assert.match(deletion.run('warbands()'), /No warbands yet/);
const opponentDeletion = boot();
opponentDeletion.run(`selectWarband('veil'); actions['remove-warband'](); dialogEditor()();`);
assert.equal(opponentDeletion.run('activeArmy().id'), 'forge');
assert.equal(opponentDeletion.run('CampaignStore.data.battles.length'), 3);
assert.equal(opponentDeletion.run('CampaignStore.data.battles[0].result'), 'Victory');
assert.equal(opponentDeletion.run('CampaignStore.data.battles[0].opponentArmyId'), '');
assert.equal(opponentDeletion.run('CampaignStore.data.battles[0].delta'), 4);
assert.equal(opponentDeletion.run('Ledger.normalize(CampaignStore.data).armies.length'), 1);

const legacy = JSON.parse(app.run('JSON.stringify(Ledger.normalize(fixture))'));
legacy.version = 1;
legacy.campaign.name = 'Migration example';
delete legacy.armies[0].units[0].profileEdits;
delete legacy.armies[0].units[0].reinforced;
legacy.armies[0].units[0].type = 'Artillery';
legacy.armies[0].units[1].type = 'Beast';
legacy.armies[0].units[2].type = 'Construct';
const saved = new Map([['ptg_campaign_ledger_v1', JSON.stringify(legacy)]]);
const migrated = boot({ saved });
assert.equal(migrated.run('CampaignStore.data.campaign.name'), legacy.campaign.name);
assert.equal(JSON.parse(saved.get(key)).campaigns[0].data.version, 3);
const uuidV4 = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
assert.match(JSON.parse(saved.get(key)).campaigns[0].id, uuidV4);
assert.equal(migrated.run('activeArmy().units[0].reinforced'), false);
assert.deepEqual(JSON.parse(migrated.run('JSON.stringify(activeArmy().units.map(unit => unit.type))')), ['War Machine', 'Other', 'Other']);

const oldCampaignList = new Map([[key, JSON.stringify({ campaigns: [
  { id: 'abc-def', data: fixture }, { id: 'legacy', data: legacy },
] })]]);
const oldCampaignSelection = new Map([['ptg_selected_campaign', 'legacy']]);
const rekeyed = boot({ saved: oldCampaignList, session: oldCampaignSelection });
const [replaced, updated] = JSON.parse(oldCampaignList.get(key)).campaigns;
assert.match(replaced.id, uuidV4);
assert.match(updated.id, uuidV4);
assert.equal(oldCampaignSelection.get('ptg_selected_campaign'), updated.id);
assert.equal(rekeyed.run('CampaignStore.data.campaign.name'), legacy.campaign.name);
assert.equal(boot({ saved: oldCampaignList, session: oldCampaignSelection }).run('CampaignStore.data.campaign.name'), legacy.campaign.name);

const external = JSON.parse(saved.get(key));
external.campaigns[0].data.campaign.name = 'Edited in another tab';
saved.set(key, JSON.stringify(external));
migrated.events.get('storage')({ key, newValue: saved.get(key) });
assert.equal(migrated.run('CampaignStore.data.campaign.name'), external.campaigns[0].data.campaign.name);
external.campaigns[0].data.activeWarbandId = 'veil';
saved.set(key, JSON.stringify(external));
assert.equal(migrated.run('CampaignStore.save()'), false);
assert.equal(migrated.run('CampaignStore.conflict'), true);
assert.equal(JSON.parse(saved.get(key)).campaigns[0].data.activeWarbandId, 'veil');

await import('./check-army-import.mjs');
console.log('Campaign Ledger checks passed: assets, first-run setup, routes, editors, battle aftermath, datacards, and backup compatibility.');
