'use strict';

const cardThemeKey = 'ptg_card_theme';
const cardThemes = { 'battle-cards': 'Battle cards', warscrolls: 'Warscrolls' };
let cardTheme = 'battle-cards';
try {
  const savedTheme = localStorage.getItem(cardThemeKey);
  if (Object.hasOwn(cardThemes, savedTheme)) cardTheme = savedTheme;
} catch { /* The theme is still available for the current page. */ }

function cardThemeSwitch(view) {
  return `<div class="card-theme-switch" role="radiogroup" aria-label="Card theme">
    ${Object.entries(cardThemes).map(([theme, label]) => `<label><input type="radio" name="card-theme-${view}" value="${theme}" data-card-theme-choice${theme === cardTheme ? ' checked' : ''}><span>${label}</span></label>`).join('')}
  </div>`;
}

function setCardTheme(theme) {
  if (!Object.hasOwn(cardThemes, theme)) return;
  cardTheme = theme;
  try { localStorage.setItem(cardThemeKey, theme); } catch { /* Keep the choice in memory. */ }
  for (const grid of document.querySelectorAll('[data-card-theme]')) grid.dataset.cardTheme = theme;
  for (const input of document.querySelectorAll('[data-card-theme-choice]')) input.checked = input.value === theme;
}

const cardFacts = pairs => pairs.filter(([, value]) => value !== '' && value != null)
  .map(([label, value]) => `<div><dt>${escape(label)}</dt><dd>${escape(value)}</dd></div>`).join('');

function weaponProfiles(title, rows, ranged = false) {
  if (!rows?.length) return '';
  const columns = (ranged ? [['Rng', 'Range']] : []).concat([['Atk', 'Attacks'], ['Hit', 'Hit'], ['Wnd', 'Wound'], ['Rnd', 'Rend'], ['Dmg', 'Damage']]);
  const head = columns.map(([label, full]) => `<th scope="col" aria-label="${full}">${label}</th>`).join('');
  const body = rows.map(([name, ...values]) => {
    const ability = values[columns.length];
    const stats = values.slice(0, columns.length).map(value => `<td>${escape(value)}</td>`).join('');
    return `<tr><th scope="row">${escape(name)}${ability ? ` <small>· ${escape(ability)}</small>` : ''}</th>${stats}</tr>`;
  }).join('');
  return `<table class="dc-weapons"><caption>${title}</caption><thead><tr><th scope="col">Weapon</th>${head}</tr></thead><tbody>${body}</tbody></table>`;
}

function printChoice(label, name) {
  return `<label class="dc-print-choice"><input type="checkbox" checked aria-label="${escape(`${label}: ${name}`)}"> ${label}</label>`;
}

function abilityCard(ability, printControls) {
  const timing = ability.timing || '';
  const phase = timing.toLowerCase().match(/\b(hero|movement|shooting|charge|combat|deployment|passive|end)\b/)?.[1] || '';
  return `<section class="dc-ability" data-phase="${phase}">
    ${printControls ? printChoice('Print ability', ability.name) : ''}
    ${timing ? `<p class="dc-timing">${escape(timing)}</p>` : ''}
    <h3>${escape(ability.name)}</h3>
    ${ability.kind === 'Path upgrade' ? '<p class="dc-upgrade">Path upgrade</p>' : ''}
    ${ability.effect ? `<p class="dc-effect">${escape(ability.effect)}</p>` : ''}
  </section>`;
}

function profileContent(profile, printControls) {
  if (!profile) return '';
  const stats = cardFacts([...Object.entries(Ledger.profileStats).map(([key, label]) => [label, profile[key]]), ['Banishment', profile.banishment], ['Summon', profile.summon]]);
  const abilities = profile.abilityDetails?.map(ability => abilityCard(ability, printControls)).join('');
  const reference = profile.url ? `<a href="${escape(profile.url)}" target="_blank" rel="noopener noreferrer">Wahapedia warscroll</a> · ${profile.retrieved ? 'Retrieved ' + escape(profile.retrieved) : escape(BattleCatalogue.warscrollDate)}` : profile.page ? `${escape(WarbandProfiles.source)} · p. ${profile.page}` : '';
  return `${stats ? `<dl class="dc-stats">${stats}</dl>` : ''}${weaponProfiles('Ranged weapons', profile.ranged, true)}${weaponProfiles('Melee weapons', profile.melee)}
    ${abilities ?? (profile.abilities?.length ? `<section class="dc-detail"><h3>Ability reference</h3><p>${profile.abilities.map(escape).join(' · ')}</p></section>` : '')}
    ${profile.keywords?.length ? `<section class="dc-detail dc-keyword-section"><h3>Keywords</h3><ul class="dc-keywords">${profile.keywords.map(keyword => `<li>${escape(keyword)}</li>`).join('')}</ul></section>` : ''}
    ${profile.customized || reference ? `<p class="dc-source">${profile.customized ? 'Customized profile' : ''}${profile.customized && reference ? ' · Base profile from ' : ''}${reference}</p>` : ''}`;
}

