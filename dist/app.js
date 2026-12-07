'use strict';

const main = document.querySelector('#main');
const importFile = document.querySelector('#import-file');
const warscrollImportFile = document.querySelector('#import-warscroll-file');
const menuToggle = document.querySelector('#menu-toggle');
const signInReturnKey = 'ptg_sign_in_return';
const pages = {
  overview: ['Overview', 'overview', overview], warbands: ['Warbands', 'shield', warbands], battles: ['Battles', 'battle', battles],
  'arcane-tome': ['Arcane Tome', 'spell', arcaneTome],
  treasury: ['Treasury', 'coin', campaignTreasury], 'battlepack-actions': ['Battlepack Actions', 'book', campaignBattlepackActions],
  'battle-view': ['Battle View', null, battleView],
  quests: ['Quests', 'flag', quests], chronicle: ['Chronicle', 'book', chronicle], settings: ['Settings', 'settings', settings],
};

function commit(message, page, alreadySaved = false) {
  const saved = alreadySaved ? CampaignStore.available : CampaignStore.save();
  if (page && currentPage() !== page) location.hash = managedLedgerRoute() ? ledgerHash(page) : page;
  else render();
  if (saved) tell(message);
  else tell(CampaignStore.conflict ? 'Another tab changed this campaign. Export your changes before reloading.' : 'Browser storage is unavailable. Export a backup to keep your changes.', true);
}

function currentPage() {
  const hash = location.hash.slice(1);
  if (/^campaign-management(?:\/|$)/.test(hash)) return 'campaign-management';
  const managed = managedLedgerRoute();
  if (managed) return Object.hasOwn(pages, managed.page) ? managed.page : 'overview';
  const battle = battleSessionRoute();
  if (battle) {
    const available = CampaignStore.campaigns.some(entry => entry.id === battle.campaignId);
    if (available && CampaignStore.selectedId !== battle.campaignId) CampaignStore.select(battle.campaignId);
    return available ? 'battle-view' : 'campaigns';
  }
  if (!hash || hash === 'campaigns' || !CampaignStore.data) return 'campaigns';
  return Object.hasOwn(pages, hash) ? hash : 'overview';
}

function updateLedgerStatus() {
  const managed = ManagedLedger.current;
  const cloudError = managed ? Boolean(managed.error) : Account.user && ['error', 'conflict'].includes(CampaignCloud.state);
  const error = managed ? managed.error : cloudError ? CampaignCloud.error : '';
  const status = !CampaignStore.available ? 'Changes need a backup' : managed?.conflict ? 'Cloud conflict' :
    managed?.saving ? 'Syncing…' : managed?.error ? 'Cloud sync error' : managed?.dirty ? 'Cloud save pending' :
      managed ? 'Cloud synced' : Account.user ? CampaignCloud.label : 'Saved in this browser';
  const action = managed?.conflict === 'cloud' ? button('Resolve conflict', 'managed-ledger-conflict')
    : managed?.dirty && managed.error && !managed.conflict ? button('Retry sync', 'retry-managed-sync') : '';
  const markup = `<p class="save-info${CampaignStore.available && !cloudError ? '' : ' unsaved'}"${error ? ` title="${escape(error)}"` : ''}>${escape(status)}</p>${action}`;
  document.querySelector('#sidebar-bottom').innerHTML = markup;
  const mobile = document.querySelector('#managed-ledger-status');
  if (mobile) mobile.innerHTML = markup;
}

function openManagedLedger(id) {
  location.hash = ledgerHash('overview', id);
}

function managedLedgerChanged(id, loaded) {
  if (managedLedgerRoute()?.id !== id) return;
  if (loaded) render();
  else if (CampaignStore.data) updateLedgerStatus();
}

