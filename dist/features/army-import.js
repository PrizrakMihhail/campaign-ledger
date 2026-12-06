'use strict';

const armyImportMaxSize = 1024 * 1024;

async function importArmyFile(file) {
  if (file.size > armyImportMaxSize) throw new Error('Choose an army export under 1 MB.');
  if (!file.name.toLowerCase().endsWith('.rosz')) return file.text();

  const bytes = new Uint8Array(await file.arrayBuffer());
  const data = new DataView(bytes.buffer);
  const rosterEntries = [];
  let end = bytes.length - 22;
  for (; end >= Math.max(0, bytes.length - 65557); end--) {
    if (data.getUint32(end, true) === 0x06054b50 && end + 22 + data.getUint16(end + 20, true) === bytes.length) break;
  }
  if (end < 0 || bytes.length < 22 || data.getUint32(end, true) !== 0x06054b50) throw new Error('This archive could not be read. Export the roster as text or as a .ros file.');
  const count = data.getUint16(end + 10, true);
  let offset = data.getUint32(end + 16, true);
  for (let index = 0; index < count; index++) {
    if (offset + 46 > end || data.getUint32(offset, true) !== 0x02014b50) throw new Error('The roster archive is incomplete.');
    const nameSize = data.getUint16(offset + 28, true);
    const next = offset + 46 + nameSize + data.getUint16(offset + 30, true) + data.getUint16(offset + 32, true);
    if (next > end) throw new Error('The roster archive is incomplete.');
    const name = new TextDecoder().decode(bytes.subarray(offset + 46, offset + 46 + nameSize));
    if (/\.ros$/i.test(name)) rosterEntries.push({
      method: data.getUint16(offset + 10, true), compressed: data.getUint32(offset + 20, true),
      size: data.getUint32(offset + 24, true), local: data.getUint32(offset + 42, true),
    });
    offset = next;
  }
  if (rosterEntries.length !== 1) throw new Error('Choose an archive containing exactly one .ros roster.');
  const [{ method, compressed, size, local }] = rosterEntries;
  if (size > armyImportMaxSize || local + 30 > end || data.getUint32(local, true) !== 0x04034b50) {
    throw new Error('Choose a complete roster archive containing a roster under 1 MB.');
  }
  const start = local + 30 + data.getUint16(local + 26, true) + data.getUint16(local + 28, true);
  if (start + compressed > end) throw new Error('The roster archive is incomplete.');
  const source = bytes.subarray(start, start + compressed);
  if (method === 0 && source.length === size) return new TextDecoder().decode(source);
  if (method !== 8 || typeof DecompressionStream !== 'function') throw new Error('Export the roster as text or as a .ros file to open it in this browser.');
  const reader = new Blob([source]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  let total = 0;
  const decoder = new TextDecoder();
  let result = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > size) {
      await reader.cancel();
      throw new Error('The compressed roster exceeds its declared size.');
    }
    result += decoder.decode(value, { stream: true });
  }
  if (total !== size) throw new Error('The roster archive is incomplete.');
  return result + decoder.decode();
}

function importArmyXml(source) {
  if (/<!DOCTYPE|<!ENTITY/i.test(source)) throw new Error('Choose a New Recruit roster file without XML entity declarations.');
  const root = new DOMParser().parseFromString(source, 'application/xml').documentElement;
  if (root.localName !== 'roster') throw new Error('This file is not a readable New Recruit roster.');
  const children = (node, container, item) => Array.from(node.children).filter(child => child.localName === container)
    .flatMap(child => Array.from(child.children).filter(candidate => candidate.localName === item));
  function read(node, depth) {
    if (depth > 40) throw new Error('The roster has too many nested selections.');
    return {
      name: node.getAttribute('name'), type: node.getAttribute('type'), catalogueName: node.getAttribute('catalogueName'),
      customName: node.getAttribute('customName'), group: node.getAttribute('group'),
      number: node.getAttribute('number'),
      costs: children(node, 'costs', 'cost').map(cost => ({ name: cost.getAttribute('name'), value: cost.getAttribute('value') })),
      profiles: children(node, 'profiles', 'profile').map(profile => ({ typeName: profile.getAttribute('typeName') })),
      selections: children(node, 'selections', 'selection').map(selection => read(selection, depth + 1)),
      forces: children(node, 'forces', 'force').map(force => read(force, depth + 1)),
    };
  }
  return JSON.stringify({ roster: { ...read(root, 0), gameSystemName: root.getAttribute('gameSystemName') } });
}

