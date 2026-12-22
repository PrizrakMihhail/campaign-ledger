'use strict';

const cardThemeKey = 'ptg_card_theme';
const cardThemes = { 'battle-cards': 'Battle cards', warscrolls: 'Warscrolls' };
let cardTheme = 'warscrolls';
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

function weaponProfiles(title, rows, ranged = false, abilities = [], cardId = '') {
  if (!rows?.length) return '';
  const columns = (ranged ? [['Rng', 'Range']] : []).concat([['Atk', 'Attacks'], ['Hit', 'Hit'], ['Wnd', 'Wound'], ['Rnd', 'Rend'], ['Dmg', 'Damage']]);
  const head = columns.map(([label, full]) => `<th scope="col" aria-label="${full}">${label}</th>`).join('');
  const body = rows.map(([name, ...values]) => {
    const ability = values[columns.length];
    const rule = values[columns.length + 1];
    const conditional = rule?.conditional || [];
    const linkedName = rule?.ability || (/see battle damage rules/i.test(ability) ? 'Battle Damaged' : '');
    const index = linkedName ? abilities.findIndex(item => item.name.toLowerCase() === linkedName.toLowerCase()) : -1;
    const link = index >= 0 && cardId ? `<a href="#${cardId}-${index}" data-weapon-rule="${index}">${escape(abilities[index].name)}</a>` : escape(rule?.ability);
    const stats = columns.map(([_, label], column) => conditional.includes(column)
      ? `<td><abbr title="${label}: See below" aria-label="${label}: See below">*</abbr></td>` : `<td>${escape(values[column])}</td>`).join('');
    return `<tr><th scope="row">${escape(name)}${ability ? ` <small>· ${escape(ability)}</small>` : ''}
      ${conditional.length || link ? `<small class="dc-weapon-rule">${conditional.length ? '* See below' : 'Linked rule'}${link ? ` · ${link}` : ''}</small>` : ''}</th>${stats}</tr>`;
  }).join('');
  return `<table class="dc-weapons"><caption>${title}</caption><thead><tr><th scope="col">Weapon</th>${head}</tr></thead><tbody>${body}</tbody></table>`;
}

function printChoice(label, name) {
  return `<label class="dc-print-choice"><input type="checkbox" checked aria-label="${escape(`${label}: ${name}`)}"> ${label}</label>`;
}

function abilityCard(ability, printControls, target) {
  const timing = ability.timing || '';
  const phase = (ability.phase || timing).toLowerCase().match(/\b(hero|movement|shooting|charge|combat|deployment|passive|end)\b/)?.[1] || '';
  const banner = [ability.restriction, timing].filter(Boolean).join(' · ');
  return `<section class="dc-ability" data-phase="${phase}"${target ? ` id="${target.id}" data-card-ability="${target.index}" tabindex="-1"` : ''}>
    ${printControls ? printChoice('Print ability', ability.name) : ''}
    ${banner ? `<p class="dc-timing">${escape(banner)}</p>` : ''}
    <h3>${escape(ability.name)}</h3>
    ${ability.kind === 'Path upgrade' ? '<p class="dc-upgrade">Path upgrade</p>' : ''}
    ${ability.category ? `<p class="dc-upgrade dc-ability-value">${escape([ability.category, ability.value].filter(Boolean).join(' '))}</p>` : ''}
    ${ability.declare ? `<p class="dc-effect"><strong>Declare</strong> ${escape(ability.declare)}</p>` : ''}
    ${ability.effect ? `<p class="dc-effect">${ability.declare && !/^Effect:/i.test(ability.effect) ? '<strong>Effect</strong> ' : ''}${escape(ability.effect)}</p>` : ''}
    ${ability.keywords?.length ? `<p class="dc-ability-keywords"><strong>Keywords</strong> ${ability.keywords.map(escape).join(' · ')}</p>` : ''}
  </section>`;
}