function render() {
  const page = currentPage();
  if (page !== 'campaigns' || !Account.user) resetCampaignSelectionMemberships();
  if (page === 'battle-view') renderedBattleHash = location.hash;
  if ((battleViewExpanded || document.fullscreenElement) && (!CampaignStore.data || !canUseBattleViewFullscreen(page))) closeBattleViewFullscreen();
  const managed = managedLedgerRoute();
  const entry = managed && ManagedLedger.load(managed.id, managedLedgerChanged);
  const shell = document.querySelector('.shell');
  shell.classList.toggle('setup-shell', page === 'campaigns' || page === 'campaign-management' || Boolean(managed && !entry?.data));
  shell.classList.toggle('battle-view-shell', page === 'battle-view');
  shell.classList.toggle('battle-standalone-shell', page === 'battle-view' && battleSessionRoute()?.matchId === 'standalone');
  if (page === 'campaign-management') {
    const campaignId = location.hash.split('/')[1] || '';
    CampaignManagement.render(main, {
      campaignId, onStart: () => startCampaign({ managed: true }), onOpenLedger: openManagedLedger,
      onOpenLegacy: id => actions['open-campaign'](id),
      onOpenCampaign: id => { location.hash = id ? `#campaign-management/${id}` : '#campaign-management'; },
    });
    document.title = 'Campaign Management · Path to Glory';
    return;
  }
  if (managed && !entry?.data) {
    const back = pageLink('Campaign Management', `campaign-management/${managed.id}`, 'settings');
    let body;
    if (!Account.ready || entry?.loading) body = '<p class="copy" role="status">Loading ledger…</p>';
    else if (!Account.user) body = empty('Sign in to open this ledger', '', accountControls());
    else body = empty('Ledger could not be opened', entry?.error, button('Retry', 'retry-managed-ledger'));
    main.innerHTML = heading('Campaign Ledger', '', back) + body;
    document.title = 'Campaign Ledger · Path to Glory';
    return;
  }
  if (page === 'campaigns') {
    loadCampaignSelectionMemberships();
    main.innerHTML = campaignSelection();
    document.title = 'Campaigns · Path to Glory';
    return;
  }
  const navPage = page === 'battle-view' ? 'warbands' : page;
  const managementPage = managed ? `campaign-management/${managed.id}` : 'campaign-management';
  document.querySelector('.brand').setAttribute('href', ledgerHash('overview'));
  document.querySelector('#nav').innerHTML = Object.entries(pages).filter(([key, [, glyph]]) => glyph &&
    (key !== 'battlepack-actions' || CampaignEconomy.pack(CampaignStore.data.campaign)))
    .map(([key, [label, glyph]]) => {
      const pending = key === 'battles' && pendingBattleReviews().length;
      return `<a class="nav-link${pending ? ' pending-aftermath' : ''}" href="${ledgerHash(key)}"${navPage === key ? ' aria-current="page"' : ''}>${icon(glyph)}${label}${pending ? '<span class="meta">Review pending</span>' : ''}</a>`;
    }).join('') +
    `<a class="nav-link" href="#${managementPage}">${icon('settings')}Campaign Management</a>` +
    button('Export backup', 'export', { type: 'secondary mobile-menu-backup', glyph: 'download' });
  const selected = viewedArmy();
  const options = armyOptions().map(([id, label]) => [id, id === CampaignStore.data.activeWarbandId ? `${label} (Active)` : label]);
  if (!activeArmy()) options.unshift(['', 'Choose a warband']);
  const picker = CampaignStore.data.armies.length && !battleSessionRoute() ? select('Warband', 'view-warband', options, selected?.id ?? '') : '';
  document.querySelector('#topbar').innerHTML = `<div class="crumb"><span>Campaign</span><span aria-hidden="true">/</span><strong>${pages[page][0]}</strong></div>
    <div class="topbar-controls">${picker}${button('Export backup', 'export', { glyph: 'download' })}<div class="account-controls">${accountControls({ ledgerSync: !managed })}</div></div>
    ${managed ? '<div id="managed-ledger-status"></div>' : ''}`;
  updateLedgerStatus();
  main.innerHTML = pages[page][2]();
  if (managed) void loadConnectedCampaign();
  document.title = `${pages[page][0]} · Path to Glory`;
  if (page === 'warbands' && selected) queueMicrotask(() => {
    if (currentPage() === 'warbands' && viewedArmy() === selected) reviewBasePointChanges(selected, { automatic: true });
  });
}

function removeRecord(records, record, title, description, beforeRemove) {
  confirmDialog(title, description, 'Delete record', () => {
    const index = records.indexOf(record);
    if (index < 0) return ['Record is already gone.'];
    if (beforeRemove) beforeRemove();
    records.splice(index, 1);
    return ['Record deleted.'];
  });
}

function selectWarband(id) {
  if (id && !army(id)) return;
  viewedArmyId = id === CampaignStore.data.activeWarbandId ? '' : id;
  render();
}

