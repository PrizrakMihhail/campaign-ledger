import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createContext, runInContext } from 'node:vm';
import { deflateRawSync } from 'node:zlib';

const context = createContext({ Blob, TextDecoder, DecompressionStream });
for (const path of ['data/battle-catalogue-data.js', 'data/wahapedia-catalogue-data.js', 'domain/campaign-addons.js', 'domain/ledger.js',
  'domain/battle-catalogue.js', 'domain/unit-profiles.js', 'domain/army-import.js', 'ui/components.js',
  'features/arcane-tome.js', 'features/warbands.js', 'features/army-import.js']) {
  const script = await readFile(new URL(`../dist/${path}`, import.meta.url), 'utf8');
  runInContext(script, context, { filename: path });
}
const run = source => runInContext(source, context);
const parse = source => run(`ArmyImport.open(${JSON.stringify(source)})`);
const prepare = army => {
  context.input = army;
  return run('ArmyImport.prepare(input)');
};
const total = draft => draft.units.reduce((sum, unit) => sum + unit.points * (unit.reinforced ? 2 : 1)
  + unit.options.reduce((cost, option) => cost + option.cost, 0), draft.lores.reduce((sum, lore) => sum + lore.points, 0));

const official = parse(`Into the Gnarlwood 1,000/2,000 pts
Sylvaneth
Lords of the Clan
General's Handbook 2026-27
Drops: 1
Spell Lore - Lore of the Deepwood
Battle Tactic Cards: Blazing Onslaught, Legend of the Parch
General's Regiment
The Green Queen: Alarielle the Everqueen (620)
• General
Kurnoth Hunters with Greatswords (320)
• Reinforced
• Campaign option - (10) Points
Custom Grove Guard (60)
Faction Terrain
Awakened Wyldwood
Created with Warhammer Age of Sigmar: The App
App: 1.39.0 | Data: 488`);
const officialDraft = prepare(official);
assert.equal(official.source, 'aos');
assert.equal(official.expected, 1000);
assert.equal(officialDraft.units.length, 4);
assert.equal(officialDraft.units[0].name, 'The Green Queen');
assert.equal(officialDraft.units[0].entry.name, 'Alarielle the Everqueen');
assert.equal(officialDraft.units[0].general, true);
assert.equal(officialDraft.units[1].reinforced, true);
assert.equal(officialDraft.units[1].points, 155);
assert.equal(officialDraft.units[2].entry, undefined);
assert.equal(officialDraft.units[3].type, 'Terrain');
assert.equal(total(officialDraft), 1000);

const recruit = parse(`## City watch (590 points) - ✦ General's Handbook 2026-27
Cities of Sigmar
Fortress-city Defenders
Auxiliaries: 1
Drops: 2
Battle Tactic Cards - Standard
• An example tactic
General's Regiment
Freeguild Marshal and Relic Envoy (130)
• General
Freeguild Steelhelms (100)
• 1x Champion
Freeguild Steelhelms (100)
Regiments of Renown
Gift of the Wood (250)
Alarielle the Everqueen
Auxiliary
Custom Wardens (0)
• Scouting Plan - (10) Points
Created with New Recruit
Data Version: v50`);
const recruitDraft = prepare(recruit);
assert.equal(recruit.source, 'newrecruit');
assert.equal(recruitDraft.units.length, 5);
assert.equal(recruitDraft.units[1].name, recruitDraft.units[2].name);
assert.equal(recruitDraft.units[3].entry.faction, 'Sylvaneth');
assert.equal(recruitDraft.units[3].options[0].name, 'Gift of the Wood');
assert.equal(recruitDraft.units[4].options[0].cost, 10);
assert.equal(total(recruitDraft), 590);