function profileContent(profile, printControls, cardId = '', campaignStats = '') {
  if (!profile) return campaignStats;
  const stats = cardFacts(Object.entries(Ledger.profileStats).map(([key, label]) => [label, profile[key]]));
  const rules = profile.abilityDetails?.map(Ledger.profileAbility);
  const abilities = rules?.map((ability, index) => abilityCard(ability, printControls, cardId && { id: `${cardId}-${index}`, index })).join('');
  const reference = profile.url ? `<a href="${escape(profile.url)}" target="_blank" rel="noopener noreferrer">Wahapedia warscroll</a> · ${profile.retrieved ? 'Retrieved ' + escape(profile.retrieved) : escape(BattleCatalogue.warscrollDate)}` : profile.page ? `${escape(WarbandProfiles.source)} · p. ${profile.page}` : '';
  const weapons = weaponProfiles('Ranged weapons', profile.ranged, true, rules, cardId) + weaponProfiles('Melee weapons', profile.melee, false, rules, cardId);
  return `${stats ? `<dl class="dc-stats">${stats}</dl>` : ''}${weapons ? `<div class="dc-armament">${weapons}</div>` : ''}
    ${abilities ? `<div class="dc-ability-grid">${abilities}</div>` : rules === undefined && profile.abilities?.length ? `<section class="dc-detail"><h3>Ability reference</h3><p>${profile.abilities.map(escape).join(' · ')}</p></section>` : ''}
    ${profile.keywords?.length ? `<section class="dc-detail dc-keyword-section"><h3>Keywords</h3><ul class="dc-keywords">${profile.keywords.map(keyword => `<li>${escape(keyword)}</li>`).join('')}</ul></section>` : ''}
    ${campaignStats}
    ${profile.customized || reference ? `<p class="dc-source">${profile.customized ? 'Customized profile' : ''}${profile.customized && reference ? ' · Base profile from ' : ''}${reference}</p>` : ''}`;
}

function progressionContent(warband, unit, battles, renown, profile) {
  const eligible = !['Terrain', 'Manifestation'].includes(Ledger.unitType(unit.type)) &&
    !profile?.keywords?.some(keyword => /^unique$/i.test(keyword));
  const ranks = eligible ? CampaignAddons.renownRanks(CampaignStore.data.campaign) : [];
  const earnedRank = ranks.findLast(([threshold]) => renown >= threshold)?.[1];
  const nextRank = ranks.find(([threshold]) => renown < threshold);
  const target = unit.renownTarget || nextRank?.[0];
  const goal = unit.renownTarget ? 'Renown goal' : nextRank?.[1];
  const recent = Ledger.unitHistory({ battles }, warband.id, unit.id).find(award => award.delta || award.scars);
  const upgrades = [...new Set([...(unit.upgrades ?? []).map(item => item.name),
    ...(profile?.abilityDetails ?? []).filter(ability => ability.kind === 'Path upgrade').map(ability => ability.name)])];
  const rank = unit.rank || earnedRank || (ranks.length ? 'Unranked' : '');
  const summary = [rank, unit.path, `${fmt(renown)} Renown`].filter(Boolean).map(escape).join(' · ');
  return `<section class="unit-progression"><h4>Campaign progression</h4>
    <p class="meta">${summary}</p>
    ${target ? `<div class="progress-caption meta"><span>${escape(goal)}${renown >= target ? ' · Reached' : ''}</span><strong>${fmt(renown)} / ${fmt(target)}</strong></div>
      <progress class="progress" value="${Math.max(0, Math.min(renown, target))}" max="${target}" aria-label="${escape(goal)} progress"></progress>` : ''}
    ${upgrades.length ? `<p class="meta">Upgrades · ${upgrades.map(escape).join(' · ')}</p>` : ''}
    ${recent ? `<p class="meta">Latest advancement · ${escape(recent.title)} · ${[recent.delta ? `${Ledger.signed(recent.delta)} Renown` : '', recent.scars ? `+${fmt(recent.scars)} ${recent.scars === 1 ? 'Battle Scar' : 'Battle Scars'}` : ''].filter(Boolean).join(' · ')}</p>` : ''}</section>`;
}