function resetCampaignView() {
  openBattleSession = undefined;
  viewedArmyId = '';
  battleViewTab = 'tracker';
  clearBattleViewChanges();
  resetBattleFilters();
}

function setMobileMenu(open) {
  menuToggle.setAttribute('aria-expanded', String(open));
  menuToggle.setAttribute('aria-label', open ? 'Close navigation' : 'Open navigation');
}

const mobileMenuOpen = () => menuToggle.getAttribute('aria-expanded') === 'true';
menuToggle.addEventListener('click', () => setMobileMenu(!mobileMenuOpen()));

document.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || dialog.open || !mobileMenuOpen()) return;
  event.preventDefault();
  setMobileMenu(false);
  menuToggle.focus();
});

const actions = {
  'retry-campaign-memberships': () => { resetCampaignSelectionMemberships(); render(); },
  'review-base-points': () => reviewBasePointChanges(viewedArmy()),
  ...arcaneTomeActions,
  'leave-battle-view': leaveBattleView,
  'battle-view-fullscreen': toggleBattleViewFullscreen,
  'start-stage-battle': startStageBattle,
  'select-battle-round': selectBattleRound,
  'review-battle-round': reviewBattleRound,
  'adjust-battle-unit': (_id, trigger) => adjustBattleCounter(trigger, updateBattleView),
  'adjust-battle-round': (_id, trigger) => adjustBattleCounter(trigger, updateBattleRound),
  'adjust-battle-quest': (_id, trigger) => adjustBattleCounter(trigger, updateBattleQuestPoints),
  'resolve-conflict': () => CampaignCloud.showConflict(),
  'resolve-cloud': () => {
    dialog.close();
    CampaignCloud.useCloud();
  },
  'resolve-local': () => {
    dialog.close();
    CampaignCloud.useLocal();
  },
  'retry-managed-ledger': () => {
    const managed = managedLedgerRoute();
    if (managed) ManagedLedger.retry(managed.id);
    render();
  },
  'retry-managed-sync': () => ManagedLedger.flush(managedLedgerRoute()?.id),
  'import-managed-army': importManagedArmy,
  'managed-ledger-conflict': () => viewDialog('Ledger sync conflict', '<p class="copy">Your browser and cloud versions both changed. Choose which version to keep. Export a backup first if you need both versions.</p>',
    button('Use cloud version', 'managed-resolve-cloud') + button('Use local version', 'managed-resolve-local', { type: 'danger' })),
  'managed-resolve-cloud': () => resolveManagedLedger(false),
  'managed-resolve-local': () => resolveManagedLedger(true),
  'sign-in': async () => {
    if (currentPage() === 'campaign-management' || managedLedgerRoute()) {
      try { sessionStorage.setItem(signInReturnKey, location.hash); } catch { /* The campaign menu is still available after sign-in. */ }
    }
    try { await Account.signIn(); }
    catch (error) {
      try { sessionStorage.removeItem(signInReturnKey); } catch { /* Browser storage is optional here. */ }
      tell(`Sign-in could not start. ${error.message}`, true);
    }
  },
  'sign-out': async () => {
    try {
      const managed = managedLedgerRoute();
      if (managed) await ManagedLedger.flush(managed.id);
      await Account.signOut();
      tell('Signed out. Campaigns remain saved in this browser.');
    } catch (error) {
      tell(`Sign-out failed. ${error.message}`, true);
    }
  },
  start: () => startCampaign({ managed: Boolean(Account.user) }),
  'remove-campaign': campaignRemovalDialog,
  'confirm-remove-campaign': async id => {
    const entry = CampaignStore.campaigns.find(campaign => campaign.id === id);
    if (!entry) return;
    dialog.close();
    try {
      if (Account.user) {
        if (typeof CampaignCloud.deleteCampaign !== 'function') throw new Error('The app update is incomplete. Reload the page and try again.');
        await CampaignCloud.deleteCampaign(id);
      }
      if (!CampaignStore.remove(id)) throw new Error('The browser copy could not be removed.');
      resetCampaignView();
      location.hash = 'campaigns';
      render();
      tell('Campaign deleted.');
    } catch (error) {
      tell(`Campaign could not be deleted. ${error.message}`, true);
    }
  },
  'open-campaign': id => {
    if (!CampaignStore.select(id)) return;
    resetCampaignView();
    location.hash = 'overview';
  },
  export: exportBackup,
  'export-datacards': exportDatacards,
  'import-army': importArmyForm,
  'import-warscroll': () => warscrollImportFile.click(),
  'export-warscroll': exportWarscroll,
  'view-datacards': () => viewWarbandDatacards(viewedArmy()),
  'view-unit-datacard': id => {
    const warband = viewedArmy();
    const unit = warband?.units.find(item => item.id === id);
    if (unit) viewWarbandDatacards(warband, unit);
  },
  'profile-library': () => viewProfileLibrary(true),
  'back-to-profile-library': () => viewProfileLibrary(),
  'view-catalogue-datacard': viewCatalogueDatacard,
  import: () => importFile.click(),
  print: () => {
    if (currentPage() === 'overview') window.print();
    else {
      window.addEventListener('hashchange', () => window.print(), { once: true });
      location.hash = ledgerHash('overview');
    }
  },
  close: requestDialogClose,
  'new-warband': () => warbandForm(),
  'edit-warband': () => warbandForm(viewedArmy()),
  'remove-warband': () => removeWarband(viewedArmy()),
  'import-warband-rules': () => warbandImportForm(viewedArmy()),
  'import-trait-list': () => traitListImportForm(viewedArmy()),
  'make-active-warband': () => {
    const a = viewedArmy();
    if (!a || a.archived) return;
    CampaignStore.data.activeWarbandId = a.id;
    viewedArmyId = '';
    commit(`${a.name} is now the Active warband.`);
  },
  'archive-warband': () => {
    const a = viewedArmy();
    a.archived = !a.archived;
    if (a.archived && a.id === CampaignStore.data.activeWarbandId) {
      CampaignStore.data.activeWarbandId = Ledger.latestWarband(CampaignStore.data.armies)?.id ?? '';
      viewedArmyId = CampaignStore.data.activeWarbandId ? '' : a.id;
    }
    if (!a.archived && !activeArmy()) {
      CampaignStore.data.activeWarbandId = a.id;
      viewedArmyId = '';
    }
    commit(a.archived ? 'Warband archived.' : 'Warband restored.');
  },
  'new-unit': () => unitForm(viewedArmy()),
  'new-battle-trait': () => battleTraitForm(viewedArmy()),
  'edit-battle-trait': id => {
    const a = viewedArmy();
    const trait = a.battleTraits.find(item => item.id === id);
    if (trait) battleTraitForm(a, trait);
  },
  'remove-battle-trait': id => {
    const traits = viewedArmy().battleTraits;
    removeRecord(traits, traits.find(trait => trait.id === id), 'Delete battle trait?', 'This removes the trait from the warband and its datacard export.');
  },
  'record-battle-view': (_id, trigger) => {
    const a = battleViewArmy();
    const session = getBattleSession();
    if (a && !a.archived && session && !session.closed && !battleSessionReport(session)) {
      return openBattleForm(undefined, battleViewSeed(a, CampaignStore.data.battles, session), trigger);
    }
  },
  'battle-view-tab': selectBattleViewTab,
  'new-anvil-hero': () => unitForm(viewedArmy(), undefined, { anvilHero: true }),
  'edit-unit': id => unitForm(viewedArmy(), viewedArmy().units.find(u => u.id === id)),
  'unit-history': id => unitHistory(viewedArmy(), viewedArmy().units.find(u => u.id === id)),
  'remove-unit': id => {
    const a = viewedArmy();
    const u = a.units.find(unit => unit.id === id);
    if (!u) return;
    confirmDialog(`Remove ${u.name}?`, 'The unit will be removed from the roster. Its Renown and Battle Scars will remain in the battle history.', 'Remove unit', () => {
      removeRosterUnit(a, u);
      return ['Record deleted.'];
    });
  },
  'new-resource': kind => resourceForm(viewedArmy(), undefined, kind),
  'spend-glory': spendGloryForm,
  'purchase-battlepack-action': battlepackPurchase,
  'construct-building': constructBuilding,
  'edit-resource': id => resourceForm(viewedArmy(), viewedArmy().ledger.find(item => item.id === id)),
  'remove-resource': id => {
    const list = viewedArmy().ledger;
    removeRecord(list, list.find(item => item.id === id && !item.source), 'Delete adjustment?', 'The warband’s balance will be recalculated.');
  },
  'new-battle': (_id, trigger) => openBattleForm(undefined, undefined, trigger),
  'review-shared-battle': reviewConnectedBattle,
  'preview-connected-opponent': previewConnectedOpponent,
  'edit-battle': (id, trigger) => openBattleForm(CampaignStore.data.battles.find(b => b.id === id), undefined, trigger),
  'view-battle': id => viewBattle(CampaignStore.data.battles.find(b => b.id === id)),
  'remove-battle': id => removeRecord(CampaignStore.data.battles, CampaignStore.data.battles.find(b => b.id === id), 'Delete battle?', 'This removes the result and its linked resource changes, Renown awards, and Battle Scars.'),
  'new-quest': () => questForm(viewedArmy()),
  'edit-quest': id => questForm(viewedArmy(), viewedArmy().quests.find(q => q.id === id)),
  'complete-quest': id => {
    const a = viewedArmy();
    const q = Ledger.activeQuest(a);
    if (!q || q.id !== id) return;
    q.status = 'Completed';
    if (q.target) q.progress = Math.max(q.progress, q.target - Ledger.questBattlePoints(CampaignStore.data.battles, a.id, q.id));
    commit('Quest completed.');
  },
  'forfeit-quest': id => {
    const a = viewedArmy();
    const quest = Ledger.activeQuest(a);
    if (!quest || quest.id !== id) return;
    confirmDialog(`Forfeit ${quest.title}?`, 'Progress stays in your quest history and you can start another quest.', 'Forfeit', () => {
      quest.status = 'Forfeited';
      return ['Quest forfeited.', 'quests'];
    });
  },
  'remove-quest': id => {
    const list = viewedArmy().quests;
    removeRecord(list, list.find(q => q.id === id), 'Delete quest?', 'This removes the quest, its progress, and reward notes.');
  },
  'new-entry': () => entryForm(),
  'edit-entry': id => entryForm(CampaignStore.data.entries.find(e => e.id === id)),
  'remove-entry': id => removeRecord(CampaignStore.data.entries, CampaignStore.data.entries.find(e => e.id === id), 'Delete chronicle entry?', 'This removes this entry from the campaign chronicle.'),
};

