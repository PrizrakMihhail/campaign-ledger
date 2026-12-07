'use strict';

function overview() {
  const c = CampaignStore.data.campaign;
  const a = viewedArmy();
  const activeQuests = a?.quests.filter(q => q.status === 'Active') ?? [];
  const completed = a?.quests.filter(q => q.status === 'Completed').length ?? 0;
  const recentBattles = warbandBattles(a);
  const rostered = a?.units.filter(unit => Ledger.rosterStatus(unit, a.id, CampaignStore.data.battles) !== 'Retired').length ?? 0;
  const cards = [
    ['shield', 'Rostered units', rostered, a?.name ?? 'No warband selected'],
    ['swords', 'Battles played', recentBattles.length, a ? `${Ledger.record(CampaignStore.data, a.id).Victory} wins for ${a.name}` : 'Battle history'],
    ['coin', Ledger.gloryPoints, a ? Ledger.balance(CampaignStore.data, a) : 0, a ? a.name : 'Warband balance'],
    ['flag', 'Active quests', activeQuests.length, `${completed} completed`],
  ];
  const stats = cards.map(([glyph, title, number, caption]) => `<div class="stat"><div class="stat-head">${icon(glyph)}${escape(title)}</div><strong class="stat-value">${fmt(number)}</strong><p class="meta">${escape(caption)}</p></div>`).join('');
  const canBattle = a && !a.archived;
  const recent = recentBattles.length ? recentBattles.slice(0, 4).map(b => battleRow(b, a.id)).join('')
    : empty('No battles recorded', canBattle ? 'Log the first result and its aftermath.' : '');
  const quests = activeQuests.length ? activeQuests.map(q => `<div class="list-item"><a href="${ledgerHash('quests')}" class="list-button row">${tile('flag')}<strong class="row-title">${escape(q.title)}</strong></a>${questProgress(a, q)}</div>`).join('') : empty('No active quests', '');
  const shared = connectedCampaign();
  const resume = canBattle && Aftermath.hasDraft({ primary: a.id });
  const start = !a ? add('Create warband', 'new-warband') : canBattle && !(shared && resume)
    ? add(resume ? 'Resume aftermath' : 'Record battle', 'new-battle') : '';
  return `<section class="hero"><div class="hero-content"><div class="hero-kicker">${escape(c.pack)}</div><h1>${escape(c.name)}</h1>${c.location ? `<p class="meta">${escape(c.location)}</p>` : ''}<div class="actions">${canBattle ? battleViewLink() : ''}${start}${!a ? button('Import army', 'import-army') : ''}${pageLink('Campaign selection', 'campaigns')}</div></div></section>
    <div class="stats">${stats}</div>
    ${shared ? CampaignGames.nextActions(shared) : pendingBattleSection()}${connectedOverview()}
    <div class="layout overview-layout"><div class="stack">${section('Recent battles', recent, pageLink('View battles', 'battles'))}${section('Warband', a ? warbandRow(a) : empty('No warband selected', 'Select or create a warband.'), pageLink('View warband', 'warbands'))}</div>
    <div class="stack">${section('Active quests', quests, pageLink('All quests', 'quests'))}${c.notes ? section('Campaign notes', `<p class="copy muted">${escape(c.notes)}</p>`) : ''}</div></div>`;
}

function questProgress(a, q) {
  const points = (q.progress ?? 0) + Ledger.questBattlePoints(CampaignStore.data.battles, a.id, q.id);
  if (!q.target) return `<p class="meta">Quest Points · <strong>${fmt(points)}</strong></p>`;
  return `<div class="progress-caption meta"><span>Quest Points</span><strong>${fmt(points)} / ${fmt(q.target)}</strong></div><progress class="progress" max="${q.target}" value="${Math.min(points, q.target)}" aria-label="${escape(q.title)} progress"></progress>`;
}

