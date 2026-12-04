'use strict';

function profileEditorFields(open) {
  return `<section class="full unit-profile-editor" aria-label="Unit profile">
    <div class="split"><h3>Unit profile</h3><div class="actions">
      <button type="button" class="button link" data-profile-action="undo" disabled>Undo last row change</button>
      <button type="button" class="button link" data-profile-action="reset">Reset profile fields</button></div></div>
    <datalist id="profile-ability-names"></datalist>
    <details${open ? ' open' : ''}><summary>Characteristics</summary><div class="profile-fields" data-profile-list="stats"></div></details>
    <div data-profile-list="keywords"></div>
    <details><summary>Weapons</summary><div data-profile-list="melee"></div><div data-profile-list="ranged"></div>
      <div class="actions"><button type="button" class="button secondary" data-profile-action="melee">Add melee weapon</button><button type="button" class="button secondary" data-profile-action="ranged">Add ranged weapon</button></div></details>
    <details><summary>Abilities and Path upgrades</summary><div data-profile-list="abilities"></div>
      <div class="actions"><button type="button" class="button secondary" data-profile-action="abilities">Add ability</button><button type="button" class="button secondary" data-profile-action="path">Add Path upgrade</button></div></details>
  </section>`;
}

function attachProfileEditor(form, initialProfile, savedEdits) {
  const root = form.querySelector('.unit-profile-editor');
  const list = kind => root.querySelector(`[data-profile-list="${kind}"]`);
  const names = ['melee', 'ranged', 'abilities'];
  const undoButton = root.querySelector('[data-profile-action="undo"]');
  const abilityNames = root.querySelector('#profile-ability-names');
  let undoRowChange;
  let sequence = 0;
  let currentProfile = initialProfile;
  let defaults = Ledger.profileDefaults(initialProfile);

  function rememberUndo(undo) {
    undoRowChange = undo;
    undoButton.disabled = !undo;
  }

  function refreshAbilityNames() {
    abilityNames.innerHTML = [...new Set(Array.from(list('abilities').children, row => form.elements[`${row.dataset.profileRow}-name`].value.trim()).filter(Boolean))]
      .map(name => `<option value="${escape(name)}"></option>`).join('');
  }

  function addRow(kind, data) {
    const id = `profile-${++sequence}`;
    const ability = kind === 'abilities';
    const title = ability ? 'Ability' : kind === 'melee' ? 'Melee weapon' : 'Ranged weapon';
    let markup;
    if (ability) {
      markup = field('Ability name', `${id}-name`, data?.name, { required: true }) +
        select('Type', `${id}-kind`, ['Ability', 'Path upgrade'], data?.kind || 'Ability') +
        field('Timing', `${id}-timing`, data?.timing, { placeholder: 'e.g. Passive or Any Combat Phase' }) +
        field('Usage restriction', `${id}-restriction`, data?.restriction, { placeholder: 'e.g. Once Per Battle' }) +
        select('Ability category', `${id}-category`, [['', 'Standard'], ...Ledger.abilityCategories], data?.category || '') +
        field('Ability value', `${id}-value`, data?.value, { placeholder: 'e.g. casting value or command cost' }) +
        field('Phase for banner (optional)', `${id}-phase`, data?.phase) +
        field('Ability keywords (comma-separated)', `${id}-keywords`, data?.keywords?.join(', '), { maxLength: 300 }) +
        area('Declare', `${id}-declare`, data?.declare, 2) + area('Effect', `${id}-effect`, data?.effect, 4);
    } else {
      const labels = ['Weapon name', ...Ledger.weaponFields(kind === 'ranged')];
      const metadata = data?.[labels.length];
      markup = labels.map((label, index) => field(label, `${id}-${index}`, data?.[index], { full: index === 0 || index === labels.length - 1, required: index === 0 })).join('') +
        `<details class="full"${metadata ? ' open' : ''}><summary>Conditional stats and Battle Damaged</summary>
          <div class="field"><label for="field-${id}-rule">Linked ability</label><input id="field-${id}-rule" name="${id}-rule" list="profile-ability-names" value="${escape(metadata?.ability)}" data-weapon-ability></div>
          <fieldset class="profile-conditional"><legend>Stats that refer to the rule</legend>${labels.slice(1, -1).map((label, index) =>
            `<label><input type="checkbox" data-conditional-stat="${index}" name="${id}-conditional-${index}"${metadata?.conditional?.includes(index) ? ' checked' : ''}> ${label}</label>`).join('')}</fieldset></details>`;
    }
    const target = list(kind);
    target.insertAdjacentHTML('beforeend', `<fieldset class="profile-row" data-profile-row="${id}"${ability ? ` data-ability-name="${escape(data?.name)}"` : ''}><legend>${title}</legend><div class="profile-fields">${markup}</div>
      <div class="actions"><button type="button" class="button link" data-profile-action="up">Move up</button><button type="button" class="button link" data-profile-action="down">Move down</button>
      <button type="button" class="button link" data-profile-action="remove">Remove ${title.toLowerCase()}</button></div></fieldset>`);
    return target.lastElementChild;
  }

  function render(edits) {
    const stats = { ...defaults.stats, ...edits?.stats };
    list('stats').innerHTML = Object.entries(Ledger.profileStats).map(([key, label]) => field(label, `profile-${key}`, stats[key])).join('');
    list('keywords').innerHTML = area('Keywords (one per line)', 'profile-keywords', (edits?.keywords ?? defaults.keywords).join('\n'));
    for (const kind of names) {
      list(kind).replaceChildren();
      for (const item of edits?.[kind] ?? defaults[kind]) addRow(kind, item);
    }
    refreshAbilityNames();
    rememberUndo();
  }

  function changes() {
    const value = el => el.value.trim();
    const stats = Object.fromEntries(Object.keys(Ledger.profileStats).map(key => [key, value(form.elements[`profile-${key}`])]));
    const rows = kind => Array.from(list(kind).children);
    const read = (row, field) => value(form.elements[`${row.dataset.profileRow}-${field}`]);
    const abilities = rows('abilities').map(row => Ledger.profileAbility(Object.fromEntries(
      ['name', 'kind', 'timing', 'restriction', 'phase', 'category', 'value', 'keywords', 'declare', 'effect']
        .map(key => [key, read(row, key)]))));
    const weapons = ranged => rows(ranged ? 'ranged' : 'melee').map(row => {
      const values = Array.from({ length: Ledger.weaponFields(ranged).length + 1 }, (_, index) => read(row, index));
      const conditional = Array.from(row.querySelectorAll('[data-conditional-stat]:checked'), input => Number(input.dataset.conditionalStat));
      return Ledger.profileWeapon([...values, { conditional, ability: read(row, 'rule') }], ranged);
    });
    const keywords = [...new Set(form.elements['profile-keywords'].value.split(/\r?\n/).map(keyword => keyword.trim()).filter(Boolean))];
    return Ledger.profileChanges(defaults, { stats, melee: weapons(false), ranged: weapons(true), abilities, keywords });
  }

  root.addEventListener('click', event => {
    const trigger = event.target.closest('[data-profile-action]');
    const action = trigger?.dataset.profileAction;
    if (!action) return;
    if (action === 'reset') render(null);
    else if (action === 'undo') {
      undoRowChange?.();
      rememberUndo();
    } else if (['remove', 'up', 'down'].includes(action)) {
      const row = trigger.closest('.profile-row');
      const parent = row.parentNode;
      const after = row.nextElementSibling;
      const next = row.nextElementSibling || row.previousElementSibling;
      const sibling = action === 'up' ? row.previousElementSibling : after;
      if (action !== 'remove' && !sibling) return;
      rememberUndo(() => {
        parent.insertBefore(row, after);
        refreshAbilityNames();
        trigger.focus();
      });
      if (action === 'remove') {
        const fallback = row.closest('details').querySelector('summary');
        row.remove();
        (next?.querySelector('input') || fallback).focus();
        refreshAbilityNames();
      } else {
        if (action === 'up') sibling.before(row);
        else sibling.after(row);
        trigger.focus();
      }
    } else {
      const row = action === 'path' ? addRow('abilities', { kind: 'Path upgrade' }) : addRow(action);
      row.querySelector('input').focus();
    }
  });
  root.addEventListener('change', event => {
    const row = event.target.closest('[data-ability-name]');
    if (!row || event.target.name !== `${row.dataset.profileRow}-name`) return;
    const previous = row.dataset.abilityName;
    const name = event.target.value.trim();
    if (previous && name) {
      for (const field of root.querySelectorAll('[data-weapon-ability]')) {
        if (field.value.trim() === previous) field.value = name;
      }
    }
    row.dataset.abilityName = name;
    refreshAbilityNames();
  });
  root.addEventListener('invalid', event => { event.target.closest('details').open = true; }, true);
  render({ ...savedEdits, abilities: Ledger.profileAbilityEdits(initialProfile, savedEdits) });
  return {
    changes: () => Ledger.normalizeProfileEdits(changes()),
    rebase(profile) {
      if (profile === currentProfile) return;
      const edits = changes();
      currentProfile = profile;
      defaults = Ledger.profileDefaults(profile);
      render(edits);
    },
  };
}
