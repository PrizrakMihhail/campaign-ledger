'use strict';

const CampaignStages = (() => {
  const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  const stageButton = (label, action, id, options = {}) => button(label, `stage-${action}`, { id, ...options });
  const roster = campaign => [...campaign.members, ...(campaign.placeholders || [])];

  function shuffle(players, random) {
    const shuffled = [...players];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    return shuffled;
  }

  function rankedRound(players, mode, random) {
    const ordered = shuffle(players, random);
    const active = player => player.armies?.find(army => army.active);
    const rank = player => {
      const army = active(player);
      if (mode === 'close-points') return army?.points ?? 0;
      return army?.battles ? (army.wins ?? 0) / army.battles : -1;
    };
    const joined = ordered.filter(player => !player.placeholder).sort((a, b) => rank(b) - rank(a));
    const slots = ordered.filter(player => player.placeholder);
    const pairs = [];
    if (joined.length % 2) joined.push(slots.shift());
    if (mode === 'high-low') {
      while (joined.length) pairs.push({ one: joined.shift().id, two: joined.pop().id, round: 1 });
    } else {
      for (let i = 0; i < joined.length; i += 2) pairs.push({ one: joined[i].id, two: joined[i + 1].id, round: 1 });
    }
    for (let i = 0; i < slots.length; i += 2) pairs.push({ one: slots[i].id, two: slots[i + 1].id, round: 1 });
    return pairs;
  }

  function generate(players, mode, count, random = Math.random) {
    const size = players.length;
    if (size < 2) throw new Error('At least two players or slots are needed.');
    const full = mode === 'everyone';
    const odd = size % 2;
    if (!full && odd) throw new Error('This format needs an even roster so everyone can play each round.');
    if (mode === 'close-points' || mode === 'high-low') return rankedRound(players, mode, random);
    if (!full && (!Number.isInteger(count) || count < 1 || count >= size)) {
      throw new Error(`Enter between 1 and ${size - 1} battles without repeat opponents.`);
    }
    const take = full ? size - 1 + odd : count;
    let best;
    let bestScore = -1;
    for (let attempt = 0; attempt < 48; attempt++) {
      let circle = shuffle(players, random);
      if (odd) circle.push(null);
      if (attempt % 2 === 0) {
        // Seat joined players together for at least one candidate round, then let the rotation cover every opponent.
        const ordered = [...circle.filter(player => player && !player.placeholder),
          ...circle.filter(player => !player || player.placeholder)];
        circle = [...ordered.filter((_, i) => i % 2 === 0), ...ordered.filter((_, i) => i % 2 === 1).reverse()];
      }
      const rounds = Array.from({ length: circle.length - 1 }, () => {
        const pairs = [];
        for (let i = 0; i < circle.length / 2; i++) {
          const a = circle[i];
          const b = circle[circle.length - 1 - i];
          if (a && b) pairs.push({ one: a.id, two: b.id, real: !a.placeholder && !b.placeholder });
        }
        circle.splice(1, 0, circle.pop());
        return { pairs, score: pairs.filter(pair => pair.real).length };
      }).sort((a, b) => b.score - a.score).slice(0, take);
      const score = rounds.reduce((sum, round, i) => sum + round.score * (take - i), 0);
      if (score > bestScore) { bestScore = score; best = rounds; }
    }
    return best.flatMap(({ pairs }, i) => pairs.map(({ one, two }) => ({ one, two, round: i + 1 })));
  }

  function localValue(time) {
    if (!time) return '';
    const date = new Date(time);
    return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  }

  function timestamp(value) {
    if (!value) return null;
    const date = new Date(value);
    if (!Number.isFinite(date.getTime()) || localValue(date) !== value) {
      throw new Error('Choose a valid date and time in your time zone.');
    }
    return date.toISOString();
  }

  function stageCard(label, stage, campaign, canEdit, expanded) {
    if (!stage) {
      const action = label === 'Next stage' && canEdit ? stageButton('Plan next stage', 'edit', '', { type: 'primary', glyph: 'plus' }) : '';
      return section(label, empty(label === 'Current stage' ? 'No stage in progress' : 'No stage planned', '', action));
    }
    const active = Boolean(stage.startedAt) && !stage.endedAt;
    const editable = canEdit && !stage.endedAt;
    const atlas = CampaignGames.atlasEnabled(campaign) && campaign.games && campaign.provinces.length;
    const reported = new Set(campaign.battles.map(battle => battle.pairingId));
    const assigned = new Map((campaign.games?.provinceBattles ?? []).map(game => [game.pairingId, game]));
    const protectedGames = stage.pairings.some(pairing => {
      const game = assigned.get(pairing.id);
      return game && (reported.has(pairing.id) || game.state === 'resolved');
    });
    const members = new Map([...roster(campaign), ...(campaign.formerMembers || [])].map(member => [member.id, member.name]));
    const grouped = Map.groupBy(stage.pairings, pairing => pairing.round || 0);
    const scheduledPlayers = new Set(stage.pairings.filter(pairing => pairing.round).flatMap(pairing => [pairing.playerOne, pairing.playerTwo]));
    const rows = [...grouped].map(([round, pairings]) => {
      const playing = new Set(pairings.flatMap(pairing => [pairing.playerOne, pairing.playerTwo]));
      const bye = round && scheduledPlayers.size % 2 ? [...scheduledPlayers].find(id => !playing.has(id)) : null;
      return `<div>${round ? `<h5>Round ${round}</h5>` : grouped.size > 1 ? '<h5>Unscheduled</h5>' : ''}
      ${pairings.map(pairing => {
        const game = atlas ? assigned.get(pairing.id) : null;
        const province = CampaignGames.provinceName(campaign, game?.provinceId) || game?.provinceName;
        const locked = assigned.has(pairing.id) && (reported.has(pairing.id) || assigned.get(pairing.id).state === 'resolved');
        const actions = (editable && !locked ? stageButton(pairing.round ? 'Edit battleplan' : 'Edit pairing', 'edit-pairing', pairing.id) +
          (pairing.round ? '' : stageButton('Remove pairing', 'remove-pairing', pairing.id)) +
          (atlas && !reported.has(pairing.id) ? stageButton(province ? 'Change province' : 'Assign province', 'pairing-province', pairing.id) : '') : '') +
          (canEdit && game?.state === 'pending' ? button('Review outcome', 'cm-review-province', { id: pairing.id }) : '');
        return `<div class="list-item split cm-pairing">
      <div><strong>${escape(members.get(pairing.playerOne) || 'Former player')} vs ${escape(members.get(pairing.playerTwo) || 'Former player')}</strong>
        ${pairing.battleplan ? `<p class="meta">${escape(pairing.battleplan)}</p>` : ''}
        ${province ? `<p class="meta">${escape(province)} · ${escape(CampaignGames.gameLabels[game.state])}</p>` : ''}</div>
      ${actions ? `<div class="actions">${actions}</div>` : ''}
    </div>`;
      }).join('')}${bye ? `<p class="meta">Bye · ${escape(members.get(bye) || 'Former player')}</p>` : ''}</div>`;
    }).join('');
    const start = stage.startedAt || stage.scheduledStart;
    const end = stage.endedAt || stage.scheduledEnd;
    const actions = editable ? `<div class="actions">
      ${stageButton('Edit stage', 'edit', stage.id)}
      ${active ? stageButton('End now', 'end', stage.id, { type: 'danger' })
        : stageButton('Start now', 'start', stage.id, { type: 'primary', disabled: Boolean(campaign.stages.active) })}
    </div>` : '';
    const timing = `${span(stage.startedAt ? 'Started' : 'Starts', start ? dateTime.format(new Date(start)) : 'Manually')}
      ${span(stage.endedAt ? 'Ended' : 'Ends', end ? dateTime.format(new Date(end)) : 'Manually')}`;
    return `<details class="panel cm-stage" data-stage-id="${escape(stage.id)}"${expanded ? ' open' : ''}>
      <summary><span class="meta">${escape(label)}</span><strong>${escape(stage.name)}</strong></summary>
      <div class="stack">
      <div class="split cm-stage-heading"><div>${timing}</div>${actions}</div>
      ${stage.scheduledStart && !stage.startedAt && campaign.stages.active ? '<p class="meta">The current stage must end before this stage can start.</p>' : ''}
      <div class="split cm-stage-heading"><h4>Battle pairings</h4>
      ${editable && roster(campaign).length >= 2 ? `<div class="actions">${stageButton('Add pairing', 'add-pairing', stage.id, { glyph: 'plus' })}
          ${stageButton('Randomize pairings', 'randomize', stage.id, { disabled: protectedGames })}</div>` : ''}</div>
      ${editable && protectedGames ? '<p class="meta">Pairings cannot be regenerated after a province battle is reported.</p>' : ''}
      ${rows || empty('No pairings yet', editable && roster(campaign).length < 2 ? 'Pairings need at least two players.' : '')}
    </div></details>`;
  }

  function render(campaign, canEdit, expansion = new Map()) {
    if (!campaign.stages) return empty('Stage Planner is unavailable', 'Install the Stage Planner migration to manage stages.');
    const { active, next, previous } = campaign.stages;
    return `<div class="stack" aria-label="Stage Planner">
      ${stageCard('Current stage', active, campaign, canEdit, expansion.get(active?.id) ?? true)}
      ${stageCard('Next stage', next, campaign, canEdit, expansion.get(next?.id) ?? !active)}
      ${previous ? stageCard('Last completed stage', previous, campaign, false, expansion.get(previous.id) ?? false) : ''}
    </div>`;
  }

  function times(stage) {
    const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return `${stage?.startedAt ? '' : field('Scheduled start', 'start', localValue(stage?.scheduledStart), { type: 'datetime-local' })}
      ${field('Scheduled end', 'end', localValue(stage?.scheduledEnd), { type: 'datetime-local' })}
      <p class="meta">Times use ${escape(timezone || 'your local time zone')}. Leave either date blank for manual control.</p>`;
  }

  function act(action, id, { campaign, form, confirm, change }) {
    const stages = [campaign.stages?.active, campaign.stages?.next].filter(Boolean);
    const stage = stages.find(item => item.id === id);
    const pairedStage = stages.find(item => item.pairings.some(pairing => pairing.id === id));
    const pairing = pairedStage?.pairings.find(item => item.id === id);
    const campaignId = campaign.id;
    switch (action) {
      case 'stage-edit':
        if (id && !stage) return;
        form(stage ? 'Edit stage' : 'Plan next stage', field('Stage name', 'name', stage?.name, { required: true, maxLength: 80 }) + times(stage),
          'Save stage', values => change(() => ManagedCampaigns.saveStage(campaignId, stage?.id, {
            name: required(values.name, 'Stage name'), start: timestamp(values.start), end: timestamp(values.end),
          }), 'Stage saved.'));
        break;
      case 'stage-start':
      case 'stage-end': {
        if (!stage) return;
        const starting = action === 'stage-start';
        confirm(starting ? 'Start this stage now?' : 'End this stage now?',
          starting ? `${stage.name} will become the current stage.` : `${stage.name} will close. A due next stage will start automatically.`,
          starting ? 'Start stage' : 'End stage',
          () => ManagedCampaigns.transitionStage(campaignId, stage.id, starting ? 'start' : 'end'),
          starting ? 'Stage started.' : 'Stage ended.');
        break;
      }
      case 'stage-randomize': {
        if (!stage) return;
        const players = roster(campaign);
        const odd = players.length % 2 === 1;
        const modes = [
          ['everyone', 'Each player fights everyone once'],
          ['fixed', 'Each player fights X battles', odd],
          ['close-points', 'Closest army points (one round)', odd],
          ['high-low', 'Highest vs lowest win rate (one round)', odd],
        ];
        const modal = form('Randomize stage pairings', select('Pairing format', 'mode', modes, 'everyone') +
          field('Battles per player (X)', 'count', 1, { type: 'number', min: 1, max: players.length - 1 }) +
          (odd ? '<p class="meta">An odd roster gets one bye each round in a round robin. The other formats need an even roster.</p>' : '') +
          (stage.pairings.length ? '<label><input type="checkbox" name="replace" required> Replace existing pairings, battleplans and province assignments for this stage</label>' : ''),
          'Generate rounds', values => {
            if (stage.pairings.length && !values.replace) throw new Error('Confirm replacement of the existing pairings.');
            const rounds = generate(players, values.mode, Number(values.count));
            return change(() => ManagedCampaigns.generatePairings(campaignId, stage.id, rounds,
              stage.pairings.map(item => item.id).sort()), 'Battle rounds generated.');
          });
        const controls = modal.querySelector('form');
        const updateCount = () => {
          const fixed = controls.elements.mode.value === 'fixed';
          controls.elements.count.closest('.field').hidden = !fixed;
          controls.elements.count.disabled = !fixed;
          controls.elements.count.required = fixed;
        };
        controls.elements.mode.addEventListener('change', updateCount);
        updateCount();
        break;
      }
      case 'stage-add-pairing':
      case 'stage-edit-pairing': {
        const target = stage || pairedStage;
        if (!target || roster(campaign).length < 2) return;
        const players = [['', 'Choose a player'], ...roster(campaign).map(member => [member.id, member.name])];
        const inputs = (pairing?.round ? '' : select('First player', 'one', players, pairing?.playerOne || '') +
          select('Second player', 'two', players, pairing?.playerTwo || '')) +
          field('Battleplan', 'battleplan', pairing?.battleplan, { maxLength: 120, placeholder: 'Optional' });
        form(pairing ? 'Edit battle pairing' : 'Add battle pairing', inputs, 'Save pairing', values => {
          if (pairing?.round) Object.assign(values, { one: pairing.playerOne, two: pairing.playerTwo });
          if (!values.one || !values.two || values.one === values.two) throw new Error('Choose two different players.');
          return change(() => ManagedCampaigns.savePairing(campaignId, target.id, pairing?.id, values), 'Battle pairing saved.');
        });
        break;
      }
      case 'stage-remove-pairing':
        if (pairing) confirm('Remove this pairing?', 'The match will be removed from this stage’s plan.', 'Remove pairing',
          () => ManagedCampaigns.removePairing(campaignId, pairedStage.id, pairing.id), 'Battle pairing removed.');
        break;
      case 'stage-pairing-province': {
        if (!pairing || !campaign.games || !CampaignGames.atlasEnabled(campaign)) return;
        const game = CampaignGames.gameFor(campaign, pairing.id);
        const names = CampaignGames.membersById(campaign);
        const provinces = [...campaign.provinces].sort((a, b) => a.name.localeCompare(b.name));
        const options = [['', 'No province'], ...provinces.map(province => [String(province.id), province.name])];
        form('Battle location', `<p class="copy">${escape(CampaignGames.matchName(names, pairing.playerOne, pairing.playerTwo))}</p>
          ${select('Province', 'province', options, String(game?.provinceId ?? ''))}
          <p class="meta">The organizer can review province ownership after a result is reported.</p>`, 'Save location',
        values => change(() => ManagedCampaigns.setPairingProvince(campaignId, pairing.id,
          values.province ? Number(values.province) : null), 'Battle location saved.'));
        break;
      }
    }
  }

  function nextChange(stages) {
    const time = stages?.active ? stages.active.scheduledEnd : stages?.next?.scheduledStart;
    if (!time) return null;
    return Date.parse(time);
  }

  return { render, act, nextChange, generate };
})();