async function openBattleForm(existing, seed, trigger) {
  if (seed?.session) {
    battleForm(existing, seed);
    return;
  }
  const managed = managedLedgerRoute();
  if (!managed || existing?.reviewKey) {
    battleForm(existing, seed);
    return;
  }
  const data = CampaignStore.data;
  const openHash = location.hash;
  let members = [];
  if (trigger) trigger.disabled = true;
  let campaign;
  try { [members, campaign] = await Promise.all([ManagedCampaigns.listOpponents(managed.id), loadConnectedCampaign(true)]); }
  catch { tell('Campaign opponents could not be loaded. You can enter an external opponent.', true); }
  finally { if (trigger) trigger.disabled = false; }
  if (location.hash === openHash && CampaignStore.data === data) battleForm(existing, seed, members, undefined, campaign);
}

async function resolveManagedLedger(useLocal) {
  const managed = managedLedgerRoute();
  if (!managed) return;
  dialog.close();
  try {
    await ManagedLedger.resolve(managed.id, useLocal);
    if (managedLedgerRoute()?.id === managed.id) render();
  } catch (error) {
    tell(error.message, true);
  }
}

document.addEventListener('click', event => {
  const ruleLink = event.target.closest('[data-weapon-rule]');
  if (ruleLink) {
    event.preventDefault();
    const ability = ruleLink.closest('.datacard')?.querySelector(`[data-card-ability="${ruleLink.dataset.weaponRule}"]`);
    ability?.scrollIntoView({ block: 'center' });
    ability?.focus({ preventScroll: true });
    return;
  }
  const pageLink = event.target.closest('a[href^="#"]');
  if (pageLink && pageLink.target !== '_blank' && !event.ctrlKey && !event.metaKey && !event.shiftKey && requestBattleViewExit(pageLink.getAttribute('href'))) {
    event.preventDefault();
    return;
  }
  const navItem = event.target.closest('#nav a, #nav button, .brand');
  if (mobileMenuOpen() && (navItem || !event.target.closest('.sidebar'))) {
    setMobileMenu(false);
    if (navItem) menuToggle.focus();
  }
  const trigger = event.target.closest('[data-action]');
  if (trigger) actions[trigger.dataset.action]?.(trigger.dataset.id, trigger);
  if (event.target === dialog) {
    const box = dialog.getBoundingClientRect();
    if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) requestDialogClose();
  }
  if (event.target.closest('.skip-link')) {
    event.preventDefault();
    main.focus();
    main.scrollIntoView();
  }
});