function quests() {
  const a = viewedArmy();
  const active = Ledger.activeQuest(a);
  const title = heading('Quests', a?.name, a ? button('Add quest', 'new-quest', { type: 'primary', glyph: 'plus', disabled: Boolean(active) }) : '');
  if (!a) return title + empty('No warband selected', 'Select or create a warband to track its quests.', pageLink('View warbands', 'warbands'));
  const groups = Ledger.questStatuses.map(status => {
    const items = a.quests.filter(q => q.status === status);
    if (!items.length && status !== 'Active') return '';
    return section(`${status} quests`, items.length ? `<div class="cards">${items.map(q => `<article class="card"><div class="split"><h3>${escape(q.title)}</h3>${badge(q.status)}</div>${q.goal ? `<p class="copy muted">${escape(q.goal)}</p>` : ''}${questProgress(a, q)}${span('Reward', q.reward)}${q.notes ? `<p class="meta copy">${escape(q.notes)}</p>` : ''}<div class="actions">${button('Edit quest', 'edit-quest', { id: q.id })}${q.status === 'Active' ? button('Mark complete', 'complete-quest', { id: q.id, type: 'link' }) + button('Forfeit', 'forfeit-quest', { id: q.id, type: 'danger' }) : ''}</div></article>`).join('')}</div>` : empty('No active quests', 'Add an objective for this warband.'));
  }).join('');
  return title + `<div class="stack">${groups}</div>`;
}

function chronicle() {
  const a = viewedArmy();
  const entries = CampaignStore.data.entries.filter(entry => !entry.armyId || entry.armyId === a?.id).sort(Ledger.dateOrder);
  return heading('Chronicle', a?.name || 'Campaign-wide entries', add('Write entry', 'new-entry')) + section('Chronicle entries',
    entries.length ? entries.map(entry => `<article class="book-entry"><div class="split"><div><h3>${escape(entry.title)}</h3><p class="meta row-sub">${makeDate(entry.date)} · ${escape(army(entry.armyId)?.name || 'Campaign-wide')}</p></div>${button('Edit', 'edit-entry', { id: entry.id })}</div><p class="copy">${escape(entry.body)}</p></article>`).join('') : empty('No chronicle entries yet', 'Record a turning point, a rivalry, or a deed worth remembering.'));
}

function settings() {
  const c = CampaignStore.data.campaign;
  const managed = managedLedgerRoute();
  const details = managed ? `<p class="copy muted">${escape(c.name)} · ${escape(c.pack)}${c.location ? ` · ${escape(c.location)}` : ''}</p>
    <div class="actions">${pageLink('Campaign Management', `campaign-management/${managed.id}`, 'settings')}</div>`
    : `<form id="settings-form" class="form-grid">${campaignFields(c)}<div class="actions full"><button type="submit" class="button primary">Save campaign details</button></div></form>`;
  return heading('Settings', 'Campaign details and backups.') + `<div class="stack setting-panels">
    ${section('Campaign details', details)}
    ${managed && ManagedLedger.current?.armyImported === false ? section('Warband import',
      button('Import a warband from another campaign', 'import-managed-army', { glyph: 'plus' })) : ''}
    ${section('Your data', `<p class="copy muted">Campaign records are stored in this browser. Export a JSON backup to keep a copy or move the campaign to another browser.</p><div class="actions" style="margin-top:13px">${button('Export backup', 'export', { glyph: 'download' })}${button('Import backup', 'import')}${button('Print overview', 'print')}</div>`)}</div>`;
}