const json = parse(JSON.stringify({
  roster: {
    name: 'JSON City watch', costs: { cost: { name: 'pts', value: 350 } },
    forces: { force: {
      name: 'Cities of Sigmar', catalogueName: 'Order - Cities of Sigmar',
      forces: [{ name: "General's Regiment", selections: [
        { name: 'Freeguild Marshal and Relic Envoy', customName: 'Captain Sera', type: 'unit', number: 1,
          costs: [{ name: 'pts', value: 130 }], selections: [{ name: 'General', type: 'upgrade', number: 1 }] },
        { name: 'Freeguild Steelhelms', type: 'unit', number: 2,
          costs: [{ name: 'pts', value: 200 }], selections: [
            { name: 'Freeguild Steelhelms', type: 'model', number: 20 },
            { name: 'Paid Upgrade', type: 'upgrade', number: 2, costs: [{ name: 'pts', value: 20 }] },
          ] },
      ] }],
    } },
  },
}));
const jsonDraft = prepare(json);
assert.equal(jsonDraft.units.length, 3);
assert.equal(jsonDraft.units[0].name, 'Captain Sera');
assert.equal(jsonDraft.units[0].general, true);
assert.equal(jsonDraft.units[1].size, 10);
assert.equal(jsonDraft.units[1].options[0].cost, 10);
assert.equal(jsonDraft.units[2].options[0].cost, 10);
assert.equal(total(jsonDraft), 350);
assert.throws(() => parse('This does not look like a list.'), /army export/);
assert.throws(() => parse('Fake roster 500\/500 pts\nSylvaneth\nLords of the Clan'), /did not contain any army units/);
assert.throws(() => parse(JSON.stringify({ roster: { name: 'Other game', gameSystemName: 'Warhammer 40,000', forces: [{ name: 'Imperium' }] } })), /Warhammer Age of Sigmar/);

context.input = official;
run(`
  const CampaignStore = { data: Ledger.blank() };
  let viewedArmyId = '';
  let reviewMarkup;
  let reviewSubmit;
  const review = ArmyImport.prepare(input);
  const reviewValues = { name: input.name, faction: input.faction, formation: input.formation, color: '#123456', factionRules: 'on' };
  review.units.forEach((unit, index) => {
    reviewValues['name-' + index] = unit.name;
    reviewValues['type-' + index] = unit.type;
    reviewValues['points-' + index] = String(unit.points);
    reviewValues['models-' + index] = String(unit.size || '');
    reviewValues['reinforced-' + index] = unit.reinforced ? 'on' : '';
  });
  const totalLabel = {};
  const confirmation = { querySelector: () => ({}) };
  const editorForm = { addEventListener() {}, querySelector: selector => selector === '#army-import-total' ? totalLabel : confirmation };
  const dialog = { querySelector: () => editorForm };
  const FormData = function () { return Object.entries(reviewValues); };
  function formDialog(title, fields, submit) {
    reviewMarkup = fields;
    reviewSubmit = submit;
  }
  reviewArmyImport(CampaignStore.data, input);
`);
assert.match(run('reviewMarkup'), /Custom unit/);
assert.equal(run('CampaignStore.data.armies.length'), 0);
assert.equal(run('confirmation.hidden'), true);
assert.throws(() => run("reviewValues['points-0'] = Number(reviewValues['points-0']) + 5; reviewSubmit(reviewValues)"), /confirm the revised total/);
assert.equal(run('CampaignStore.data.armies.length'), 0, 'A rejected review must never create a partial army');
run("reviewValues.acceptTotal = 'on'; reviewSubmit(reviewValues)");
assert.equal(run('CampaignStore.data.armies.length'), 1);
assert.equal(run('CampaignStore.data.activeWarbandId === CampaignStore.data.armies[0].id'), true);
assert.equal(run('Ledger.points(CampaignStore.data.armies[0], [])'), 1005);
assert.equal(run('Ledger.warlord(CampaignStore.data.armies[0]).name'), 'The Green Queen');

const ros = '<roster name="Zip fixture"/>';
const filename = Buffer.from('Zip fixture.ros');
const compressed = deflateRawSync(ros);
const local = Buffer.alloc(30);
local.writeUInt32LE(0x04034b50);
local.writeUInt16LE(filename.length, 26);
const central = Buffer.alloc(46);
central.writeUInt32LE(0x02014b50);
central.writeUInt16LE(8, 10);
central.writeUInt32LE(compressed.length, 20);
central.writeUInt32LE(Buffer.byteLength(ros), 24);
central.writeUInt16LE(filename.length, 28);
const end = Buffer.alloc(22);
end.writeUInt32LE(0x06054b50);
end.writeUInt16LE(1, 10);
end.writeUInt32LE(local.length + filename.length + compressed.length, 16);
const archive = new Blob([local, filename, compressed, central, filename, end]);
context.file = { name: 'Zip fixture.rosz', size: archive.size, arrayBuffer: () => archive.arrayBuffer() };
assert.equal(await run('importArmyFile(file)'), ros);
context.file = { name: 'Broken.rosz', size: 3, arrayBuffer: async () => new ArrayBuffer(3) };
await assert.rejects(run('importArmyFile(file)'), /archive could not be read/);

console.log('Army imports passed for official AoS text, New Recruit text and JSON, ROSZ decompression, and reviewed roster creation.');
