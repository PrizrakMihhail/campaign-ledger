'use strict';

const warscrollFileFormat = 'ptg-warscroll';
const warscrollText = value => typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';

function warscrollFile(warband, unit) {
  const entry = unitCatalogueEntry(warband, unit);
  const profile = Ledger.profileDefaults(unitProfile(warband, unit, entry));
  return { format: warscrollFileFormat, version: 1, unit: {
    name: Ledger.unitName(unit), warscroll: unit.warscroll, type: unitRosterType(warband, unit, entry),
    points: unit.points, size: unit.size ?? entry?.size ?? null, reinforced: unit.reinforced,
    anvil: unit.anvil, upgrades: unit.upgrades, enhancements: unit.enhancements,
    profileEdits: { ...profile, abilityDetailsVersion: 2 },
  } };
}

function exportWarscroll(id) {
  const warband = viewedArmy();
  const unit = warband?.units.find(item => item.id === id);
  if (!unit) return;
  const name = Ledger.unitName(unit).normalize('NFKD').toLowerCase().replace(/\p{M}/gu, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  downloadFile(`${name || 'unit'}-warscroll.json`, JSON.stringify(warscrollFile(warband, unit), null, 2), 'application/json');
  tell('Warscroll JSON downloaded.');
}

function creatorWarscroll(data) {
  const stats = data?.characteristics;
  if (!warscrollText(stats?.warscrollName) || !Array.isArray(data.weapons?.meleeWeaponStats) || !Array.isArray(data.weapons?.rangedWeaponStats) ||
      !Array.isArray(data.abilities?.abilities)) throw new Error('Choose a single warscroll JSON file.');
  const name = [stats.warscrollName, stats.warscrollSubtype].map(warscrollText).filter(Boolean).join(' ');
  const keywords = [data.keywords?.keywordAbilities, data.keywords?.keywordIdentities].flatMap(items => Array.isArray(items) ? items : []);
  const type = Ledger.unitTypes.find(type => keywords.some(keyword => warscrollText(keyword).toLowerCase() === type.toLowerCase()));
  const damaged = data.abilities.abilities.filter(item => item?.isBattleDamaged);
  const weapons = (ranged, rows) => {
    const fields = [...(ranged ? ['range'] : []), 'atk', 'toHit', 'toWound', 'rend', 'damage'];
    return rows.filter(row => warscrollText(row?.name)).map(row => {
      const conditional = fields.flatMap((field, index) => row.isOverride && row.override?.[0]?.[field] === true ? [index] : []);
      const ability = row.isBattleDamaged && damaged.length === 1 ? warscrollText(damaged[0].name) : '';
      return [warscrollText(row.name), ...fields.map(field => warscrollText(row[field])), warscrollText(row.ability), { conditional, ability }];
    });
  };
  const abilities = data.abilities.abilities.filter(item => warscrollText(item?.name)).map(item => ({
    name: item.name, timing: item.ability_timing, restriction: item.ability_restriction, phase: item.ability_phase,
    declare: item.declare_desc, effect: item.effect_desc, keywords: item.keywords,
    category: item.isBattleDamaged ? 'Battle Damaged' : item.ability_type, value: item.ability_type_value,
  }));
  return { name, warscroll: name, type, points: 0, profileEdits: {
    stats: { move: warscrollText(stats.warscrollMove), health: warscrollText(stats.warscrollHealth), save: warscrollText(stats.warscrollSave), control: warscrollText(stats.warscrollControl) },
    melee: weapons(false, data.weapons.meleeWeaponStats), ranged: weapons(true, data.weapons.rangedWeaponStats), abilities, keywords, abilityDetailsVersion: 2,
  } };
}

function readWarscrollFile(data) {
  if (data?.format === warscrollFileFormat && data.version !== 1) throw new Error('This warscroll file uses an unsupported version.');
  const unit = data?.format === warscrollFileFormat ? data.unit : creatorWarscroll(data);
  const name = required(warscrollText(unit?.name), 'Unit name');
  const size = Math.max(0, Ledger.integer(unit.size)) || null;
  const upgrades = (Array.isArray(unit.upgrades) ? unit.upgrades : []).filter(item => warscrollText(item?.name)).map(item => ({
    name: warscrollText(item.name), type: warscrollText(item.type), cost: Math.max(0, Ledger.integer(item.cost)), description: warscrollText(item.description),
  }));
  return { name, warscroll: warscrollText(unit.warscroll), type: Ledger.unitType(unit.type), points: Math.max(0, Ledger.integer(unit.points)),
    size, reinforced: unit.reinforced === true && size !== null, status: 'Active',
    profileEdits: Ledger.normalizeProfileEdits(unit.profileEdits), anvil: Ledger.normalizeAnvil(unit.anvil),
    upgrades, enhancements: warscrollText(unit.enhancements),
  };
}