function campaignFields(c, { managed = false, creating = false, worldType, worldName } = {}) {
  const packs = [...Ledger.packs.keys()];
  if (!packs.includes(c.pack)) packs.push(c.pack);
  const worldOptions = !creating && !worldType
    ? [['', 'Keep current world style'], ...CampaignMap.worldOptions] : CampaignMap.worldOptions;
  const region = managed ? select('World type', 'location', worldOptions, worldType || (creating ? 'classic' : '')) +
    field('World name', 'worldName', worldName, { placeholder: 'Optional', maxLength: 80 }) : field('Region', 'location', c.location);
  const addons = `<fieldset class="full campaign-addons"><legend>Campaign add-ons</legend>
    ${managed ? `<label><input type="checkbox" name="addonMap"${!creating && CampaignAddons.mapEnabled(c) ? ' checked' : ''}> Campaign atlas</label>
    <p class="meta">Assign starting kingdoms, link games to provinces and track territory changes.</p>
    <label><input type="checkbox" name="addonBuildings"${c.addons?.buildings === true ? ' checked' : ''}> Province buildings</label>
    <p class="meta">Allow construction in controlled provinces while the atlas is enabled.</p>` : ''}
    <label><input type="checkbox" name="addonBattlepacks"${CampaignAddons.presetsEnabled(c) ? ' checked' : ''}> Battlepack presets</label>
    <p class="meta">Use the selected battlepack to guide aftermath, rewards and applicable progression.</p></fieldset>`;
  return field('Campaign name', 'name', c.name, { required: true, maxLength: managed ? 120 : 160 }) + select('Battlepack', 'pack', packs, c.pack) + region +
    field('Campaign Resource', 'resource', c.resource, { placeholder: 'Optional' }) + field('Roster points reference', 'pointsLimit', c.pointsLimit, { type: 'number', min: 1, required: true }) + addons + area('Campaign notes and house rules', 'notes', c.notes, 4);
}

function campaignAddonValues(values) {
  return { map: values.addonMap === 'on', battlepacks: values.addonBattlepacks === 'on', buildings: values.addonBuildings === 'on' };
}

function campaignValues(v) {
  const addons = { battlepacks: v.addonBattlepacks === 'on' };
  const resource = Ledger.resourceName(v.resource) || (addons.battlepacks ? Ledger.packs.get(v.pack) || '' : '');
  return { name: required(v.name, 'Campaign name'), pack: v.pack, location: v.location.trim(), resource, pointsLimit: whole(v.pointsLimit, 'Roster points reference', 1), notes: v.notes.trim(), addons };
}

const newCampaignDefaults = () => ({ ...Ledger.blank().campaign, name: '' });

let campaignSelectionMemberships;

function resetCampaignSelectionMemberships() {
  campaignSelectionMemberships = undefined;
}

function loadCampaignSelectionMemberships() {
  const userId = Account.user?.id;
  if (!userId || campaignSelectionMemberships?.userId === userId) return;
  const state = { userId };
  campaignSelectionMemberships = state;
  ManagedCampaigns.list().then(campaigns => { state.campaigns = campaigns; })
    .catch(error => { state.error = error.message; })
    .finally(() => {
      if (campaignSelectionMemberships === state && Account.user?.id === userId && currentPage() === 'campaigns') render();
    });
}

function campaignSelection() {
  const memberships = Account.user && campaignSelectionMemberships?.userId === Account.user.id
    ? campaignSelectionMemberships : null;
  const managedCards = (memberships?.campaigns ?? []).map(({ id, settings }) => `<article class="card campaign-option">
    <div><p class="label">${escape(settings.pack)}</p><h2>${escape(settings.name)}</h2>
      ${settings.location ? `<p class="meta">${escape(settings.location)}</p>` : ''}</div>
    <div class="actions">${pageLink('Open campaign', ledgerHash('overview', id).slice(1), 'overview')}
      ${pageLink('Campaign Management', `campaign-management/${id}`, 'settings')}</div></article>`).join('');
  const membershipStatus = Account.user && (memberships?.error
    ? empty('Shared campaigns could not be loaded', memberships.error, button('Retry', 'retry-campaign-memberships'))
    : !memberships?.campaigns ? '<p class="meta" role="status">Loading shared campaigns…</p>' : '');
  const cards = CampaignStore.campaigns.map(({ id, data: { campaign, armies, battles } }) => `<article class="card campaign-option">
    <div><p class="label">${escape(campaign.pack)}</p><h2>${escape(campaign.name)} <span class="meta">(Private)</span></h2>
      <p class="meta">${campaign.location ? `${escape(campaign.location)} · ` : ''}${fmt(armies.length)} ${armies.length === 1 ? 'warband' : 'warbands'} · ${fmt(battles.length)} ${battles.length === 1 ? 'battle' : 'battles'}</p></div>
    <div class="actions">${button('Open campaign', 'open-campaign', { id, glyph: 'overview' })}${button('Delete campaign', 'remove-campaign', { id, type: 'danger' })}</div></article>`).join('');
  return `<div class="campaign-selection stack">
    <header class="campaign-banner"><img src="assets/fortress.jpg" alt=""><div class="campaign-banner-title">
      <p class="hero-kicker">Path to Glory</p><h1>Campaigns</h1></div></header>
    <div class="campaign-toolbar"><div class="actions">${button('Create campaign', 'start', { type: 'primary', glyph: 'plus' })}${button('Import backup', 'import')}${pageLink('Campaign Management', 'campaign-management', 'settings')}</div><div class="account-controls">${accountControls()}</div></div>
    ${membershipStatus || ''}
    ${managedCards || cards ? `<div class="campaign-options">${managedCards}${cards}</div>` :
      membershipStatus ? '' : empty('No campaigns yet', 'Create a campaign or import a backup.')}
  </div>`;
}

