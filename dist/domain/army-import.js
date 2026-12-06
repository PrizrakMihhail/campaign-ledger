'use strict';

const ArmyImport = (() => {
  const key = value => String(value ?? '').normalize('NFKD').toLowerCase().replace(/[^a-z0-9]/g, '');
  const rows = (parent, name) => {
    const value = parent?.[name];
    if (Array.isArray(value)) return value;
    const singular = name === 'forces' ? 'force' : name.slice(0, -1);
    if (Array.isArray(value?.[singular])) return value[singular];
    if (value?.[singular]?.name) return [value[singular]];
    return value?.name ? [value] : [];
  };
  const pointLine = /^(.+?)\s*\(([\d,]+)\s*(?:points?|pts)?\)\s*(?:points?|pts)?$/i;
  const rosterTitle = /^(.+?)\s+(?:\(?([\d,]+)\s*\/\s*[\d,]+\)?\s*(?:points?|pts)|\(([\d,]+)\s*(?:points?|pts)\)|[-–—]\s*([\d,]+)\s*(?:points?|pts))(?:\s*[-–—].*)?$/i;
  const loreLine = /^(Spell|Prayer|Manifestation)\s+Lore\s*[:\-–—]\s*(.+)$/i;
  const sectionName = /^(?:general['’]s regiment|regiment(?:\s+\d+)?|auxiliar(?:y|ies)|faction terrain|regiments? of renown|manifestations?|units)$/i;
  const referenceHeader = /^(?:battle tactic(?: card)?s?|command models?|matched play|rules|legendary regiment)\s*[:\-–—]/i;
  const footer = /^(?:created (?:with|using)|(?:exported with )?app version|app:|data(?: version|:)|list generated|\[?newrecruit\.eu)/i;
  const meta = /^(?:drops?\s*[:\-–—]|auxiliaries\s*[:\-–—]\s*\d|grand alliance|general['’]s handbook|battlepack|game format|(?:\d+\s+)?points limit|season|✦)/i;
  const sourceNames = { aos: 'Warhammer Age of Sigmar app', newrecruit: 'New Recruit' };
  const asPoints = value => {
    const points = Number(String(value ?? '').replaceAll(',', ''));
    if (!Number.isSafeInteger(points) || points < 0 || points > 1000000) throw new Error('The army export contains an invalid points value.');
    return points;
  };
  const clean = value => String(value ?? '').trim().replace(/\*\*/g, '').replace(/^#+\s*/, '').trim();
  const costed = value => {
    const match = clean(value).match(pointLine);
    return match ? { name: match[1].trim().replace(/\s*[-–—]\s*$/, ''), points: asPoints(match[2]) } : { name: clean(value), points: null };
  };

  function resolveUnit(faction, name) {
    const candidates = [name];
    if (name.includes(': ')) candidates.push(name.split(': ').at(-1));
    for (const candidate of candidates) {
      const direct = BattleCatalogue.find(faction, candidate);
      if (direct) return direct;
      const matches = BattleCatalogue.groups.map(group => BattleCatalogue.find(group, candidate)).filter(Boolean);
      const unique = [...new Set(matches)];
      if (unique.length === 1) return unique[0];
    }
  }

  function parseText(input) {
    const lines = input.replace(/\uFEFF/g, '').split(/\r?\n/).flatMap(raw => {
      const line = clean(raw);
      return line && !/^[-–—_=•*]{3,}$/.test(line) ? [{ line, indented: /^\s/.test(raw) }] : [];
    });
    const titleIndex = lines.findIndex(({ line }, index) => index < 5 && rosterTitle.test(line));
    if (titleIndex < 0) throw new Error('Use an army export with its name and total points on the first lines.');
    const [title, name, current, total, alternate] = lines[titleIndex].line.match(rosterTitle);
    const source = /new recruit|newrecruit\.eu/i.test(input) || /\)\s*[-–—]\s*✦/.test(title) ? 'newrecruit' : 'aos';
    const army = { source, name: name.trim(), faction: '', formation: '', expected: asPoints(current ?? total ?? alternate),
      units: [], lores: [], notes: [], costs: [] };
    let section = '';
    let unit;
    let generalDeclared = false;
    let optionsSection = false;
    let packageEntry;
    const addUnit = (name, points) => {
      unit = { name, points, count: 1, section, options: [], notes: [], general: false, reinforced: false };
      army.units.push(unit);
      return unit;
    };
    for (const { line, indented } of lines.slice(titleIndex + 1)) {
      if (footer.test(line)) break;
      if (/^(?:army|regiments)$/i.test(line)) continue;
      const bullet = line.match(/^[•●○◦▪*\-]\s*(.+)$/);
      const packageSection = /^regiments? of renown$/i.test(section);
      const rawValue = bullet ? bullet[1] : line;
      const packageMatch = packageSection && !packageEntry && !indented && rawValue.match(/^(.+?)\s+([\d,]+)\s*(?:pts|points)?$/i);
      const value = packageMatch ? { name: packageMatch[1], points: asPoints(packageMatch[2]) } : costed(rawValue);
      const lore = line.match(loreLine);
      if (lore) {
        army.lores.push({ ...costed(lore[2]), kind: lore[1].toLowerCase() });
        optionsSection = true;
        continue;
      }
      if (!bullet && sectionName.test(line.replace(/:$/, ''))) {
        section = line.replace(/:$/, '');
        unit = undefined;
        packageEntry = undefined;
        optionsSection = false;
        continue;
      }
      if (!bullet && ((meta.test(line) && !line.includes('|')) || referenceHeader.test(line))) {
        if (/^grand alliance/i.test(line)) continue;
        army.notes.push(line);
        optionsSection = true;
        continue;
      }
      if (!section && !army.units.length && !bullet) {
        const parts = value.name.split(/\s*\|\s*/);
        const namedFaction = line.match(/^(?:faction|allegiance)\s*:\s*(.+)$/i);
        const foundFaction = parts.findIndex(part => BattleCatalogue.groupName(part));
        if (foundFaction >= 0 || namedFaction) {
          army.faction = namedFaction?.[1] || parts[foundFaction];
          if (parts[foundFaction + 1] && !namedFaction) {
            army.formation = parts[foundFaction + 1];
            if (value.points) army.costs.push({ name: army.formation, points: value.points });
          }
          continue;
        }
        if (!army.faction && !optionsSection && !value.points) {
          army.faction = value.name;
          continue;
        }
        if (!army.formation && !optionsSection && !resolveUnit(army.faction, value.name)) {
          army.formation = value.name.replace(/^battle formation\s*[:\-–—]\s*/i, '');
          if (value.points) army.costs.push({ name: army.formation, points: value.points });
          continue;
        }
      }
      if (bullet && packageEntry && !indented && (resolveUnit(army.faction, value.name) || !unit)) {
        const nextUnit = addUnit(value.name, value.points ?? 0);
        nextUnit.section = packageEntry.name;
        packageEntry.unit = packageEntry.unit ?? nextUnit;
        continue;
      }
      if (bullet && (optionsSection || !unit)) {
        army.notes.push(line);
        if (value.points) army.costs.push(value);
        continue;
      }
      if (bullet && unit) {
        if (/^(?:is the )?general$/i.test(value.name)) unit.general = generalDeclared = true;
        else if (/^(?:is )?reinforced$/i.test(value.name)) unit.reinforced = true;
        else unit.options.push(value);
        continue;
      }
      const known = resolveUnit(army.faction, value.name);
      if (packageSection && value.points !== null && !known && !indented) {
        packageEntry = value;
        army.costs.push(value);
        unit = undefined;
        continue;
      }
      if (value.points !== null || known || /^(?:faction terrain|manifestations?)$/i.test(section)) {
        const modelCount = value.name.match(/^(\d+)\s*[x×]\s*(.+)$/i);
        const type = /^faction terrain$/i.test(section) ? 'Terrain' : /^manifestations?$/i.test(section) ? 'Manifestation' : '';
        const nextUnit = addUnit(modelCount?.[2] || value.name, value.points ?? 0);
        nextUnit.size = modelCount ? asPoints(modelCount[1]) : null;
        nextUnit.type = type;
        if (packageEntry) {
          nextUnit.section = packageEntry.name;
          packageEntry.unit = packageEntry.unit ?? nextUnit;
        }
        continue;
      }
      if (unit && indented) unit.options.push(value);
      else if (packageEntry) {
        const nextUnit = addUnit(value.name, 0);
        nextUnit.section = packageEntry.name;
        packageEntry.unit = packageEntry.unit ?? nextUnit;
      } else {
        army.notes.push(line);
        army.unmapped ??= [];
        army.unmapped.push(line);
      }
    }
    if (!generalDeclared) {
      const firstInRegiment = army.units.find(row => /^general['’]s regiment$/i.test(row.section));
      if (firstInRegiment && resolveUnit(army.faction, firstInRegiment.name)?.category === 'Hero') firstInRegiment.general = true;
    }
    return army;
  }

  function structuredCost(selection) {
    const cost = rows(selection, 'costs').find(row => /^(?:pts|points)$/i.test(row?.name?.trim()));
    return cost ? asPoints(cost.value) : null;
  }

  function parseNewRecruit(value) {
    const roster = value?.roster ?? value;
    if (!roster || typeof roster.name !== 'string' || !rows(roster, 'forces').length) {
      throw new Error('Choose a New Recruit roster export or paste the export as text.');
    }
    if (typeof roster.gameSystemName === 'string' && !/age of sigmar/i.test(roster.gameSystemName)) {
      throw new Error('Choose a New Recruit export for Warhammer Age of Sigmar.');
    }
    const army = { source: 'newrecruit', name: roster.name, expected: structuredCost(roster), faction: '', formation: '',
      units: [], lores: [], notes: [], costs: [] };
    const selectionLabel = item => typeof item?.name === 'string' ? clean(item.name) : '';
    function readSelections(parent, section, packageCost, depth = 0) {
      if (depth > 40) throw new Error('The roster has too many nested selections.');
      for (const selection of rows(parent, 'selections')) {
        const name = selectionLabel(selection);
        if (!name) continue;
        const formation = BattleCatalogue.formations(army.faction).find(candidate => key(candidate) === key(name));
        const lore = Ledger.loreKinds.map(kind => BattleCatalogue.lores(army.faction, kind).find(candidate => key(candidate.name) === key(name))).find(Boolean);
        const category = selection.type?.toLowerCase();
        const points = structuredCost(selection);
        const known = resolveUnit(army.faction, name);
        const knownContainer = formation || lore;
        if (formation) army.formation = formation;
        if (lore) army.lores.push({ name, kind: lore.kind, points });
        if (formation && points) army.costs.push({ name, points });
        if (known || category === 'unit' || (category === 'model' && points > 0) ||
          rows(selection, 'profiles').some(profile => key(profile?.typeName) === 'unit')) {
          const options = [];
          const readOptions = (item, levels = depth + 1) => {
            if (levels > 40) throw new Error('The roster has too many nested selections.');
            for (const child of rows(item, 'selections')) {
              const label = selectionLabel(child);
              if (!label || key(label) === key(name)) {
                readOptions(child, levels + 1);
                continue;
              }
              const amount = asPoints(child.number ?? 1);
              const enhancement = /enhancement|artefact|artifact|heroic trait|mount trait/i.test(String(child.group ?? ''));
              options.push({ name: label, points: structuredCost(child), count: amount, enhancement });
              readOptions(child, levels + 1);
            }
          };
          readOptions(selection);
          const count = asPoints(selection.number ?? 1);
          if (count < 1 || count > 100) throw new Error('A New Recruit unit has an invalid quantity.');
          const modelCount = rows(selection, 'selections').find(item => key(selectionLabel(item)) === key(name) && item.type === 'model')?.number;
          const size = modelCount ? asPoints(modelCount) / count : (category === 'model' && count > 1 ? count : null);
          const displayName = typeof selection.customName === 'string' ? selection.customName.trim() : '';
          const unit = { name, displayName, points, count: category === 'model' ? 1 : count, section, options: options.filter(option => !/^(?:general|reinforced)$/i.test(option.name)),
            notes: [], general: options.some(option => /^general$/i.test(option.name)),
            reinforced: options.some(option => /^reinforced$/i.test(option.name)) || Boolean(size && known?.size && size === known.size * 2),
            size: Number.isSafeInteger(size) ? size : null };
          if (packageCost && !packageCost.unit) packageCost.unit = unit;
          army.units.push(unit);
        } else if (rows(selection, 'selections').length && !knownContainer) {
          const cost = points && !sectionName.test(name) ? { name, points } : null;
          if (cost) army.costs.push(cost);
          readSelections(selection, name, cost || packageCost, depth + 1);
        } else if (!knownContainer) {
          army.notes.push(name);
          if (points) army.costs.push({ name, points });
        }
      }
    }
    function readForce(force, parent = '', depth = 0) {
      if (depth > 40) throw new Error('The roster has too many nested forces.');
      const label = selectionLabel(force);
      const candidates = [force.catalogueName, label].filter(value => typeof value === 'string');
      const found = candidates.map(value => BattleCatalogue.groupName(value) ?? BattleCatalogue.factions.find(faction =>
        key(value.replace(/\s+v?\d+(?:\.\d+)*$/i, '')).endsWith(key(faction)))).find(Boolean);
      if (found && !army.faction) army.faction = found;
      const section = label && label !== army.faction ? label : parent;
      readSelections(force, section);
      for (const nested of rows(force, 'forces')) if (nested) readForce(nested, section, depth + 1);
    }
    for (const force of rows(roster, 'forces')) if (force) readForce(force);
    return army;
  }

  function open(input) {
    if (typeof input !== 'string' || !input.trim()) throw new Error('Paste your army list or choose an export file.');
    const text = input.trim();
    let army;
    if (text.startsWith('{')) {
      let parsed;
      try { parsed = JSON.parse(text); }
      catch { throw new Error('This export contains invalid JSON. Export it again or paste the plain-text list.'); }
      army = parseNewRecruit(parsed);
    } else {
      army = parseText(text);
    }
    if (!army.units.length) throw new Error('The export did not contain any army units. Copy the full list, including its regiments.');
    if (army.units.reduce((total, row) => total + row.count, 0) > 250) throw new Error('Choose an export with 250 or fewer units.');
    army.faction = BattleCatalogue.groupName(army.faction) || army.faction;
    return army;
  }

  function prepareLores(army, faction) {
    return army.lores.map(lore => {
      const entry = BattleCatalogue.lores(faction, lore.kind).find(candidate => key(candidate.name) === key(lore.name));
      return { ...lore, entry, points: lore.points ?? 0 };
    });
  }

  function prepare(army, faction = army.faction) {
    const bySource = new Map();
    const lores = prepareLores(army, faction);
    const warnings = lores.filter(lore => !lore.entry).map(lore => `Check the rules for ${lore.name}. Its name and cost will be kept as a custom lore.`);
    const baseCost = army.costs.reduce((sum, item) => sum + item.points, 0) + lores.reduce((sum, lore) => sum + lore.points, 0);
    const totalReported = army.units.reduce((sum, row) => sum + (row.points ?? 0), baseCost);
    const totalOptionPoints = army.units.reduce((sum, row) => sum + row.options.reduce((cost, item) => cost + (item.points || 0), 0), 0);
    const separateOptionPoints = army.expected === totalReported + totalOptionPoints || (army.expected === null && army.source === 'newrecruit');
    const share = (total, count, index) => Math.floor(total / count) + Number(index < total % count);
    const units = army.units.flatMap(source => {
      const entry = resolveUnit(faction, source.name);
      const type = Ledger.unitType(source.type || entry?.category || (source.general || /anvil of apotheosis/i.test(source.name) ? 'Hero' : 'Other'));
      const match = entry && BattleCatalogue.find(faction, entry.name);
      const reinforced = source.reinforced;
      const multiplier = reinforced ? 2 : 1;
      const row = { entry, match, name: source.displayName || (entry && source.name.includes(': ') ? source.name.split(': ')[0] : entry?.name || source.name), source, reinforced, type,
        size: source.size ? (reinforced ? Math.ceil(source.size / 2) : source.size) : entry?.size ?? 0,
        enhancements: source.options.filter(option => option.enhancement || (!option.count && !/^\d+\s*[x×]\s*/.test(option.name)))
          .map(option => option.name).join('\n'),
        notes: [source.section, entry && source.name !== entry.name ? `Source name: ${source.name}` : '',
          ...source.options.map(option => `${option.count && option.count !== 1 ? `${option.count}× ` : ''}${option.name}`), ...source.notes].filter(Boolean).join('\n'),
      };
      const entries = Array.from({ length: source.count }, (_, index) => {
        const options = source.options.flatMap(option => {
          const cost = share(option.points || 0, source.count, index);
          return cost ? [{ type: 'Imported option', name: option.name, cost, description: `From ${sourceNames[army.source]}.` }] : [];
        });
        const upgrades = options.reduce((sum, option) => sum + option.cost, 0);
        const reported = source.points === null ? (entry?.points ?? 0) * multiplier : share(source.points, source.count, index);
        const base = reported - (source.points === null || separateOptionPoints ? 0 : upgrades);
        const points = Math.max(0, Math.floor(base / multiplier));
        if (base < 0 && index === 0) warnings.push(`Review the points breakdown for ${source.name}.`);
        const adjustment = base - points * multiplier;
        if (adjustment > 0) options.push({ type: 'Imported cost', name: 'Source cost adjustment', cost: adjustment,
          description: 'Keeps the total from the exported roster.' });
        return { ...row, points, options, general: source.general && index === 0 };
      });
      bySource.set(source, entries[0]);
      return entries;
    });
    for (const item of army.costs) {
      const row = bySource.get(item.unit) ?? units.find(unit => !['Manifestation', 'Terrain'].includes(unit.type)) ?? units[0];
      row.options.push({ type: 'Army-wide cost', name: item.name, cost: item.points, description: 'Army-wide cost assigned here so it counts in the warband total.' });
    }
    return { units, lores, warnings, faction };
  }

  return { open, prepare, prepareLores, sourceNames };
})();