function datacard(profile, unit, renown, entry, { printControls = false, warlord = false, controls = '' } = {}) {
  const name = unit?.name || entry?.name || profile.name;
  const category = unit ? Ledger.unitType(unit.type) : profile?.category || entry?.category;
  const points = unit ? Ledger.unitPoints(unit) : entry?.points;
  const size = unit ? Ledger.unitSize(unit, entry?.size) : entry?.size;
  const metrics = cardFacts([['Points', points === undefined ? '' : fmt(points)], ['Models', size ? fmt(size) : ''], ['Renown', unit ? fmt(renown) : '']]);
  const metainfo = unit ? cardFacts([['Warscroll', unit.warscroll || (profile?.name !== name ? profile?.name : '')], ['Rank', unit.rank], ['Path', unit.path]]) : '';
  const scarred = unit && Ledger.isScarred(unit);
  const details = unit ? [['Enhancements and abilities', unit.enhancements], ['Scars and injuries', unit.scars], ['Unit notes', unit.notes]]
    .filter(([, value]) => value?.trim()).map(([label, value]) => `<section class="dc-detail"><h3>${label}</h3><p>${escape(value)}</p></section>`).join('') : '';
  return `<article class="datacard">
    <header class="dc-title"><div class="dc-identity">${unitIcon(category)}<div><p class="dc-label">${[category, entry?.kind, unit?.reinforced ? 'Reinforced' : ''].filter(Boolean).map(escape).join(' · ')}</p><h2>${escape(name)}</h2></div></div>
    ${warlord || scarred ? `<div class="dc-badges">${warlord ? '<span class="dc-status dc-warlord">Warlord</span>' : ''}${scarred ? '<span class="dc-status">Scarred</span>' : ''}</div>` : ''}</header>
    ${printControls ? printChoice('Print card', name) : ''}
    ${controls}
    ${metrics ? `<dl class="dc-metrics">${metrics}</dl>` : ''}
    ${profileContent(profile, printControls)}
    ${anvilCard(unit?.anvil)}
    ${metainfo ? `<dl class="dc-details">${metainfo}</dl>` : ''}${details}
    ${entry ? `<p class="dc-source">Battle Profiles · ${escape(BattleCatalogue.edition)} · p. ${entry.page}</p>` : ''}</article>`;
}

function hasWarbandDatacards(warband, battles = CampaignStore.data.battles) {
  return Boolean(warband && (warband.units.some(unit => Ledger.battleReady(unit, warband.id, battles)) || warband.lores?.some(lore => enabledLoreEntries(lore).length) || warband.battleTraits?.length));
}

function cardRules(entry) {
  return [['Declare', entry.declare], ['Effect', entry.effect]]
    .filter(([, value]) => value)
    .map(([label, value]) => `<section class="dc-detail"><h3>${label}</h3><p>${escape(value)}</p></section>`).join('');
}

function loreDatacard(lore, entry, printControls) {
  const labels = loreLabels[lore.kind];
  return `<article class="datacard dc-lore-card" data-lore="${escape(lore.kind)}">
    <header class="dc-title"><div class="dc-identity">${icon(lore.kind)}<div><p class="dc-label">${labels.title} · ${escape(lore.name)}</p><h2>${escape(entry.name)}</h2></div></div>
    ${entry.value ? `<span class="dc-status">${labels.value} ${escape(entry.value)}</span>` : ''}</header>
    ${printControls ? printChoice('Print card', entry.name) : ''}
    ${cardRules(entry)}
    </article>`;
}