function campaignRemovalDialog(id) {
  const entry = CampaignStore.campaigns.find(campaign => campaign.id === id);
  if (!entry) return;
  const cloud = Boolean(Account.user);
  const description = cloud
    ? 'This permanently removes the campaign from this browser and your cloud account. Export a backup first if you may need it later.'
    : 'This removes the campaign from this browser only. If it already exists in your cloud account, it will return the next time you sign in.';
  viewDialog(`Delete ${entry.data.campaign.name}?`, `<p class="copy">${escape(description)}</p>`,
    `${button('Cancel', 'close')}${button('Delete campaign', 'confirm-remove-campaign', { id, type: 'danger' })}`);
}

function createCampaign(values) {
  CampaignStore.add({ ...Ledger.blank(), campaign: campaignValues(values) });
  resetCampaignView();
  return ['Campaign created.', 'overview'];
}

async function createManagedCampaign(values) {
  const worldType = values.location;
  const world = CampaignMap.worldLabel(worldType);
  if (!world) throw new Error('Choose a world type.');
  const settings = { ...campaignValues({ ...values, location: world }), addons: campaignAddonValues(values), stage: 'Opening' };
  const startingPlayers = whole(values.startingPlayers, 'Starting player count', 1);
  const map = CampaignMap.generate(startingPlayers, settings.pack, undefined, worldType);
  map.mapStyle.worldName = values.worldName?.trim() || '';
  const userId = Account.user?.id;
  const id = await ManagedCampaigns.create({ settings, startingPlayers, ...map });
  if (Account.user?.id === userId) {
    location.hash = `#campaign-management/${id}`;
    tell('Campaign created.');
  }
}

function startCampaign({ managed = false } = {}) {
  const startingPlayers = managed ? field('Starting player count', 'startingPlayers', 4, {
    type: 'number', min: 1, max: ManagedCampaigns.maxStartingPlayers, required: true,
  }) : '';
  formDialog('Start a new campaign', campaignFields(newCampaignDefaults(), { managed, creating: true }) + startingPlayers,
    managed ? createManagedCampaign : createCampaign,
    {
      label: 'Create campaign',
      description: managed ? 'Include yourself in the starting player count.' : '',
    });
}

async function managedWarbandImportChoices(excludeCampaignId) {
  const existing = CampaignStore.campaigns.map(({ data }) => data);
  const managed = await ManagedCampaigns.list();
  const ledgers = await Promise.all(managed.filter(({ id }) => id !== excludeCampaignId).map(async ({ id }) =>
    ManagedLedger.get(id)?.data ?? (await ManagedCampaigns.getLedger(id)).data));
  return [...ledgers, ...existing].flatMap(data => data.armies.map(army => {
    const roster = {
      ...army, archived: false, battleView: [], battleViewQuestPoints: 0,
      battleRounds: [], quests: [], ledger: [],
      units: army.units.map(unit => ({
        ...unit,
        renown: unit.renown + Ledger.battleRenown(data, army.id, unit.id),
        battleScars: Ledger.unitBattleScars(unit, army.id, data.battles),
      })),
    };
    const ledger = Ledger.normalize({ ...Ledger.blank(), activeWarbandId: roster.id, armies: [roster] });
    return { campaignName: data.campaign.name, armyName: army.name, ledger };
  }));
}

