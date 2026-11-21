'use strict';

const loreLabels = {
  spell: { title: 'Spell Lore', entry: 'spell', value: 'Casting value' },
  prayer: { title: 'Prayer Lore', entry: 'prayer', value: 'Chanting value' },
  manifestation: { title: 'Manifestation Lore', entry: 'manifestation', value: 'Summoning value' },
};

const enabledLoreEntries = lore => lore.entries.filter(entry => entry.enabled !== false);

function arcaneTome() {
  const title = heading('Arcane Tome', 'Spells, prayers, and manifestations for each warband.');
  const a = viewedArmy();
  if (!a) return title + empty('No warband selected', 'Select or create a warband to track its lores.', pageLink('View warbands', 'warbands'));

  const summary = section(a.name, `<div class="arcane-summary">
    <p class="meta"><strong class="gold">${fmt(Ledger.lorePoints(a))}</strong> battle pts from lores</p>
    <p class="meta"><strong>${fmt(Ledger.points(a, CampaignStore.data.battles))} / ${fmt(CampaignStore.data.campaign.pointsLimit)}</strong> roster pts</p>
  </div>`);
  const groups = Ledger.loreKinds.map(kind => {
    const { title, entry } = loreLabels[kind];
    const lores = a.lores.filter(lore => lore.kind === kind);
    const body = lores.length ? `<div class="stack">${lores.map(loreCard).join('')}</div>`
      : empty('No lores added', `Add a lore to record a ${entry} for this warband.`);
    return section(title, body, button('Add lore', 'new-lore', { type: 'primary', glyph: 'plus', id: kind, title: `Add ${title}` }), kind);
  }).join('');
  return title + `<div class="layout roster-layout">${summary}<div class="stack">${groups}</div></div>`;
}

function loreCard(lore) {
  const labels = loreLabels[lore.kind];
  const entries = enabledLoreEntries(lore).map(entry => {
    const ref = JSON.stringify([lore.id, entry.id]);
    return `<article class="lore-entry-card"><div class="lore-entry-heading"><h4 class="row-title">${escape(entry.name)}</h4>
      ${entry.value ? `<span class="meta lore-entry-value">${escape(labels.value)} <strong>${escape(entry.value)}</strong></span>` : ''}</div>
      ${entry.declare ? `<p class="copy"><strong>Declare</strong> ${escape(entry.declare)}</p>` : ''}
      ${entry.effect ? `<p class="copy"><strong>Effect</strong> ${escape(entry.effect)}</p>` : ''}
      <div class="lore-entry-actions">${button('Edit', 'edit-lore-entry', { id: ref, title: `Edit ${entry.name}` })}</div></article>`;
  }).join('');
  return `<article class="card arcane-lore" data-lore="${escape(lore.kind)}"><div class="split"><h3 class="row-title">${icon(lore.kind)}${escape(lore.name)}</h3>
    ${badge(`${fmt(lore.points)} battle pts`, 'lore-cost')}</div>
    <div class="actions">${button(`Add ${labels.entry}`, 'new-lore-entry', { id: lore.id, glyph: 'plus' })}
    ${button('Edit lore', 'edit-lore', { id: lore.id, title: `Edit ${lore.name}` })}</div>
    ${entries ? `<div class="lore-entry-list">${entries}</div>` : `<p class="meta">Add the first ${labels.entry} to this lore.</p>`}</article>`;
}

const loreEntryKey = entry => entry.name.trim().normalize('NFKD').toLowerCase();

function loreEntryToggle(entry, name, checked) {
  return `<label class="lore-entry-toggle"><span>${escape(entry.name)}</span>
    <input type="checkbox" role="switch" name="${name}"${checked ? ' checked' : ''}>
    <span class="lore-toggle-state" aria-hidden="true"></span></label>`;
}

function loreImportToggles(source, prefix, saved = [], checked = true) {
  if (!source) return '';
  const options = source.entries.map((entry, index) => saved.some(item => loreEntryKey(item) === loreEntryKey(entry))
    ? '' : loreEntryToggle(entry, `${prefix}-${index}`, checked)).join('');
  return `<fieldset class="lore-entry-toggles"><legend>${escape(source.name)} entries</legend>
    ${options || '<p class="meta">No additional entries available.</p>'}</fieldset>`;
}

function copyLoreEntry(entry) {
  const manifestationWarscroll = entry.manifestation?.name;
  return { id: Ledger.id(), name: entry.name, value: entry.value || '', declare: entry.declare || '', effect: entry.effect || '',
    ...(manifestationWarscroll ? { manifestationWarscroll } : {}) };
}