function datacard(profile, unit, renown, entry, { printControls = false, warlord = false, faction = entry?.faction, warbandColor, progression = '', showProgression = true } = {}) {
  const name = unit && entry?.deprecated ? catalogueUnitName(unit, entry) : unit?.name || entry?.name || profile.name;
  const category = unit ? Ledger.unitType(unit.type) : profile?.category || entry?.category;
  const points = unit ? Ledger.unitPoints(unit) : entry?.points;
  const size = unit ? Ledger.unitSize(unit, entry?.size) : entry?.size;
  const facts = [['Points', points === undefined ? '' : fmt(points)], ['Models', size ? fmt(size) : ''], ['Renown', unit && showProgression ? fmt(renown) : '']].filter(([, value]) => value !== '');
  const metrics = cardFacts(facts);
  const campaignStats = facts.length ? `<section class="dc-detail dc-keyword-section dc-campaign-stats"><h3>Campaign stats</h3><ul class="dc-keywords">${facts.map(([label, value]) => `<li>${escape(label)} <strong>${escape(value)}</strong></li>`).join('')}</ul></section>` : '';
  const metainfo = unit ? cardFacts([['Warscroll', unit.warscroll || (profile?.name !== name ? profile?.name : '')], ['Rank', progression ? '' : unit.rank], ['Path', progression ? '' : unit.path]]) : '';
  const scarred = unit && Ledger.isScarred(unit);
  const details = unit ? [['Enhancements and abilities', unit.enhancements], ['Scars and injuries', unit.scars], ['Unit notes', unit.notes]]
    .filter(([, value]) => value?.trim()).map(([label, value]) => `<section class="dc-detail"><h3>${label}</h3><p>${escape(value)}</p></section>`).join('') : '';
  const scrollName = unit?.warscroll || entry?.name;
  const cardId = unit?.id ? `weapon-rule-${String(unit.id).replace(/[^\w-]/g, '-')}` : '';
  return `<article class="datacard">
    <header class="dc-title dc-unit-title"${warbandColor ? ` style="--warscroll-warband-color:${Ledger.validColor(warbandColor)}"` : ''}><div class="dc-identity">${unitIcon(category)}<div><p class="dc-label">${warlord ? '<span class="dc-status dc-warlord dc-warscroll-warlord">Warlord</span>' : ''}<span class="dc-unit-type">${[category, entry?.kind, unit?.reinforced ? 'Reinforced' : ''].filter(Boolean).map(escape).join(' · ')}</span></p>
    ${faction ? `<p class="dc-warscroll-faction">${escape(faction)}</p>` : ''}<h2 title="${escape(name)}">${escape(name)}</h2>${scrollName && scrollName !== name ? `<p class="dc-warscroll-subtitle" title="${escape(scrollName)}">${escape(scrollName)}</p>` : ''}</div></div>
    ${warlord || scarred ? `<div class="dc-badges">${warlord ? '<span class="dc-status dc-warlord">Warlord</span>' : ''}${scarred ? '<span class="dc-status">Scarred</span>' : ''}</div>` : ''}</header>
    ${printControls ? printChoice('Print card', name) : ''}
    ${metrics ? `<dl class="dc-metrics">${metrics}</dl>` : ''}
    ${profileContent(profile, printControls, cardId, campaignStats)}
    ${anvilCard(unit?.anvil)}
    ${metainfo ? `<dl class="dc-details">${metainfo}</dl>` : ''}${progression}${details}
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

function warbandCardList(warband, battles, { unit, printControls = false, theme, showProgression } = {}) {
  const renderUnit = item => unitDatacard(warband, item, battles, { printControls, showProgression });
  const grid = `<div class="dc-cards"${theme ? ` data-card-theme="${escape(theme)}"` : ''}>`;
  if (unit) return `${grid}${renderUnit(unit)}</div>`;
  const units = battleReadyUnits(warband, battles);
  const cards = units.filter(item => unitRosterType(warband, item) !== 'Manifestation').map(renderUnit);
  cards.push(...factionTraitCards(warband, printControls), ...arcanaActionCards(warband, printControls));
  cards.push(...units.filter(item => unitRosterType(warband, item) === 'Manifestation').map(renderUnit));
  return `${grid}${cards.join('\n')}</div>`;
}

function unitDatacard(warband, unit, battles, options = {}) {
  const entry = unitCatalogueEntry(warband, unit);
  const battleScars = Ledger.unitBattleScars(unit, warband.id, battles);
  const profile = unitProfile(warband, unit, entry);
  const renown = unitRenown(warband, unit, battles);
  const progression = options.showProgression === false ? '' : progressionContent(warband, unit, battles, renown, profile);
  return datacard(profile, { ...unit, battleScars, type: unitRosterType(warband, unit, entry) }, renown, entry,
    { ...options, progression, faction: warband.faction, warbandColor: warband.color, warlord: unit.id === Ledger.warlord(warband)?.id });
}

function viewWarbandDatacards(warband, unit) {
  if (unit && Ledger.rosterStatus(unit, warband.id, CampaignStore.data.battles) === 'Retired') return;
  viewDialog(unit ? `${unit.name} datacard` : `${warband.name} datacards`,
    `<style>${datacardStyles}</style>${cardThemeSwitch('preview')}${warbandCardList(warband, CampaignStore.data.battles, { unit, theme: cardTheme })}`,
    (unit ? button('Export warscroll JSON', 'export-warscroll', { id: unit.id, glyph: 'download' }) : '') +
      (hasWarbandDatacards(warband) ? button('Export warband HTML', 'export-datacards', { glyph: 'download' }) : ''), !unit);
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