function importArmyForm() {
  const campaign = CampaignStore.data;
  formDialog('Import an army', area('Paste your exported list', 'text', '', 9) +
    '<div class="field full"><label for="field-file">Or choose a roster export</label><input id="field-file" name="file" type="file" accept=".txt,.json,.ros,.rosz,.xml,text/plain,application/json,application/xml"><p class="meta">Warhammer Age of Sigmar app text, New Recruit AoS 4 text, JSON, ROS or ROSZ.</p></div>',
  async (values, form) => {
    const file = values.file?.size ? values.file : null;
    const pasted = values.text.trim();
    if (pasted && file) throw new Error('Use either the pasted list or the roster file.');
    if (pasted.length > armyImportMaxSize) throw new Error('Paste a roster with fewer than one million characters.');
    let input = pasted || (file ? (await importArmyFile(file)).trim() : '');
    if (input.startsWith('<')) input = importArmyXml(input);
    if (campaign !== CampaignStore.data || form !== dialog.querySelector('#editor-form')) throw new Error('Open the import again from the campaign where you want to add the army.');
    reviewArmyImport(campaign, ArmyImport.open(input));
  }, { label: 'Review army', description: 'Import a complete list into this campaign as a new warband.' });
}

function reviewArmyImport(campaign, source) {
  const draft = ArmyImport.prepare(source);
  const checkboxes = '<label class="full"><input type="checkbox" name="factionRules" checked> Add faction and formation rules from the catalogue</label>';
  const units = draft.units.map((unit, index) => {
    const status = !unit.entry ? 'Custom unit. Add its warscroll in Warbands.' : !unit.match ? `Warscroll from ${unit.entry.faction}` : 'Catalogue warscroll';
    const options = unit.options.map(option => `${option.name} (+${fmt(option.cost)} pts)`).join(' · ');
    return `<details class="unit-editor-section"><summary><strong>${escape(unit.name)}</strong> <span class="meta">${escape(status)}${unit.general ? ' · General' : ''}</span></summary>
      <div class="form-grid">
        ${field('Unit name', `name-${index}`, unit.name, { required: true })}
        ${select('Unit type', `type-${index}`, Ledger.unitTypes, unit.type)}
        ${field('Base points', `points-${index}`, unit.points, { type: 'number', min: 0, max: 1000000, required: true })}
        ${field('Base models', `models-${index}`, unit.size || '', { type: 'number', min: 1, max: 1000 })}
        <label><input type="checkbox" name="reinforced-${index}"${unit.reinforced ? ' checked' : ''}> Reinforced</label>
        ${options ? `<p class="meta full">${escape(options)}</p>` : ''}
        ${unit.notes ? `<p class="meta full">${escape(unit.notes).replaceAll('\n', '<br>')}</p>` : ''}
      </div>
    </details>`;
  }).join('');
  const extras = [...draft.lores.map(lore => lore.name), ...draft.warnings, ...(source.unmapped || []).map(line => `Check this export line: ${line}`)];
  formDialog('Review army import', field('Warband name', 'name', source.name, { required: true }) +
    field('Faction', 'faction', source.faction, { required: true }) + field('Battle Formation', 'formation', source.formation) +
    field('Banner color', 'color', Ledger.validColor(), { type: 'color' }) + checkboxes +
    `<section class="full stack" aria-label="Imported army">
      <p class="meta" id="army-import-total" aria-live="polite"></p>
      <label id="army-import-confirm" hidden><input type="checkbox" name="acceptTotal"> Import with the reviewed points total</label>
      ${extras.length ? `<details class="unit-editor-section"${draft.warnings.length || source.unmapped?.length ? ' open' : ''}><summary>Imported lores and items to review</summary><ul>${extras.map(item => `<li>${escape(item)}</li>`).join('')}</ul></details>` : ''}
      ${units}
    </section>`,
  values => {
    if (campaign !== CampaignStore.data) throw new Error('Open the import again from the campaign where you want to add the army.');
    const army = {
      id: Ledger.id(), name: required(values.name, 'Warband name'), faction: required(values.faction, 'Faction'), formation: values.formation.trim(),
      color: Ledger.validColor(values.color), warlordId: '',
      notes: [`Imported from ${ArmyImport.sourceNames[source.source]}.`, ...source.notes].join('\n'),
      units: [], lores: [], battleTraits: [],
    };
    const lores = ArmyImport.prepareLores(source, army.faction);
    army.lores = lores.map(lore => ({ id: Ledger.id(), kind: lore.kind, name: lore.entry?.name || lore.name, points: lore.points,
      entries: (lore.entry?.entries ?? []).map(copyLoreEntry) }));
    draft.units.forEach((unit, index) => {
      const { name, type, reinforced, points, size, options } = armyImportUnitValues(unit, index, values);
      if (points > 1000000 || size > 1000) throw new Error(`${name} needs valid base points and model quantities.`);
      const reference = BattleCatalogue.find(army.faction, unit.entry?.name || unit.source.name);
      const profile = unit.entry && !reference ? catalogueProfile(unit.entry) : null;
      const storedUnit = {
        id: Ledger.id(), name, warscroll: reference?.name || unit.entry?.name || '', type, points, size, reinforced, upgrades: options,
        reviewedBasePoints: reference && Number.isSafeInteger(reference.points) ? { key: BattleCatalogue.pointsKey(reference), points: reference.points } : undefined,
        enhancements: unit.enhancements, notes: unit.notes, profileEdits: profile ?
          { ...Ledger.profileDefaults(profile), abilityDetailsVersion: 2 } : undefined,
      };
      if (unit.general && type === 'Hero' && !army.warlordId) army.warlordId = storedUnit.id;
      army.units.push(storedUnit);
    });
    if (source.expected !== null && Ledger.points(army, []) !== source.expected && values.acceptTotal !== 'on') {
      throw new Error('Review the imported points and confirm the revised total before importing.');
    }
    if (values.factionRules === 'on') army.battleTraits = importedWarbandRules(army.faction, army.formation).battleTraits;
    for (const lore of lores.filter(lore => lore.kind === 'manifestation' && lore.entry)) addManifestationUnits(army, lore.entry);
    const normalized = Ledger.normalize({ ...Ledger.blank(), activeWarbandId: army.id, armies: [army] }).armies[0];
    campaign.armies.push(normalized);
    campaign.activeWarbandId = army.id;
    viewedArmyId = '';
    return ['Army imported.', 'warbands'];
  }, { label: 'Import army', description: `Review ${fmt(draft.units.length)} units from ${ArmyImport.sourceNames[source.source]}. Open any unit to check its points, model count and options.` });
  const form = dialog.querySelector('#editor-form');
  let lastTotal;
  const renderTotal = () => {
    const values = Object.fromEntries(new FormData(form));
    const lorePoints = ArmyImport.prepareLores(source, values.faction).reduce((sum, lore) => sum + lore.points, 0);
    const subtotal = draft.units.reduce((sum, unit, index) => {
      const row = armyImportUnitValues(unit, index, values);
      return sum + Ledger.unitPoints({ ...row, upgrades: row.options });
    }, lorePoints);
    form.querySelector('#army-import-total').textContent = source.expected === null ? `Reviewed total ${fmt(subtotal)} pts` :
      `Reviewed total ${fmt(subtotal)} pts · Exported total ${fmt(source.expected)} pts`;
    const confirmation = form.querySelector('#army-import-confirm');
    confirmation.hidden = source.expected === null || source.expected === subtotal;
    if (subtotal !== lastTotal) confirmation.querySelector('input').checked = false;
    lastTotal = subtotal;
  };
  form.addEventListener('input', event => {
    if (event.target.name !== 'acceptTotal' && form.checkValidity()) renderTotal();
  });
  renderTotal();
}

function armyImportUnitValues(unit, index, values) {
  return {
    ...unit,
    name: required(values[`name-${index}`], 'Unit name'),
    type: Ledger.unitType(values[`type-${index}`]),
    reinforced: values[`reinforced-${index}`] === 'on',
    points: whole(values[`points-${index}`], `${unit.name} points`, 0),
    size: values[`models-${index}`] === '' ? null : whole(values[`models-${index}`], `${unit.name} models`, 1),
  };
}