function factionTraitCards(warband, printControls = false) {
  return (warband.battleTraits ?? []).map(trait => `<article class="datacard dc-lore-card" data-lore="trait">
        <header class="dc-title"><div class="dc-identity">${icon('shield')}<div><p class="dc-label">Battle Trait${warband.faction ? ` · ${escape(warband.faction)}` : ''}</p><h2>${escape(trait.name)}</h2></div></div></header>
        ${printControls ? printChoice('Print card', trait.name) : ''}
        ${trait.timing ? `<p class="dc-source">${escape(trait.timing)}</p>` : ''}${cardRules(trait)}</article>`);
}

function arcanaActionCards(warband, printControls = false) {
  return Ledger.loreKinds.flatMap(kind => (warband.lores ?? []).filter(lore => lore.kind === kind)
    .flatMap(lore => enabledLoreEntries(lore).map(entry => loreDatacard(lore, entry, printControls))));
}

function warbandCardList(warband, battles, { unit, printControls = false, theme } = {}) {
  const renderUnit = item => unitDatacard(warband, item, battles, { printControls });
  const grid = `<div class="dc-cards"${theme ? ` data-card-theme="${escape(theme)}"` : ''}>`;
  if (unit) return `${grid}${renderUnit(unit)}</div>`;
  const units = battleReadyUnits(warband, battles);
  const cards = units.filter(item => unitRosterType(warband, item) !== 'Manifestation').map(renderUnit);
  cards.push(...factionTraitCards(warband, printControls), ...arcanaActionCards(warband, printControls));
  cards.push(...units.filter(item => unitRosterType(warband, item) === 'Manifestation').map(renderUnit));
  return `${grid}${cards.join('\n')}</div>`;
}

function unitDatacard(warband, unit, battles, options) {
  const entry = unitCatalogueEntry(warband, unit);
  const battleScars = Ledger.unitBattleScars(unit, warband.id, battles);
  return datacard(unitProfile(warband, unit, entry), { ...unit, battleScars, type: unitRosterType(warband, unit, entry) }, unitRenown(warband, unit, battles), entry, { ...options, warlord: unit.id === Ledger.warlord(warband)?.id });
}

function viewWarbandDatacards(warband, unit) {
  if (unit && Ledger.rosterStatus(unit, warband.id, CampaignStore.data.battles) === 'Retired') return;
  viewDialog(unit ? `${unit.name} datacard` : `${warband.name} datacards`,
    `<style>${datacardStyles}</style>${cardThemeSwitch('preview')}${warbandCardList(warband, CampaignStore.data.battles, { unit, theme: cardTheme })}`,
    hasWarbandDatacards(warband) ? button('Export warband HTML', 'export-datacards', { glyph: 'download' }) : '', !unit);
}

function warbandDatacards(campaign, warband, battles) {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(warband.name)} · Campaign datacards</title>
<style>${datacardStyles}${datacardExportStyles}</style></head>
<body>
<header class="masthead" style="--banner:${Ledger.validColor(warband.color)}"><div><p class="dc-label">Path to Glory · Campaign datacards</p><h1>${escape(warband.name)}</h1>
<p class="warband-facts">${[campaign.name, warband.faction, `${fmt(Ledger.points(warband, battles))} roster points`, warband.archived ? 'Archived' : ''].filter(Boolean).map(escape).join(' · ')}</p></div>
<button type="button" onclick="window.print()">${icon('print')}Print or save PDF</button></header>
<main aria-label="Warband datacards"><p class="dc-print-hint">Uncheck a card or ability to omit it from the printout.</p>${warbandCardList(warband, battles, { printControls: true })}</main></body></html>`;
}

function exportDatacards() {
  const warband = viewedArmy();
  if (!hasWarbandDatacards(warband)) return;
  const slug = warband.name.normalize('NFKD').toLowerCase().replace(/\p{M}/gu, '').replace(/[^a-z0-9]+/g, '-').slice(0, 72).replace(/^-|-$/g, '') || 'warband';
  downloadFile(`${slug}-datacards.html`, warbandDatacards(CampaignStore.data.campaign, warband, CampaignStore.data.battles), 'text/html;charset=utf-8');
  tell('Warband datacards downloaded.');
}