document.addEventListener('submit', async event => {
  const form = event.target;
  if (form.id === 'standalone-battle-form') {
    event.preventDefault();
    const values = new FormData(form);
    try {
      const warband = battleViewArmy();
      const previous = values.has('previous') ? warband : undefined;
      createBattleSession(location.hash, { name: required(values.get('opponent'), 'Opponent name') },
        { battleplan: values.get('battleplan').trim(), carriedDraft: Boolean(previous) }, previous);
      render();
      main.focus({ preventScroll: true });
    } catch (error) { tell(error.message, true); }
    return;
  }
  if (!['editor-form', 'settings-form'].includes(form.id)) return;
  event.preventDefault();
  const values = Object.fromEntries(new FormData(form));
  try {
    if (form.id === 'settings-form') {
      CampaignStore.data.campaign = campaignValues(values);
      commit('Campaign details saved.');
    } else {
      const submit = dialogEditor();
      if (!submit) return;
      if (form.dataset?.saving) return;
      let result = submit(values, form);
      const asynchronous = Boolean(result?.then);
      if (asynchronous) {
        form.dataset.saving = 'true';
        const submitButton = form.querySelector('button[type="submit"]');
        if (submitButton) submitButton.disabled = true;
        try { result = await result; }
        finally {
          delete form.dataset.saving;
          if (submitButton) submitButton.disabled = false;
        }
      }
      if (form === dialog.querySelector('#editor-form') || !asynchronous) dialog.close();
      if (Array.isArray(result)) commit(...result);
    }
  } catch (error) {
    const message = form.querySelector('.form-error');
    if (!message) tell(error.message, true);
    else {
      message.hidden = false;
      message.textContent = error.message;
      message.scrollIntoView({ block: 'nearest' });
    }
  }
});

