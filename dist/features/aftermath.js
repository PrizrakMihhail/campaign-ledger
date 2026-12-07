'use strict';

const Aftermath = (() => {
  const gloryTables = {
    Ascension: { minimum: 1000, limits: [1250, 1750, 2250, Infinity], rewards: [
      [30, 20, 10, 5], [60, 30, 20, 10], [100, 40, 30, 15], [150, 50, 40, 20],
    ] },
    'Blighted Wilds': { minimum: 1, limits: [999, 1250, 1500, 2000, Infinity], rewards: [
      [60, 30, 20, 10], [110, 40, 30, 15], [150, 50, 40, 20], [180, 55, 45, 25], [200, 60, 50, 30],
    ] },
  };
  const sources = {
    Ascension: 'https://wahapedia.ru/aos4/the-rules/ascension/',
    'Blighted Wilds': 'https://www.wahapedia.ru/aos4/the-rules/blighted-wilds/',
    'Ravaged Coast': 'https://www.warhammer-community.com/en-gb/articles/kkh0hrk7/cultivate-mighty-heroes-forge-devastating-weapons-and-battle-for-precious-emberstone-in-the-ravaged-coast/',
    'The Grymmpeaks': 'https://www.warhammer-community.com/en-gb/articles/dfe6g9xx/fight-underground-battles-in-the-new-path-to-glory-expansion/',
  };
  const draftFields = [
    'armyId', 'opponentArmyId', 'opponent', 'title', 'date', 'battleplan', 'pairingId', 'provinceId',
    'victoryPoints', 'opponentVictoryPoints', 'scoreAcknowledged', 'result', 'delta', 'oppDelta',
    'resourceDelta', 'oppResourceDelta', 'questPoints', 'notes', 'infirmaryUnit', 'infirmaryRoll',
    'aftermath-points', 'aftermath-victory', 'aftermath-survival', 'aftermath-roll',
    'aftermath-shores', 'aftermath-extra', 'aftermath-tokens', 'aftermath-base-glory', 'aftermath-bonus-glory',
  ];

  function draftKey({ primary, existing, review, session }) {
    const campaign = managedLedgerRoute()?.id ?? CampaignStore.selectedId;
    const battle = review?.reviewKey ?? existing?.id ?? session?.draft.recordId ?? (primary ? `new/${primary}` : '');
    return campaign && battle ? `ptg_aftermath_v1:${JSON.stringify([Account.user?.id || '', campaign, battle])}` : '';
  }

  function draft(context) {
    const key = draftKey(context);
    let stored;
    let value;
    if (key) {
      try {
        stored = localStorage.getItem(key);
        const parsed = JSON.parse(stored);
        if (parsed?.fields && Array.isArray(parsed.awards) && Array.isArray(parsed.quests)) {
          value = { ...parsed, awards: parsed.awards.filter(row => row?.armyId && row?.unitId), quests: parsed.quests.filter(Array.isArray) };
        }
      } catch { /* An unreadable draft can be replaced when a new one is saved. */ }
    }

    function write(next) {
      if (!key) return 'unavailable';
      try {
        if (localStorage.getItem(key) !== stored) return 'conflict';
        const raw = next ? JSON.stringify(next) : null;
        if (raw === null) localStorage.removeItem(key);
        else localStorage.setItem(key, raw);
        stored = raw;
        return 'saved';
      } catch {
        return 'unavailable';
      }
    }
    return { value, save: write, clear: () => write(null) };
  }

  function glory(pack, points, victory, survived) {
    const table = Object.hasOwn(gloryTables, pack) ? gloryTables[pack] : undefined;
    if (!table || !Number.isSafeInteger(points) || points < table.minimum || !['none', 'minor', 'major'].includes(victory)) return null;
    const [battle, major, minor, survival] = table.rewards[table.limits.findIndex(limit => points <= limit)];
    return battle + (victory === 'major' ? major : victory === 'minor' ? minor : 0) + (survived ? survival : 0);
  }

  function emberstone(result, roll, shores, extra, tokens) {
    const validRoll = value => Number.isInteger(value) && value >= 1 && value <= 3;
    if (!['Victory', 'Draw', 'Defeat'].includes(result) || !Number.isSafeInteger(tokens) || tokens < 0 ||
      (result !== 'Victory' && !validRoll(roll)) || (shores && !validRoll(extra))) return null;
    return (result === 'Victory' ? 3 : roll) + (shores ? extra : 0) + tokens;
  }

  const checkbox = (name, label) => `<label class="full aftermath-check"><input type="checkbox" name="${name}"> ${escape(label)}</label>`;

  function step(id, title, check, body, open = false) {
    return `<details class="full aftermath-step" data-aftermath-step="${id}"${open ? ' open' : ''}>
      <summary><span>${escape(title)}</span><span class="meta" data-aftermath-badge></span></summary>
      <div class="form-grid">${body}${checkbox(`aftermath-check-${id}`, check)}</div>
    </details>`;
  }

  function header() {
    return `<div class="full aftermath-summary" data-aftermath-checklist>
      <div class="aftermath-progress"><span data-aftermath-progress></span><progress max="4" value="0" aria-label="Aftermath checklist progress"></progress></div>
      <p class="meta" data-aftermath-effects hidden></p>
      <p class="meta" data-aftermath-status role="status">Edits are saved as a draft on this browser. Rewards are applied when you submit.</p>
    </div>`;
  }

  function savedActions() {
    return `<div class="full actions">
      <button class="button secondary" type="button" data-aftermath-save>Save draft and close</button>
      <button class="button secondary" type="button" data-aftermath-reset hidden>Discard draft</button>
    </div>`;
  }

  function preset(pack, resource) {
    if (!Object.hasOwn(sources, pack)) return '';
    const source = sources[pack];
    const table = gloryTables[pack];
    let fields = '';
    let output;
    let copy;
    if (table) {
      fields = field(pack === 'Ascension' ? 'Agreed battle points limit' : 'Opponent army points value', 'aftermath-points', '', { type: 'number', min: table.minimum }) +
        select('Victory tier', 'aftermath-victory', [['', 'Choose victory tier'], ['none', 'No victory'], ['minor', 'Minor victory'], ['major', 'Major victory']], '') +
        checkbox('aftermath-survival', 'My general survived');
      copy = pack === 'Ascension' ? 'Use the limit agreed for this battle. The published table starts at 1,000 points.' :
        'Use the points your opponent actually fielded. Add any battleplan bonus to the Glory Points field.';
      output = 'Glory Points';
    } else if (pack === 'Ravaged Coast') {
      copy = resource === 'Emberstone Shards' ? 'Enter Emberstone tokens held at the end of the game. For a draw, enter the final D3 result after any reroll.' :
        'Use the battle result and Emberstone tokens held at the end of the game to calculate the reward from your book.';
      if (resource === 'Emberstone Shards') {
        fields = field('Result roll (D3)', 'aftermath-roll', '', { type: 'number', min: 1, max: 3 }) +
          field('Emberstone tokens held', 'aftermath-tokens', 0, { type: 'number', min: 0 }) +
          checkbox('aftermath-shores', 'Hateful Shores battleplan') +
          field('Hateful Shores bonus (D3)', 'aftermath-extra', '', { type: 'number', min: 1, max: 3 });
        output = 'Emberstone Shards';
      }
    } else {
      copy = 'Use the ore you mined to settle the result. Find your base Glory Points in the book and add any Glory Points from your battleplan reward.';
      fields = field('Glory Points from the battle', 'aftermath-base-glory', '', { type: 'number', min: 0 }) +
        field('Glory Points from rewards', 'aftermath-bonus-glory', 0, { type: 'number', min: 0 });
      output = 'Glory Points';
    }
    return `<aside class="full aftermath-preset form-grid" data-aftermath-preset="${escape(pack)}">
      <strong class="full">${escape(pack)} rewards</strong><p class="full meta">${escape(copy)} <a href="${source}" target="_blank" rel="noopener noreferrer">Rules reference</a></p>
      ${fields}
      ${output ? `<div class="full actions"><button class="button secondary" type="button" data-aftermath-use>Use ${output} total</button><output class="meta" data-aftermath-calculation></output></div>` : ''}
    </aside>`;
  }

  function renownGuide(pack) {
    if (!Object.hasOwn(gloryTables, pack)) return '';
    const leader = pack === 'Ascension' ? 'warlord' : 'general';
    return `<p class="meta">Eligible units earn D3 Renown if they took part and survived or 1 if destroyed. Add D6 for your favoured unit, excluding your ${leader}, and include any other eligible bonuses.</p>
      <button class="button secondary" type="button" data-aftermath-destroyed>Fill base Renown for recorded destroyed units</button>`;
  }

  function updatePreset(form) {
    const controls = form.elements;
    const pack = form.querySelector('[data-aftermath-preset]')?.dataset.aftermathPreset;
    const button = form.querySelector('[data-aftermath-use]');
    if (!button) return null;
    let total;
    let target;
    if (gloryTables[pack]) {
      controls['aftermath-victory'].disabled = controls.result.value !== 'Victory';
      const tier = controls['aftermath-victory'].disabled ? 'none' : controls['aftermath-victory'].value;
      total = glory(pack, controls['aftermath-points'].valueAsNumber, tier, controls['aftermath-survival'].checked);
      target = controls.delta;
    } else if (pack === 'Ravaged Coast') {
      const shores = controls['aftermath-shores'].checked;
      controls['aftermath-roll'].disabled = controls.result.value === 'Victory';
      controls['aftermath-extra'].disabled = !shores;
      total = emberstone(controls.result.value, controls['aftermath-roll'].valueAsNumber, shores,
        controls['aftermath-extra'].valueAsNumber, controls['aftermath-tokens'].valueAsNumber);
      target = controls.resourceDelta;
    } else {
      const base = controls['aftermath-base-glory'];
      const bonus = controls['aftermath-bonus-glory'];
      total = base.value && base.validity.valid && bonus.validity.valid ? base.valueAsNumber + (bonus.valueAsNumber || 0) : null;
      target = controls.delta;
    }
    button.disabled = total === null;
    form.querySelector('[data-aftermath-calculation]').textContent = total === null ? 'Enter the reward details to calculate a total.' : `Suggested award: ${total}`;
    return { target, total };
  }

  function mount(form, draft, { restore, snapshot, reset, resource, onDraftChange, buildingRewards }) {
    if (!form.querySelector('[data-aftermath-checklist]')?.dataset) return;
    const sections = [...form.querySelectorAll('[data-aftermath-step]')];
    const controls = form.elements;
    const names = [...draftFields, ...sections.map(step => `aftermath-check-${step.dataset.aftermathStep}`)];
    const status = form.querySelector('[data-aftermath-status]');
    const resetButton = form.querySelector('[data-aftermath-reset]');

    if (draft.value) {
      for (const name of names) {
        const control = controls[name];
        const value = draft.value.fields[name];
        if (!control || value === undefined) continue;
        if (control.type === 'checkbox') control.checked = value === true;
        else if (typeof value === 'string') {
          if (control.tagName !== 'SELECT' || [...control.options].some(option => option.value === value)) control.value = value;
        }
      }
      restore(draft.value);
      const incomplete = sections.find(step => !controls[`aftermath-check-${step.dataset.aftermathStep}`].checked);
      for (const step of sections) step.open = step === incomplete;
      incomplete?.querySelector('summary').focus();
      status.textContent = 'Draft resumed from this browser.';
      resetButton.hidden = false;
    }

    function progress() {
      let completed = 0;
      for (const step of sections) {
        const done = controls[`aftermath-check-${step.dataset.aftermathStep}`].checked;
        step.querySelector('[data-aftermath-badge]').textContent = done ? 'Checked' : 'To review';
        if (done) completed++;
      }
      form.querySelector('progress').value = completed;
      form.querySelector('[data-aftermath-progress]').textContent = `${completed} of ${sections.length} checked`;
      const own = [...form.querySelectorAll('[data-award]')].filter(row => row.dataset.army === controls.armyId.value);
      const sum = name => own.reduce((total, row) => total + (row.querySelector(name).valueAsNumber || 0), 0);
      const bonuses = buildingRewards?.(controls.date.value);
      const changes = [
        [(controls.delta.valueAsNumber || 0) + (bonuses?.glory ?? 0), 'Glory Points'],
        [(controls.resourceDelta?.valueAsNumber || 0) + (bonuses?.resource ?? 0), resource],
        [controls.questPoints.valueAsNumber, 'Quest Points'], [sum('[data-renown]'), 'Renown'], [sum('[data-scars]'), 'Battle Scars'],
      ].filter(([value]) => value).map(([value, name]) => `${Ledger.signed(value)} ${name}`);
      const effects = form.querySelector('[data-aftermath-effects]');
      effects.hidden = !changes.length;
      effects.textContent = changes.length ? `Selected warband · ${changes.join(' · ')}` : '';
    }

    function save() {
      const fields = Object.fromEntries(names.flatMap(name => {
        const control = controls[name];
        if (!control || (name === 'questPoints' && control.disabled)) return [];
        return [[name, control.type === 'checkbox' ? control.checked : control.value]];
      }));
      const result = draft.save({ fields, ...snapshot() });
      form.dataset.aftermathSaved = String(result === 'saved');
      if (result === 'saved' && resetButton.hidden) {
        resetButton.hidden = false;
        onDraftChange?.(true);
      }
      status.textContent = result === 'saved' ? 'Draft saved in this browser.' :
        result === 'conflict' ? 'Another tab changed this draft. Reopen the checklist to load it.' : 'This browser could not save the draft.';
      return result === 'saved';
    }

    function edited(event) {
      if (form.dataset.saving) return;
      const step = event.target.closest('[data-aftermath-step]');
      const { name } = event.target;
      if (step && !name.startsWith('aftermath-check-')) controls[`aftermath-check-${step.dataset.aftermathStep}`].checked = false;
      if (['armyId', 'opponentArmyId', 'pairingId'].includes(name)) {
        controls['aftermath-check-rewards'].checked = false;
        controls['aftermath-check-units'].checked = false;
      } else if (['result', 'victoryPoints', 'opponentVictoryPoints', 'battleplan'].includes(name)) {
        controls['aftermath-check-rewards'].checked = false;
      }
      progress();
      updatePreset(form);
      save();
    }

    form.addEventListener('input', edited);
    form.addEventListener('change', edited);
    form.addEventListener('invalid', event => {
      const step = event.target.closest('[data-aftermath-step]');
      if (step) step.open = true;
    }, true);
    form.addEventListener('click', event => {
      if (form.dataset.saving) return;
      if (event.target.closest('[data-aftermath-save]') && save()) dialog.close();
      if (event.target.closest('[data-aftermath-reset]')) {
        if (draft.clear() === 'saved') {
          onDraftChange?.(false);
          reset();
        }
        else status.textContent = 'The draft could not be discarded. Reopen the checklist to load the latest version.';
      }
      if (event.target.closest('[data-aftermath-use]')) {
        const calculated = updatePreset(form);
        if (calculated?.total != null) {
          calculated.target.value = calculated.total;
          edited({ target: calculated.target });
        }
      }
      if (event.target.closest('[data-aftermath-destroyed]')) {
        let changed;
        for (const input of form.querySelectorAll('[data-award][data-destroyed] [data-renown]')) {
          if (!input.value) {
            input.value = '1';
            changed = input;
          }
        }
        if (changed) edited({ target: changed });
      }
    });

    progress();
    updatePreset(form);
  }

  return { draft, hasDraft: context => Boolean(draft(context).value), glory, emberstone, header, step, savedActions, preset, renownGuide, mount };
})();