async function importManagedArmy() {
  const route = managedLedgerRoute();
  const entry = ManagedLedger.current;
  if (!route || entry?.armyImported !== false) return;
  try {
    const choices = await managedWarbandImportChoices(route.id);
    if (ManagedLedger.current !== entry || currentPage() !== 'settings') return;
    if (!choices.length) { tell('No warbands are available in your other campaigns.'); return; }
    formDialog('Import a warband', select('Warband', 'source',
      choices.map((choice, index) => [String(index), `${choice.armyName} · ${choice.campaignName}`]), '0'), async values => {
      const source = choices[Number(values.source)]?.ledger.armies[0];
      if (!source) throw new Error('Choose a warband to import.');
      await ManagedLedger.importArmy(route.id, source);
      if (ManagedLedger.current === entry) render();
      tell('Warband imported.');
    }, { label: 'Import warband', description: 'This copies the roster and unit progression. Each campaign ledger can import one warband.' });
  } catch (error) { tell(error.message, true); }
}

function questForm(a, existing) {
  const otherActive = Ledger.activeQuest(a);
  if (!existing && otherActive) return;
  const q = existing || {};
  const statuses = Ledger.questStatuses.filter(status => status !== 'Active' || !otherActive || otherActive === existing);
  const battlePoints = existing ? Ledger.questBattlePoints(CampaignStore.data.battles, a.id, q.id) : 0;
  formDialog(existing ? 'Edit quest' : `Add quest for ${a.name}`, field('Quest name', 'title', q.title, { required: true }) + select('Status', 'status', statuses, q.status || 'Active') +
    area('Objective', 'goal', q.goal) + field('Quest Points target (optional)', 'target', q.target || '', { type: 'number', min: 1 }) + field('Manual Quest Points', 'progress', q.progress ?? 0, { type: 'number', min: 0 }) +
    area('Reward', 'reward', q.reward) + area('Notes', 'notes', q.notes), v => {
    const values = { ...v, title: required(v.title, 'Quest name'), target: whole(v.target, 'Target', 0), progress: whole(v.progress, 'Progress', 0) };
    if (values.status === 'Active' && a.quests.some(quest => quest !== existing && quest.status === 'Active')) throw new Error('Complete or forfeit the active quest first.');
    if (values.status === 'Completed' && values.target) values.progress = Math.max(values.progress, values.target - battlePoints);
    if (existing) Object.assign(existing, values);
    else a.quests.push({ id: Ledger.id(), ...values });
    return ['Quest saved.', 'quests'];
  }, { label: 'Save quest', description: battlePoints ? `${fmt(battlePoints)} Quest Points from recorded battles are added to the manual total.` : '', remove: existing ? button('Delete quest', 'remove-quest', { id: q.id, type: 'danger' }) : '' });
}

function entryForm(existing) {
  const j = existing || {};
  formDialog(existing ? 'Edit chronicle entry' : 'Write a chronicle entry',
    field('Title', 'title', j.title, { full: true, required: true }) + field('Date', 'date', j.date || Ledger.date(), { type: 'date', required: true }) +
    select('Warband', 'armyId', [['', 'Campaign-wide'], ...armyOptions()], j.armyId ?? viewedArmy()?.id ?? '') + area('Entry', 'body', j.body, 7, true), v => {
    const values = { ...v, title: required(v.title, 'Title'), body: required(v.body, 'Entry') };
    if (existing) Object.assign(existing, values);
    else CampaignStore.data.entries.push({ id: Ledger.id(), ...values });
    return ['Chronicle entry saved.', 'chronicle'];
  }, { label: 'Save entry', remove: existing ? button('Delete entry', 'remove-entry', { id: j.id, type: 'danger' }) : '' });
}
