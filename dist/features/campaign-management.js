'use strict';

const CampaignManagement = (() => {
  const tabs = [
    ['overview', 'Overview', 'overview'],
    ['map', 'Map', 'terrain'],
    ['players', 'Players', 'shield'],
    ['stages', 'Stage Planner', 'flag'],
    ['battles', 'Battles Ledger', 'swords'],
    ['standings', 'Standings', 'star'],
    ['archive', 'Archive', 'book'],
    ['settings', 'Campaign Settings', 'settings'],
  ];
  let current;

  const roleName = role => ({ master: 'Campaign Master', moderator: 'Moderator', player: 'Player' })[role] ?? 'Player';
  const staff = role => role === 'master' || role === 'moderator';
  const manageButton = (label, action, options) => button(label, 'cm-' + action, options);

  function isCurrent(state) {
    return current === state && state.host.isConnected && state.userId === Account.user?.id;
  }

  function account() {
    const user = Account.user;
    if (!user) return accountControls();
    const name = user.user_metadata?.full_name || user.email || 'Google account';
    return `<span class="account-status">${escape(name)}</span>${button('Sign out', 'sign-out')}`;
  }

  function legacyCampaigns() {
    return CampaignStore.campaigns.map(({ id, data }) => ({ id, settings: data.campaign }));
  }

  function campaignOption({ id, settings, role, isOwner }, legacy) {
    const subtitle = [settings.pack, settings.location].filter(Boolean).join(' · ');
    return `<article class="card campaign-option">
      <div><h3>${escape(settings.name)}</h3><p class="meta">${escape(subtitle)}</p></div>
      <div class="actions">${manageButton('Open campaign', legacy ? 'open-legacy' : 'open', { id, glyph: 'overview' })}
        ${legacy ? '' : badge(roleName(role), 'other')}
        ${!legacy && isOwner ? manageButton('Transfer ownership', 'choose-owner', { id }) +
          manageButton('Delete campaign', 'delete-campaign', { id, type: 'danger' }) : ''}</div>
    </article>`;
  }

  function loadError(state) {
    return `<div class="empty" role="alert">
      <p><strong>${state.campaignId ? 'Campaign' : 'Campaign list'} could not be loaded</strong></p>
      <p class="meta">${escape(state.error)}</p>
      <div class="actions">${manageButton('Retry', 'refresh')}</div>
    </div>`;
  }

  function drawHome(state) {
    const legacy = legacyCampaigns();
    state.legacyKey = JSON.stringify(legacy);
    const signedIn = Boolean(Account.user);
    const managed = state.campaigns;
    const selection = state.error ? loadError(state) : !managed
      ? '<p class="meta" role="status">Loading your campaigns…</p>'
      : managed.length
        ? `<div class="campaign-options">${managed.map(campaign => campaignOption(campaign, false)).join('')}</div>`
        : empty('You haven’t joined a managed campaign yet', 'Start a campaign or join with a code from a Campaign Master.');
    state.view.innerHTML = `<header class="cm-home-heading hero">
      <div class="hero-content"><h1>Campaign Management</h1>
      ${signedIn ? `<div class="actions">${manageButton('Start a new campaign', 'start', { type: 'primary', glyph: 'plus' })}
        ${manageButton('Join a campaign', 'join', { glyph: 'flag' })}</div>` : ''}
      </div>
    </header>
    <div class="cm-toolbar"><a href="#campaigns" class="button secondary">Campaign Ledger</a><div class="account-controls">${account()}</div></div>
    ${signedIn ? `<section class="panel"><div class="panel-head"><h2>Open a campaign</h2></div>
      ${selection}
      ${legacy.length ? `<div class="cm-legacy"><h3>Existing ledgers</h3>
        <div class="campaign-options">${legacy.map(campaign => campaignOption(campaign, true)).join('')}</div></div>` : ''}
    </section>` : `<div class="panel">${Account.ready
      ? empty('Sign in to manage campaigns', 'Use your Google account to start, join, and open shared campaigns.')
      : '<p class="meta" role="status">Checking your account…</p>'}</div>`}`;
  }

  function metric(label, value, glyph) {
    return `<div class="stat"><dt class="stat-head">${icon(glyph)}${escape(label)}</dt><dd class="stat-value">${escape(value)}</dd></div>`;
  }

  function overviewOf(campaign) {
    const { settings, startingPlayers, role, joinCode, members, provinces, battles } = campaign;
    const atlas = CampaignGames.atlasEnabled(campaign);
    const openKingdoms = CampaignMap.freeKingdoms(provinces);
    const claimed = provinces.filter(p => p.ownerId).length;
    const details = [
      ['Battlepack', settings.pack],
      ['Region', settings.location],
      ['Campaign Resource', settings.resource],
      ['Roster points reference', fmt(settings.pointsLimit)],
      ['Starting player count', fmt(startingPlayers)],
      ...(atlas ? [['Open Kingdoms', fmt(openKingdoms)]] : []),
    ];
    return `<dl class="stats cm-stats" aria-label="Campaign totals">
      ${metric('Total players', fmt(members.length), 'shield')}
      ${metric('Battles fought', fmt(battles.length), 'swords')}
      ${metric('Current stage', settings.stage || 'Opening', 'flag')}
      ${atlas ? metric('Provinces held', `${fmt(claimed)} / ${fmt(provinces.length)}`, 'terrain') : ''}
    </dl>
    ${staff(role) ? CampaignGames.organizerQueue(campaign) : ''}
    <div class="cm-overview-grid">
      ${section('Campaign details', `<dl class="cm-facts">${details.filter(([, value]) => value).map(([label, value]) => `<div><dt>${escape(label)}</dt><dd>${escape(value)}</dd></div>`).join('')}</dl>
        ${settings.notes ? `<div class="cm-notes"><h3>Notes and house rules</h3><p class="copy">${escape(settings.notes)}</p></div>` : ''}`, '', 'book')}
      ${staff(role) && joinCode ? section('Invite players', `<p class="copy muted">Share this code with players joining the campaign.</p>
        <div class="cm-invite"><label for="cm-join-code">Campaign code</label>
        <div class="cm-invite-controls"><input id="cm-join-code" type="text" value="${escape(joinCode)}" readonly>
          ${manageButton('Copy code', 'copy-code')}</div></div>`, '', 'flag') : ''}
    </div>`;
  }

  function armyStats(army) {
    const battles = army.battles ?? 0;
    const stats = [
      ['Faction', army.faction || '—'], ['Glory Points', fmt(army.glory ?? 0)], ['Army points', fmt(army.points ?? 0)],
      ['Battles fought', fmt(battles)], ['Win rate', battles ? Math.round((army.wins ?? 0) * 100 / battles) + '%' : '—'],
      ['Warlord', army.warlord || '—'],
    ];
    return `<article class="cm-army card" style="--cm-army-color:${Ledger.validColor(army.color)}">
      <div class="cm-army-heading">${warbandBanner(army)}<strong class="row-main">${escape(army.name)}</strong>${army.active ? badge('Active warband', 'completed') : ''}</div>
      <dl class="cm-facts">${stats.map(([label, value]) => `<div><dt>${escape(label)}</dt><dd>${escape(value)}</dd></div>`).join('')}</dl>
    </article>`;
  }

  function playerActions(campaign, member, provinceCount) {
    if (!staff(campaign.role)) return '';
    const actions = [];
    if (member.id !== Account.user.id) {
      if (campaign.role === 'master' && !member.isOwner) {
        actions.push(manageButton('Remove player', 'remove-player', { id: member.id, type: 'danger' }));
      }
      if (member.role !== 'master') actions.push(manageButton(member.role === 'moderator' ? 'Remove Moderator' : 'Make Moderator', 'moderator', { id: member.id }));
      if (campaign.isOwner && !member.isOwner) {
        const secondMaster = campaign.members.some(player => player.role === 'master' && !player.isOwner);
        if (member.role === 'master') actions.push(manageButton('Remove Campaign Master', 'co-master', { id: member.id }));
        else if (!secondMaster) actions.push(manageButton('Make Campaign Master', 'co-master', { id: member.id }));
        actions.push(manageButton('Transfer ownership', 'transfer', { id: member.id }));
      }
    }
    if (CampaignGames.atlasEnabled(campaign) && !provinceCount) actions.push(manageButton(member.firstConquestAllowed ? 'Revoke first conquest' : 'Allow first conquest', 'conquest-access', { id: member.id }));
    return actions.length ? `<div class="actions cm-player-actions">${actions.join('')}</div>` : '';
  }

  function playersOf(campaign) {
    const { members, provinces } = campaign;
    const atlas = CampaignGames.atlasEnabled(campaign);
    return `<section class="stack" aria-label="Player management">
      ${members.map(member => {
        const holdings = provinces.filter(p => p.ownerId === member.id);
        const armies = [...member.armies].sort((a, b) => Number(Boolean(b.active)) - Number(Boolean(a.active)));
        return `<article class="panel cm-player">
          <div class="cm-player-heading"><h2>${escape(member.name)}${member.id === Account.user.id ? '<span class="cm-you"> (you)</span>' : ''}</h2>
            <div class="actions">${badge(roleName(member.role), 'other')}${member.isOwner ? badge('Owner', 'other') : ''}</div></div>
          ${atlas ? `<p class="cm-holdings"><strong>Provinces (${fmt(holdings.length)})</strong> ${holdings.length
            ? holdings.map(p => escape(p.name)).join(' · ')
            : 'No provinces held'}</p>` : ''}
          ${armies.length ? `<div class="cm-armies">${armies.map(armyStats).join('')}</div>` : '<p class="meta">No warbands in this campaign.</p>'}
          ${playerActions(campaign, member, holdings.length)}
        </article>`;
      }).join('')}
      ${(campaign.placeholders || []).map(slot => section(slot.name, '<p class="meta">Awaiting a player</p>')).join('')}
    </section>`;
  }

  function battleDate(date) {
    return /^\d{4}-\d{2}-\d{2}$/.test(date ?? '') && Number.isFinite(Date.parse(date)) ? makeDate(date) : 'Undated';
  }

  function battleParticipants(battle) {
    return `${battle.armyName || battle.submittedByName || 'Warband'} vs ${battle.opponentName || battle.opponent || 'Unknown opponent'}`;
  }

  const battleResult = result => badge(result || 'Other', Ledger.resultOptions.includes(result) ? result.toLowerCase() : 'other');

  function battlesOf({ battles }) {
    const ordered = battles.map((battle, index) => ({ battle, index })).sort((a, b) => String(b.battle.date ?? '').localeCompare(String(a.battle.date ?? '')));
    const rows = ordered.map(({ battle, index }) => `<div class="list-item">
      <button type="button" class="list-button row" data-action="cm-battle" data-id="${index}">${tile('swords')}
        <span class="row-main"><strong class="row-title">${escape(battle.title || 'Battle')}</strong>
          <span class="meta row-sub">${escape(battleParticipants(battle))} · ${battleDate(battle.date)}</span></span>${battleResult(battle.result)}
      </button></div>`).join('');
    return section('Battles Ledger', rows || empty('No battles submitted yet', 'Battles submitted through a player’s Battle View appear here.'), '', 'swords');
  }

  function settingsOf({ settings, startingPlayers, mapStyle, isOwner, members }) {
    return `<section class="panel cm-settings"><div class="panel-head"><h2>${icon('settings')}Campaign Settings</h2></div>
      <form id="cm-settings-form" class="stack">
        <div class="form-grid">${campaignFields(settings, { managed: true, worldType: mapStyle?.worldType, worldName: mapStyle?.worldName })}
          <div class="field"><strong>Starting player count</strong>
            <p>${fmt(startingPlayers)}</p>
            <p class="meta">Fixed at campaign creation.</p>
          </div>
        </div><p class="cm-form-error negative" role="alert" hidden></p>
        <button type="submit" class="button primary">${icon('check')}Save settings</button>
      </form>
    </section>${isOwner ? section('Campaign ownership', `<div class="stack">
      <p class="meta">Transfer ownership to a current member or permanently delete this shared campaign for everyone.</p>
      <div class="actions">
        ${manageButton('Transfer ownership', 'choose-owner', { disabled: members.length < 2 })}
        ${manageButton('Delete campaign', 'delete-campaign', { type: 'danger' })}
      </div></div>`) : ''}`;
  }

  function provinceAccess(campaign) {
    const member = campaign.members.find(player => player.id === Account.user.id);
    return Boolean(member?.firstConquestAllowed) && !campaign.provinces.some(p => p.ownerId === member.id);
  }

  function mapOf(campaign) {
    const canConquer = provinceAccess(campaign);
    const holdsProvince = campaign.provinces.some(province => province.ownerId === Account.user.id);
    const guidance = canConquer
      ? 'Choose an unclaimed province to conquer as your starting territory.'
      : 'You have no provinces yet. A Campaign Master or Moderator can assign one or enable your first conquest.';
    return `${holdsProvince ? '' : `<p class="cm-map-guidance copy muted">${guidance}</p>`}
      ${renderCampaignMap({ ...campaign, canEdit: staff(campaign.role), canConquer, canInspectGames: true })}`;
  }

  function drawDetail(state) {
    const campaign = state.campaign;
    const back = '<a class="button secondary" href="#campaign-management">All campaigns</a>';
    if (!campaign) {
      state.view.innerHTML = `<div class="cm-toolbar">${back}<div class="account-controls">${account()}</div></div>
        ${state.error ? loadError(state) : Account.ready && !Account.user
          ? empty('Sign in to open this campaign', 'Your account needs to be a member of this campaign.')
          : '<div class="panel"><p class="meta" role="status">Loading campaign…</p></div>'}`;
      return;
    }

    const { settings, role } = campaign;
    const visibleTabs = tabs.filter(([id]) => (id !== 'settings' || role === 'master') &&
      (id !== 'players' || staff(role)) && (id !== 'map' || CampaignGames.atlasEnabled(campaign)));
    const activeTab = visibleTabs.some(([id]) => id === state.tab) ? state.tab : 'overview';
    state.tab = activeTab;
    const tabMarkup = visibleTabs.map(([id, label, glyph]) => `<button class="cm-tab" type="button" data-action="cm-tab" data-id="${id}" aria-pressed="${id === activeTab}">${icon(glyph)}${label}</button>`).join('');
    let content;
    switch (activeTab) {
      case 'map':
        content = mapOf(campaign);
        break;
      case 'players':
        content = playersOf(campaign);
        break;
      case 'battles':
        content = battlesOf(campaign);
        break;
      case 'standings':
        content = CampaignGames.standings(campaign);
        break;
      case 'archive':
        content = CampaignGames.archive(campaign, staff(role));
        break;
      case 'stages':
        content = CampaignStages.render(campaign, staff(role), state.stageExpansion);
        break;
      case 'settings':
        content = settingsOf(campaign);
        break;
      default:
        content = overviewOf(campaign);
    }
    state.view.innerHTML = `<div class="cm-toolbar">${back}<div class="account-controls">${account()}</div></div>
      <header class="cm-campaign-heading">
        <div><h1>${escape(settings.name)}</h1>
          <p class="meta">${escape([settings.pack, campaign.mapStyle?.worldName, settings.location, roleName(role)].filter(Boolean).join(' · '))}</p></div>
        <div class="actions">${manageButton('Refresh', 'refresh')}${manageButton('Open my ledger', 'ledger', { type: 'primary', glyph: 'book' })}
          ${campaign.isOwner === false ? manageButton('Leave campaign', 'leave-campaign', { type: 'danger' }) : ''}</div>
      </header>
      <nav class="cm-tabs" aria-label="Campaign sections">${tabMarkup}</nav>
      <div class="cm-tab-content">${content}</div>`;
    scheduleStageRefresh(state);
  }

  function draw(state) {
    if (state.campaignId) drawDetail(state);
    else drawHome(state);
  }

  function scheduleStageRefresh(state) {
    clearTimeout(state.stageRefresh);
    if (!['stages', 'overview'].includes(state.tab)) return;
    const stages = state.campaign?.stages;
    const next = CampaignStages.nextChange(stages);
    if (!Number.isFinite(next)) return;
    const clockOffset = state.stagesLoadedAt - Date.parse(stages.asOf);
    const delay = Math.min(2147483647, Math.max(1000, next + (clockOffset || 0) - Date.now() + 250));
    state.stageRefresh = setTimeout(() => {
      if (isCurrent(state)) load(state, { automatic: true });
    }, delay);
  }

  async function load(state, { automatic = false } = {}) {
    if (!state.userId) return;
    const request = {};
    state.request = request;
    try {
      if (state.campaignId) await ManagedLedger.flush(state.campaignId);
      if (state.request !== request || !isCurrent(state)) return;
      const result = await (state.campaignId ? ManagedCampaigns.get(state.campaignId) : ManagedCampaigns.list());
      if (state.request !== request || !isCurrent(state)) return;
      if (state.campaignId) {
        state.campaign = result;
        state.stagesLoadedAt = Date.now();
      } else state.campaigns = result;
      state.error = '';
    } catch (error) {
      if (state.request !== request || !isCurrent(state)) return;
      state.error = error.message || 'Try again in a moment.';
      if (state.campaign) {
        if (!automatic) tell(`Campaign could not be refreshed. ${state.error}`, true);
        return;
      }
    }
    if (!automatic || ['stages', 'overview'].includes(state.tab)) draw(state);
  }

  function openForm(state, title, fields, label, onSubmit) {
    const modal = document.createElement('dialog');
    modal.setAttribute('aria-labelledby', 'cm-dialog-title');
    modal.innerHTML = `<header class="dialog-head"><h2 id="cm-dialog-title">${escape(title)}</h2></header>
      <form><div class="form-body cm-dialog-fields">${fields}</div>
      <p class="form-error" role="alert" hidden></p><footer class="dialog-foot actions">
      <button type="button" class="button secondary" data-cm-cancel>Cancel</button>
      <button type="submit" class="button primary">${escape(label)}</button></footer></form>`;
    const form = modal.querySelector('form');
    const submit = form.querySelector('button[type="submit"]');
    const cancel = form.querySelector('[data-cm-cancel]');
    const message = form.querySelector('.form-error');
    const prevFocus = document.activeElement;
    cancel.addEventListener('click', () => modal.close());
    modal.addEventListener('cancel', event => { if (submit.disabled) event.preventDefault(); });
    modal.addEventListener('close', () => {
      modal.remove();
      if (prevFocus?.isConnected) prevFocus.focus();
      else if (isCurrent(state)) (state.view.querySelector('.cm-tab[aria-pressed="true"]') ?? state.host.parentNode).focus();
    });
    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (submit.disabled || !isCurrent(state)) return;
      message.hidden = true;
      submit.disabled = true;
      cancel.disabled = true;
      try {
        await onSubmit(Object.fromEntries(new FormData(form)));
        modal.close();
      } catch (error) {
        message.textContent = error.message;
        message.hidden = false;
      } finally {
        submit.disabled = false;
        cancel.disabled = false;
      }
    });
    state.host.append(modal);
    modal.showModal();
    return modal;
  }

  function joinDialog(state) {
    openForm(state, 'Join a campaign', `
      <div class="field"><label for="cm-invite-code">Campaign code</label>
        <input id="cm-invite-code" name="code" type="text" required maxlength="32" autocomplete="off" autocapitalize="characters" spellcheck="false" autofocus></div>`,
    'Join campaign', async values => {
      const id = await ManagedCampaigns.join(required(values.code, 'Campaign code'));
      if (!isCurrent(state)) return;
      ManagedLedger.retry(id);
      tell('Campaign joined.');
      state.options.onOpenCampaign(id);
    });
  }

  async function change(state, save, message) {
    await save();
    if (!isCurrent(state)) return;
    tell(message);
    await load(state);
  }

  function confirmChange(state, title, description, label, save, message) {
    openForm(state, title, `<p class="copy">${escape(description)}</p>`, label, () => change(state, save, message));
  }

  function departCampaign(state, memberId) {
    const campaign = state.campaign;
    const leaving = !memberId;
    const member = leaving ? null : campaign?.members.find(player => player.id === memberId);
    if (!campaign || (leaving ? campaign.isOwner : campaign.role !== 'master' || !member || member.isOwner || member.id === Account.user.id)) return;
    const description = leaving
      ? 'Your provinces will become neutral. If you rejoin with the campaign code, your ledger and scores will be restored and you will reclaim any former provinces that are still unoccupied.'
      : `${member.name}’s provinces will become neutral. Their ledger and the campaign’s battle history will be kept so they can return with the campaign code.`;
    openForm(state, leaving ? 'Leave this campaign?' : 'Remove this player?', `<p class="copy">${escape(description)}</p>`,
      leaving ? 'Leave campaign' : 'Remove player', async () => {
        if (!leaving) return change(state, () => ManagedCampaigns.depart(campaign.id, memberId), 'Player removed from campaign.');
        await ManagedLedger.flush(campaign.id);
        const entry = ManagedLedger.get(campaign.id);
        if (entry?.dirty || entry?.conflict) throw new Error('Sync your ledger before leaving so your latest changes are preserved.');
        await ManagedCampaigns.depart(campaign.id);
        ManagedLedger.retry(campaign.id);
        if (!isCurrent(state)) return;
        state.options.onOpenCampaign('');
        tell('You left the campaign.');
      });
  }

  async function ownershipAction(state, id, trigger, showForm) {
    if (!id) { showForm(state, state.campaign); return; }
    if (state.ownershipPending || !state.campaigns?.some(campaign => campaign.id === id && campaign.isOwner)) return;
    state.ownershipPending = true;
    trigger.disabled = true;
    try {
      const campaign = await ManagedCampaigns.get(id);
      if (!isCurrent(state)) return;
      if (campaign.isOwner) showForm(state, campaign);
      else {
        tell('Only the current owner can manage campaign ownership.', true);
        await load(state);
      }
    } catch (error) {
      if (isCurrent(state)) tell(error.message, true);
    } finally {
      state.ownershipPending = false;
      trigger.disabled = false;
    }
  }

  function chooseOwner(state, campaign) {
    if (!campaign?.isOwner) return;
    const candidates = campaign.members.filter(member => member.id !== Account.user.id);
    if (!candidates.length) { tell('Another player must join before you can transfer ownership.'); return; }
    openForm(state, 'Transfer campaign ownership', `<p class="copy">The new owner will control campaign settings and deletion. You will remain in the campaign as a Moderator.</p>
      ${select('New owner', 'memberId', [['', 'Choose a player'], ...candidates.map(member => [member.id, member.name])], '')}`,
    'Transfer ownership', values => {
      if (!candidates.some(member => member.id === values.memberId)) throw new Error('Choose a current player.');
      return change(state, () => ManagedCampaigns.transferMaster(campaign.id, values.memberId), 'Campaign ownership transferred.');
    });
  }

  function deleteSharedCampaign(state, campaign) {
    if (!campaign?.isOwner) return;
    openForm(state, 'Delete shared campaign', `<p class="copy">This permanently deletes the shared map, stage plans, battle reports, and member ledgers for everyone in the campaign.</p>
      <p class="copy">Type <strong>${escape(campaign.settings.name)}</strong> to confirm.</p>
      ${field('Campaign name', 'confirmation', '', { required: true })}`,
    'Delete campaign', async values => {
      if (values.confirmation !== campaign.settings.name) throw new Error('Enter the campaign name exactly as shown.');
      await ManagedCampaigns.deleteCampaign(campaign.id);
      ManagedLedger.retry(campaign.id);
      if (!isCurrent(state)) return;
      if (state.campaignId) state.options.onOpenCampaign('');
      else {
        state.campaigns = state.campaigns.filter(item => item.id !== campaign.id);
        drawHome(state);
        await load(state);
      }
      tell('Campaign deleted.');
    });
  }

  function editProvince(state, id) {
    const { campaign } = state;
    const province = campaign?.provinces.find(p => String(p.id) === id);
    if (!province || !CampaignGames.atlasEnabled(campaign) || !staff(campaign.role)) return;
    const owners = [['', 'Unclaimed'], ...campaign.members.map(member => [member.id, member.name])];
    const ownerOptions = owners.map(([value, name]) => `<option value="${escape(value)}"${value === (province.ownerId || '') ? ' selected' : ''}>${escape(name)}</option>`).join('');
    openForm(state, `Edit ${province.name}`, `<div class="field"><label for="cm-province-name">Province name</label>
        <input id="cm-province-name" name="provinceName" value="${escape(province.name)}" required maxlength="120"></div>
      <div class="field"><label for="cm-province-owner">Owner</label>
        <select id="cm-province-owner" name="ownerId">${ownerOptions}</select></div>`, 'Save province', values => {
      const name = required(values.provinceName, 'Province name');
      return change(state, () => ManagedCampaigns.updateProvince(campaign.id, province.id, { name, ownerId: values.ownerId || null }), 'Province updated.');
    });
  }

  function conquerProvince(state, id) {
    const { campaign } = state;
    const province = campaign?.provinces.find(p => String(p.id) === id);
    if (!province || !CampaignGames.atlasEnabled(campaign) || province.ownerId || !provinceAccess(campaign)) return;
    confirmChange(state, `Conquer ${province.name}?`, 'This province will become your starting territory.', 'Conquer province',
      () => ManagedCampaigns.claimProvince(campaign.id, province.id), 'Province conquered.');
  }

  function provinceHistory(state, id) {
    const { campaign } = state;
    const province = campaign?.provinces.find(p => String(p.id) === id);
    if (!province || !CampaignGames.atlasEnabled(campaign)) return;
    viewDialog(`Battles at ${province.name}`, CampaignGames.provinceHistory(campaign, province));
  }

  function reviewProvince(state, id) {
    const { campaign } = state;
    if (!staff(campaign?.role)) return;
    const game = CampaignGames.gameFor(campaign, id);
    if (game?.state !== 'pending') return;
    const province = CampaignGames.provinceName(campaign, game.provinceId) || game.provinceName;
    const names = CampaignGames.membersById(campaign);
    const owner = names.get(game.currentOwnerId) || 'Unclaimed';
    const winner = names.get(game.winnerId);
    const options = [['keep', 'Keep current ownership']];
    if (game.canAward && winner && game.winnerId !== game.currentOwnerId) options.push(['winner', `Award province to ${winner}`]);
    const participants = CampaignGames.matchName(names, game.playerOne, game.playerTwo);
    openForm(state, `Review ${province} outcome`, `<p class="copy">${escape(game.reportTitle || participants)}</p>
      ${game.reportTitle ? `<p class="meta">${escape(participants)}</p>` : ''}
      ${span('Stage', game.stageName)}${span('Reported by', names.get(game.submittedBy))}${span('Reported result', game.result)}
      ${span('Current owner', owner)}${span('Winner', winner)}
      ${select('Province ownership', 'decision', options, 'keep')}`, 'Record outcome', values =>
      change(state, () => ManagedCampaigns.resolveProvinceBattle(campaign.id, game.pairingId, values.decision,
        game.currentOwnerId, game.winnerId), 'Province outcome recorded.'));
  }

  async function exportArchive(state, trigger) {
    const { campaign } = state;
    if (!staff(campaign?.role)) return;
    trigger.disabled = true;
    try {
      const archive = await ManagedCampaigns.exportArchive(campaign.id);
      if (!isCurrent(state)) return;
      const slug = campaign.settings.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'campaign';
      downloadFile(`${slug}-archive-${Ledger.date()}.json`, JSON.stringify(archive, null, 2), 'application/json');
      tell('Campaign archive downloaded.');
    } catch (error) { tell(error.message, true); }
    finally { trigger.disabled = false; }
  }

  function memberChange(state, action, id) {
    const { campaign } = state;
    const member = campaign?.members.find(player => player.id === id);
    if (!member || !staff(campaign.role)) return;
    if (action === 'moderator' && member.role !== 'master') {
      const enable = member.role !== 'moderator';
      confirmChange(state, enable ? 'Grant Moderator status?' : 'Remove Moderator status?',
        enable ? `${member.name} will be able to manage the campaign map and players.` : `${member.name} will return to the Player role.`,
        enable ? 'Make Moderator' : 'Remove Moderator', () => ManagedCampaigns.setModerator(campaign.id, id, enable), 'Player role updated.');
    }
    if (action === 'co-master' && campaign.isOwner && !member.isOwner) {
      const enable = member.role !== 'master';
      confirmChange(state, enable ? 'Add a Campaign Master?' : 'Remove Campaign Master status?',
        enable ? `${member.name} will be able to manage the campaign, including Campaign Settings.` : `${member.name} will become a Moderator.`,
        enable ? 'Make Campaign Master' : 'Remove Campaign Master', () => ManagedCampaigns.setCoMaster(campaign.id, id, enable), 'Player role updated.');
    }
    if (action === 'transfer' && campaign.isOwner && !member.isOwner) {
      confirmChange(state, 'Transfer campaign ownership?', `${member.name} will become the Campaign Master with ownership of the campaign. You will become a Moderator.`, 'Transfer ownership',
        () => ManagedCampaigns.transferMaster(campaign.id, id), 'Campaign ownership transferred.');
    }
    if (action === 'conquest-access' && CampaignGames.atlasEnabled(campaign)) {
      const enable = !member.firstConquestAllowed;
      confirmChange(state, enable ? 'Allow first conquest?' : 'Revoke first conquest access?',
        enable ? `${member.name} can claim an unowned province from the campaign map.` : `${member.name} will need a Campaign Master or Moderator to assign a province or restore conquest access.`,
        enable ? 'Allow first conquest' : 'Revoke access', () => ManagedCampaigns.allowFirstConquest(campaign.id, id, enable), 'Conquest access updated.');
    }
  }

  function battleDialog(battle, campaign) {
    if (!battle) return;
    const game = CampaignGames.gameFor(campaign, battle.pairingId);
    viewDialog(battle.title || 'Battle', `<div class="split"><p class="meta">${battleDate(battle.date)}${battle.battleplan ? ` · ${escape(battle.battleplan)}` : ''}</p>
      ${battleResult(battle.result)}</div><p class="copy">${escape(battleParticipants(battle))}</p>
      ${game ? span('Province', CampaignGames.provinceName(campaign, game.provinceId) || game.provinceName) : ''}
      ${battle.victoryPoints != null && battle.opponentVictoryPoints != null ? span('Victory points', `${battle.victoryPoints} – ${battle.opponentVictoryPoints}`) : ''}
      ${battle.submittedByName ? span('Submitted by', battle.submittedByName) : ''}${battle.notes ? `<p class="copy">${escape(battle.notes)}</p>` : ''}`);
  }

  async function click(state, event) {
    const trigger = event.target.closest('[data-action]');
    if (!trigger || !isCurrent(state)) return;
    const { action, id } = trigger.dataset;
    const options = state.options;
    switch (action) {
      case 'cm-start':
        options.onStart();
        break;
      case 'cm-join':
        joinDialog(state);
        break;
      case 'cm-open':
        options.onOpenCampaign(id);
        break;
      case 'cm-open-legacy':
        options.onOpenLegacy(id);
        break;
      case 'cm-ledger':
        trigger.disabled = true;
        try { await options.onOpenLedger(state.campaignId); }
        catch (error) { tell(`Ledger could not be opened. ${error.message}`, true); }
        finally { trigger.disabled = false; }
        break;
      case 'cm-refresh':
        trigger.disabled = true;
        try { await load(state); } finally { trigger.disabled = false; }
        break;
      case 'cm-tab':
        if (state.tab !== id) {
          state.tab = id;
          drawDetail(state);
          state.host.querySelector('.cm-tab[aria-pressed="true"]')?.focus();
        }
        break;
      case 'cm-battle':
        battleDialog(state.campaign?.battles[Number(id)], state.campaign);
        break;
      case 'cm-export-archive':
        await exportArchive(state, trigger);
        break;
      case 'cm-review-province':
        reviewProvince(state, id);
        break;
      case 'campaign-province-battles':
        provinceHistory(state, id);
        break;
      case 'cm-copy-code': {
        const input = state.host.querySelector('#cm-join-code');
        try {
          await navigator.clipboard.writeText(input.value);
          tell('Campaign code copied.');
        } catch {
          input.focus();
          input.select();
          tell('Campaign code selected. Copy it to share the invite.');
        }
        break;
      }
      case 'campaign-edit-province':
        editProvince(state, id);
        break;
      case 'campaign-conquer-province':
        conquerProvince(state, id);
        break;
      case 'cm-choose-owner':
        await ownershipAction(state, id, trigger, chooseOwner);
        break;
      case 'cm-delete-campaign':
        await ownershipAction(state, id, trigger, deleteSharedCampaign);
        break;
      case 'cm-remove-player':
        departCampaign(state, id);
        break;
      case 'cm-leave-campaign':
        departCampaign(state);
        break;
      case 'cm-moderator':
      case 'cm-co-master':
      case 'cm-transfer':
      case 'cm-conquest-access':
        memberChange(state, action.slice(3), id);
        break;
      default:
        if (action.startsWith('stage-') && staff(state.campaign?.role)) {
          CampaignStages.act(action, id, {
            campaign: state.campaign,
            form: (...args) => openForm(state, ...args),
            confirm: (...args) => confirmChange(state, ...args),
            change: (...args) => change(state, ...args),
          });
        }
    }
  }

  async function submitSettings(state, event) {
    const form = event.target;
    if (form.id !== 'cm-settings-form' || !isCurrent(state)) return;
    event.preventDefault();
    const submit = form.querySelector('button[type="submit"]');
    const message = form.querySelector('.cm-form-error');
    if (submit.disabled || state.campaign?.role !== 'master') return;
    submit.disabled = true;
    message.hidden = true;
    try {
      const values = Object.fromEntries(new FormData(form));
      const settings = {
        ...campaignValues({ ...values, location: CampaignMap.worldLabel(values.location) || state.campaign.settings.location }),
        worldType: values.location, worldName: values.worldName.trim(),
        addons: campaignAddonValues(values),
      };
      await change(state, () => ManagedCampaigns.updateSettings(state.campaignId, settings), 'Campaign settings saved.');
    } catch (error) {
      message.textContent = error.message;
      message.hidden = false;
    } finally {
      submit.disabled = false;
    }
  }

  function render(main, options) {
    const userId = Account.user?.id;
    const auth = userId || (Account.ready ? 'signed-out' : 'checking');
    const campaignId = options.campaignId || '';
    if (current?.host.parentNode === main && current.auth === auth && current.campaignId === campaignId) {
      current.options = options;
      if (!campaignId && current.legacyKey !== JSON.stringify(legacyCampaigns())) drawHome(current);
      return;
    }
    const host = document.createElement('div');
    const view = document.createElement('div');
    view.className = 'cm-portal stack';
    const state = { host, view, userId, auth, campaignId, options, tab: 'overview', stageExpansion: new Map() };
    clearTimeout(current?.stageRefresh);
    current = state;
    host.append(view);
    main.replaceChildren(host);
    host.addEventListener('click', event => click(state, event));
    host.addEventListener('toggle', event => {
      const { stageId } = event.target.dataset;
      if (stageId) state.stageExpansion.set(stageId, event.target.open);
    }, true);
    host.addEventListener('submit', event => submitSettings(state, event));
    draw(state);
    load(state);
  }

  return { render };
})();