main.addEventListener('keydown', navigateBattleViewTabs);
bindBattleViewSwipe(main);
main.addEventListener('input', event => {
  const input = event.target;
  if (input.name === 'query') updateFilters(event);
  if (input.hasAttribute('data-battle-quest-points')) updateBattleQuestPoints(input);
  if (input.type === 'number' && input.hasAttribute('data-battle-counter')) updateBattleView(input);
  if (input.type === 'number' && input.closest?.('[data-battle-round]')) updateBattleRound(input);
});

document.addEventListener('change', event => {
  const input = event.target;
  if (input.hasAttribute('data-card-theme-choice')) setCardTheme(input.value);
  if (input.hasAttribute('data-battle-quest-points')) updateBattleQuestPoints(input);
  if (input.hasAttribute('data-battle-counter')) updateBattleView(input, true);
  if (input.closest('[data-battle-round]')) updateBattleRound(input);
  if (input.closest('#battle-filters') && input.name !== 'query') updateFilters(event);
  if (input.id === 'field-view-warband') {
    selectWarband(input.value);
    document.querySelector('#field-view-warband')?.focus();
  }
  if (input.name === 'pack' && input.form?.elements.resource) {
    const resource = input.form.elements.resource;
    if (!resource.value.trim() || [...Ledger.packs.values()].includes(resource.value)) resource.value = Ledger.packs.get(input.value) ?? '';
  }
});

warscrollImportFile.addEventListener('change', async () => {
  const file = warscrollImportFile.files[0];
  const warband = viewedArmy();
  warscrollImportFile.value = '';
  if (!file || !warband) return;
  try {
    const imported = readWarscrollFile(JSON.parse(await file.text()));
    if (viewedArmy() !== warband || currentPage() !== 'warbands') throw new Error('Return to the destination warband and try again.');
    unitForm(warband, undefined, { imported });
  } catch (error) {
    tell(`Warscroll could not be imported. ${error.message}`, true);
  }
});