function manifestationWarscrollForEntry(warband, lore, entry) {
  if (entry.manifestationWarscroll) return entry.manifestationWarscroll;
  if (lore.kind !== 'spell' && lore.kind !== 'manifestation') return;
  const sources = BattleCatalogue.lores(warband.faction, lore.kind);
  const namedLore = sources.find(source => loreEntryKey(source) === loreEntryKey(lore));
  const matches = (namedLore ? [namedLore] : sources).flatMap(source => source.entries)
    .filter(source => source.manifestation?.name && loreEntryKey(source) === loreEntryKey(entry));
  const names = [...new Set(matches.map(source => source.manifestation.name))];
  if (names.length === 1) return names[0];
}

function linkedManifestationUnit(warband, lore, entry) {
  const warscroll = manifestationWarscrollForEntry(warband, lore, entry);
  if (!warscroll) return;
  const units = warband.units.filter(unit => unitRosterType(warband, unit) === 'Manifestation' &&
    unitWarscroll(unit)?.toLowerCase() === warscroll.toLowerCase());
  if (units.length === 1) return units[0];
}

function manifestationRemovalOption(unit, name) {
  return unit ? `<label class="full manifestation-removal-option"><input type="checkbox" name="${name}"> Remove ${escape(Ledger.unitName(unit))} from the roster too</label>` : '';
}

function confirmLoreRemoval(warband, lore, entry) {
  const label = entry ? loreLabels[lore.kind].entry : 'lore';
  const entries = entry ? [entry] : lore.entries;
  const units = [...new Set(entries.map(item => linkedManifestationUnit(warband, lore, item)).filter(Boolean))];
  const description = entry ? `This removes the ${label} card. You can switch it back on in Edit lore.` : 'This removes the lore, all entries in it, and its battle point cost.';
  const records = entry ? lore.entries : warband.lores;
  const record = entry || lore;
  const remove = (values = {}) => {
    const index = records.indexOf(record);
    if (index < 0) return ['Record is already gone.'];
    if (entry) entry.enabled = false;
    else records.splice(index, 1);
    units.forEach((unit, position) => {
      if (values[`remove-unit-${position}`] === 'on') removeRosterUnit(warband, unit);
    });
    return [entry ? 'Entry switched off.' : 'Lore deleted.'];
  };
  if (!units.length) return confirmDialog(`Delete ${label}?`, description, `Delete ${label}`, remove);
  formDialog(`Delete ${label}?`, units.map((unit, index) => manifestationRemovalOption(unit, `remove-unit-${index}`)).join(''), remove,
    { label: `Delete ${label}`, description: `${description} Removing a roster unit keeps its battle history.` });
}

function loreForm(a, kind, lore) {
  const { title, entry: entryLabel, value: valueLabel } = loreLabels[kind];
  const choices = BattleCatalogue.lores(a.faction, kind);
  const saved = lore?.entries ?? [];
  const linkedUnits = saved.map(entry => entry.enabled !== false && linkedManifestationUnit(a, lore, entry));
  const orderedEntries = saved.map((entry, index) => ({ entry, index }))
    .sort((left, right) => Number(left.entry.enabled === false) - Number(right.entry.enabled === false));
  let imported = lore && choices.find(source => loreEntryKey(source) === loreEntryKey(lore));
  const management = lore ? `<fieldset class="full lore-entry-toggles"><legend>Current entries</legend>
      ${saved.length ? '<p class="meta">Switch an entry off to hide its card. Switch it back on to restore it.</p>' : ''}
      ${orderedEntries.map(({ entry, index }) => `<div class="lore-entry-management">${loreEntryToggle(entry, `keep-entry-${index}`, entry.enabled !== false)}
        ${manifestationRemovalOption(linkedUnits[index], `remove-unit-${index}`)}</div>`).join('') || '<p class="meta">This lore has no entries.</p>'}</fieldset>
    <details class="full lore-custom-entry"><summary>Add custom ${entryLabel}</summary><div class="form-grid">
      ${field('Name', 'customName')}${field(valueLabel, 'customValue')}${area('Declare', 'customDeclare')}${area('Effect', 'customEffect')}</div></details>` : '';
  const fields = importedChoiceFields(choices.map(item => ({ ...item, name: item.name + (item.scope === 'shared' ? ' (Shared)' : '') })), `Available ${title.toLowerCase()}`) + field('Lore name', 'name', lore?.name, { full: true, required: true }) +
    field('Battle point cost', 'points', lore?.points ?? 0, { type: 'number', min: 0 }) +
    management + `<div class="full" id="lore-import-preview" aria-live="polite">${loreImportToggles(imported, 'add-entry', saved, false)}</div>` +
    (kind === 'manifestation' ? '<label class="full"><input type="checkbox" name="includeManifestationUnits" checked> Add linked manifestation units to the roster</label>' : '');
  formDialog(`${lore ? 'Edit' : 'Add'} ${title}`, fields, values => {
    const name = required(values.name, 'Lore name');
    const points = whole(values.points, 'Battle point cost', 0);
    const selected = (imported?.entries ?? []).filter((entry, index) => values[`add-entry-${index}`] === 'on' &&
      !saved.some(existing => loreEntryKey(existing) === loreEntryKey(entry)));
    const entries = saved.map((entry, index) => ({ ...entry, enabled: values[`keep-entry-${index}`] === 'on' })).concat(selected.map(copyLoreEntry));
    const custom = { name: values.customName?.trim(), value: values.customValue?.trim(), declare: values.customDeclare?.trim(), effect: values.customEffect?.trim() };
    if (Object.values(custom).some(Boolean)) entries.push(copyLoreEntry({ ...custom, name: required(custom.name ?? '', 'Custom entry name') }));
    if (lore) Object.assign(lore, { name, points, entries });
    else a.lores.push({ id: Ledger.id(), kind, name, points, entries });
    linkedUnits.forEach((unit, index) => {
      if (unit && values[`keep-entry-${index}`] !== 'on' && values[`remove-unit-${index}`] === 'on') removeRosterUnit(a, unit);
    });
    if (kind === 'manifestation' && values.includeManifestationUnits === 'on') addManifestationUnits(a, { entries: selected });
    return [lore ? 'Lore updated.' : 'Lore added.'];
  }, {
    label: lore ? 'Save changes' : 'Add lore',
    description: 'Enter 0 for a free lore. This cost counts toward the warband’s roster points.',
    remove: lore && button('Delete lore', 'remove-lore', { id: lore.id, type: 'danger' }),
  });
  const form = dialog.querySelector('#editor-form');
  mountImportedChoice(form, choices, item => {
    imported = item;
    form.elements.name.value = item.name;
    form.elements.points.value = item.points || 0;
    form.querySelector('#lore-import-preview').innerHTML = loreImportToggles(item, 'add-entry', saved);
  });
}

