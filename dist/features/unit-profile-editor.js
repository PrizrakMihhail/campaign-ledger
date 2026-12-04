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
  let drag;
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

  function addRow(kind, data, open = false) {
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
    const name = (ability ? data?.name : data?.[0]) || '';
    target.insertAdjacentHTML('beforeend', `<div class="profile-row" data-profile-row="${id}" data-profile-row-type="${title}" data-profile-row-name="${escape(name)}">
      <button type="button" class="button secondary profile-drag-handle" data-profile-drag aria-label="Reorder ${escape(name || title)}" title="Drag or use the arrow keys">⠿</button>
      <details class="profile-row-details"${open ? ' open' : ''}><summary>${escape(name || title)}</summary><div class="profile-fields">${markup}</div>
      <div class="actions"><button type="button" class="button link" data-profile-action="up">Move up</button><button type="button" class="button link" data-profile-action="down">Move down</button>
      <button type="button" class="button link" data-profile-action="remove">Remove ${title.toLowerCase()}</button></div></details></div>`);
    return target.lastElementChild;
  }

  function moveRow(row, before, focus) {
    const after = row.nextElementSibling;
    if (before === row || before === after) return;
    const parent = row.parentNode;
    rememberUndo(() => { parent.insertBefore(row, after); focus.focus(); });
    parent.insertBefore(row, before);
    focus.focus({ preventScroll: true });
  }

  function updateDropTarget(y) {
    const rows = [...drag.row.parentNode.children].filter(row => row !== drag.row);
    const target = rows.find(row => {
      const bounds = row.getBoundingClientRect();
      return y < bounds.top + bounds.height / 2;
    });
    drag.marker?.removeAttribute('data-profile-drop');
    drag.marker = target || rows.at(-1);
    drag.marker?.setAttribute('data-profile-drop', target ? 'before' : 'after');
    drag.before = target ?? null;
  }

  root.addEventListener('pointerdown', event => {
    const handle = event.target.closest('[data-profile-drag]');
    if (!handle || !event.isPrimary || event.button !== 0) return;
    const row = handle.closest('.profile-row');
    drag = { row, handle, pointer: event.pointerId, startY: event.clientY };
    handle.setPointerCapture(event.pointerId);
  });
  root.addEventListener('pointermove', event => {
    if (event.pointerId !== drag?.pointer || (!drag.marker && Math.abs(event.clientY - drag.startY) < 5)) return;
    const scroller = root.closest('dialog');
    const bounds = scroller?.getBoundingClientRect();
    if (bounds && event.clientY < bounds.top + 55) scroller.scrollBy(0, -16);
    if (bounds && event.clientY > bounds.bottom - 55) scroller.scrollBy(0, 16);
    updateDropTarget(event.clientY);
  });
  function finishDrag(event) {
    if (event.pointerId !== drag?.pointer) return;
    const { row, handle, marker, before } = drag;
    drag = null;
    marker?.removeAttribute('data-profile-drop');
    if (marker && event.type === 'pointerup') moveRow(row, before, handle);
  }
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) root.addEventListener(type, finishDrag);
  root.addEventListener('keydown', event => {
    const handle = event.target.closest('[data-profile-drag]');
    if (!handle || !['ArrowUp', 'ArrowDown'].includes(event.key)) return;
    event.preventDefault();
    const row = handle.closest('.profile-row');
    const sibling = event.key === 'ArrowUp' ? row.previousElementSibling : row.nextElementSibling;
    if (sibling) moveRow(row, event.key === 'ArrowUp' ? sibling : sibling.nextElementSibling, handle);
  });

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
      if (action === 'remove') {
        rememberUndo(() => {
          parent.insertBefore(row, after);
          refreshAbilityNames();
          trigger.focus();
        });
        const fallback = parent.closest('details').querySelector('summary');
        row.remove();
        (next?.querySelector('summary') || fallback).focus();
        refreshAbilityNames();
      } else {
        moveRow(row, action === 'up' ? sibling : sibling.nextElementSibling, trigger);
      }
    } else {
      const row = action === 'path' ? addRow('abilities', { kind: 'Path upgrade' }, true) : addRow(action, undefined, true);
      row.querySelector('input').focus();
    }
  });
  root.addEventListener('change', event => {
    const row = event.target.closest('[data-profile-row]');
    if (!row || !['name', '0'].some(key => event.target.name === `${row.dataset.profileRow}-${key}`)) return;
    const previous = row.dataset.profileRowName;
    const name = event.target.value.trim();
    if (row.dataset.profileRowType === 'Ability' && previous && name) {
      for (const field of root.querySelectorAll('[data-weapon-ability]')) {
        if (field.value.trim() === previous) field.value = name;
      }
    }
    row.dataset.profileRowName = name;
    row.querySelector('summary').textContent = name || row.dataset.profileRowType;
    row.querySelector('[data-profile-drag]').setAttribute('aria-label', `Reorder ${name || row.dataset.profileRowType}`);
    refreshAbilityNames();
  });
  root.addEventListener('invalid', event => {
    for (let section = event.target.closest('details'); section && root.contains(section); section = section.parentElement.closest('details')) section.open = true;
  }, true);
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