importFile.addEventListener('change', async () => {
  const file = importFile.files[0];
  importFile.value = '';
  if (!file) return;
  try {
    const incoming = Ledger.normalize(JSON.parse(await file.text()));
    const summary = `This backup has ${incoming.armies.length} warbands and ${incoming.battles.length} battles.`;
    confirmDialog(`Import ${incoming.campaign.name}?`, `${summary} It will be added as a separate campaign.`, 'Import campaign', () => {
      for (const battle of incoming.battles) {
        delete battle.shared;
        delete battle.opponentMemberId;
        delete battle.opponentCampaignArmyId;
        delete battle.pairingId;
        delete battle.reviewKey;
      }
      CampaignStore.add(incoming);
      resetCampaignView();
      if (managedLedgerRoute()) {
        if (!CampaignStore.saveLocal()) tell('Browser storage is unavailable. Export a backup to keep your changes.', true);
        else tell('Campaign imported.');
        location.hash = '#overview';
        return;
      }
      return ['Campaign imported.', 'overview'];
    });
  } catch (error) {
    tell(`Backup could not be imported. ${error.message}`, true);
  }
});

let renderedBattleHash = '';
let openLedgerId = managedLedgerRoute()?.id;
window.setInterval?.(() => {
  if (!document.hidden && !dialog.open && managedLedgerRoute()) void loadConnectedCampaign(true);
}, 30000);
window.addEventListener('hashchange', () => {
  if (battleViewShouldWarn(location.hash)) {
    const target = location.hash || '#campaigns';
    history.replaceState(null, '', renderedBattleHash || ledgerHash('battle-view', openLedgerId || ''));
    requestBattleViewExit(target);
    return;
  }
  if (location.hash !== renderedBattleHash) openBattleSession = undefined;
  const nextLedgerId = managedLedgerRoute()?.id;
  if (nextLedgerId !== openLedgerId) {
    if (openLedgerId) void ManagedLedger.flush(openLedgerId);
    openLedgerId = nextLedgerId;
    resetCampaignView();
    if (nextLedgerId) {
      const currentLedger = () => managedLedgerRoute()?.id === nextLedgerId && !dialog.open;
      void ManagedLedger.refreshDetails(nextLedgerId, currentLedger).then(refreshed => {
        if (refreshed && currentLedger()) render();
      }).catch(() => {});
    }
  }
  if (mobileMenuOpen()) setMobileMenu(false);
  render();
  window.scrollTo(0, 0);
  main.focus({ preventScroll: true });
});

window.addEventListener('storage', event => {
  if (event.key && event.key === openBattleSession?.key) {
    if (dialog.open) {
      tell('This game changed in another tab. Reopen this dialog to see the latest score.', true);
      return;
    }
    openBattleSession = undefined;
    clearBattleViewChanges();
    render();
    return;
  }
  if (!CampaignStore.matchesStorageKey(event.key)) return;
  if (!managedLedgerRoute() && (dialog.open || !CampaignStore.available || document.activeElement?.closest('#settings-form'))) {
    CampaignStore.flagConflict();
    tell('This campaign changed in another tab. Export any unsaved work before reloading.', true);
    return;
  }
  try {
    CampaignStore.acceptExternalValue(event.newValue);
    if (managedLedgerRoute()) return;
    resetCampaignView();
    render();
  } catch {
    CampaignStore.flagConflict();
    tell('The campaign in another tab could not be loaded.', true);
  }
});

document.querySelector('#brand-mark').innerHTML = icon('shield');
menuToggle.innerHTML = icon('menu') + icon('close');
setMobileMenu(false);
CampaignStore.migrate();
render();
CampaignCloud.initialize(() => {
  if (!managedLedgerRoute()) render();
});
let ledgerAccountId = '';
Account.initialize(() => {
  const userId = Account.user?.id ?? '';
  if (userId !== ledgerAccountId) {
    ManagedLedger.clear();
    if (openBattleSession?.route.managed) {
      openBattleSession = undefined;
      clearBattleViewChanges();
    }
  }
  ledgerAccountId = userId;
  if (userId) {
    try {
      const returnHash = sessionStorage.getItem(signInReturnKey);
      if (returnHash) {
        sessionStorage.removeItem(signInReturnKey);
        if (!location.hash && (/^#campaign-management(?:\/|$)/.test(returnHash) || managedLedgerRoute(returnHash))) {
          location.hash = returnHash;
        }
      }
    } catch { /* The campaign menu is available when storage is disabled. */ }
  }
  CampaignCloud.setAccount(Account.user);
  render();
});