function loreEntryForm(lore, entry) {
  const labels = loreLabels[lore.kind];
  const available = BattleCatalogue.lores(viewedArmy()?.faction, lore.kind);
  const choices = available.flatMap(source => source.entries.map(item => ({ ...item, displayName: `${source.name} — ${item.name}` })));
  let manifestationWarscroll = entry && manifestationWarscrollForEntry(viewedArmy(), lore, entry);
  const fields = importedChoiceFields(choices.map(item => ({ ...item, name: item.displayName })), `Faction ${labels.entry}`) + `<div class="lore-entry-fields full">${field('Name', 'name', entry?.name, { required: true })}
    ${field(labels.value, 'value', entry?.value)}</div>` +
    area('Declare', 'declare', entry?.declare) + area('Effect', 'effect', entry?.effect, 5);
  formDialog(`${entry ? 'Edit' : 'Add'} ${labels.entry}`, fields, values => {
    const details = {
      name: required(values.name, 'Name'), value: values.value.trim(),
      declare: values.declare.trim(), effect: values.effect.trim(),
      ...(manifestationWarscroll ? { manifestationWarscroll } : {}),
    };
    if (entry) {
      if (!manifestationWarscroll) delete entry.manifestationWarscroll;
      Object.assign(entry, details);
    }
    else lore.entries.push({ id: Ledger.id(), ...details });
    return [entry ? 'Entry updated.' : 'Entry added.'];
  }, {
    label: entry ? 'Save changes' : `Add ${labels.entry}`,
    remove: entry && button(`Delete ${labels.entry}`, 'remove-lore-entry', { id: JSON.stringify([lore.id, entry.id]), type: 'danger' }),
  });
  const form = dialog.querySelector('#editor-form');
  mountImportedChoice(form, choices, item => {
    manifestationWarscroll = item.manifestation?.name;
    for (const key of ['name', 'value', 'declare', 'effect']) form.elements[key].value = item[key] || '';
  });
}

const activeLore = id => viewedArmy()?.lores.find(lore => lore.id === id);

function loreEntryTarget(ref) {
  const [loreId, entryId] = JSON.parse(ref);
  const lore = activeLore(loreId);
  return [lore, lore?.entries.find(entry => entry.id === entryId)];
}

const arcaneTomeActions = {
  'new-lore': kind => loreForm(viewedArmy(), kind),
  'edit-lore': id => {
    const lore = activeLore(id);
    if (lore) loreForm(viewedArmy(), lore.kind, lore);
  },
  'remove-lore': id => {
    const lore = activeLore(id);
    if (lore) confirmLoreRemoval(viewedArmy(), lore);
  },
  'new-lore-entry': id => {
    const lore = activeLore(id);
    if (lore) loreEntryForm(lore);
  },
  'edit-lore-entry': ref => {
    const [lore, entry] = loreEntryTarget(ref);
    if (entry) loreEntryForm(lore, entry);
  },
  'remove-lore-entry': ref => {
    const [lore, entry] = loreEntryTarget(ref);
    if (entry) confirmLoreRemoval(viewedArmy(), lore, entry);
  },
};
