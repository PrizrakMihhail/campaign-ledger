'use strict';

const CampaignStages = (() => {
  const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  const stageButton = (label, action, id, options = {}) => button(label, `stage-${action}`, { id, ...options });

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

  function stageCard(label, stage, campaign, canEdit) {
    if (!stage) {
      const action = label === 'Next stage' && canEdit ? stageButton('Plan next stage', 'edit', '', { type: 'primary', glyph: 'plus' }) : '';
      return section(label, empty(label === 'Current stage' ? 'No stage in progress' : 'No stage planned', '', action));
    }
    const active = Boolean(stage.startedAt) && !stage.endedAt;
    const editable = canEdit && !stage.endedAt;
    const members = new Map(campaign.members.map(member => [member.id, member.name]));
    const rows = stage.pairings.map(pairing => `<div class="list-item split cm-pairing">
      <div><strong>${escape(members.get(pairing.playerOne) || 'Former player')} vs ${escape(members.get(pairing.playerTwo) || 'Former player')}</strong>
        ${pairing.battleplan ? `<p class="meta">${escape(pairing.battleplan)}</p>` : ''}</div>
      ${editable ? `<div class="actions">${stageButton('Edit pairing', 'edit-pairing', pairing.id)}${stageButton('Remove pairing', 'remove-pairing', pairing.id)}</div>` : ''}
    </div>`).join('');
    const start = stage.startedAt || stage.scheduledStart;
    const end = stage.endedAt || stage.scheduledEnd;
    const actions = editable ? `<div class="actions">
      ${stageButton('Edit stage', 'edit', stage.id)}
      ${active ? stageButton('End now', 'end', stage.id, { type: 'danger' })
        : stageButton('Start now', 'start', stage.id, { type: 'primary', disabled: Boolean(campaign.stages.active) })}
    </div>` : '';
    const timing = `${span(stage.startedAt ? 'Started' : 'Starts', start ? dateTime.format(new Date(start)) : 'Manually')}
      ${span(stage.endedAt ? 'Ended' : 'Ends', end ? dateTime.format(new Date(end)) : 'Manually')}`;
    return section(label, `<div class="stack">
      <div class="split cm-stage-heading"><div><h3>${escape(stage.name)}</h3>${timing}</div>${actions}</div>
      ${stage.scheduledStart && !stage.startedAt && campaign.stages.active ? '<p class="meta">The current stage must end before this stage can start.</p>' : ''}
      <div class="split cm-stage-heading"><h4>Battle pairings</h4>
        ${editable && members.size >= 2 ? stageButton('Add pairing', 'add-pairing', stage.id, { glyph: 'plus' }) : ''}</div>
      ${rows || empty('No pairings yet', editable && members.size < 2 ? 'Pairings need at least two players.' : '')}
    </div>`);
  }

  function render(campaign, canEdit) {
    if (!campaign.stages) return empty('Stage Planner is unavailable', 'Install the Stage Planner migration to manage stages.');
    const { active, next, previous } = campaign.stages;
    return `<div class="stack" aria-label="Stage Planner">
      ${stageCard('Current stage', active, campaign, canEdit)}
      ${stageCard('Next stage', next, campaign, canEdit)}
      ${previous ? stageCard('Last completed stage', previous, campaign, false) : ''}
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
      case 'stage-add-pairing':
      case 'stage-edit-pairing': {
        const target = stage || pairedStage;
        if (!target || campaign.members.length < 2) return;
        const players = [['', 'Choose a player'], ...campaign.members.map(member => [member.id, member.name])];
        const inputs = select('First player', 'one', players, pairing?.playerOne || '') +
          select('Second player', 'two', players, pairing?.playerTwo || '') +
          field('Battleplan', 'battleplan', pairing?.battleplan, { maxLength: 120, placeholder: 'Optional' });
        form(pairing ? 'Edit battle pairing' : 'Add battle pairing', inputs, 'Save pairing', values => {
          if (!values.one || !values.two || values.one === values.two) throw new Error('Choose two different players.');
          return change(() => ManagedCampaigns.savePairing(campaignId, target.id, pairing?.id, values), 'Battle pairing saved.');
        });
        break;
      }
      case 'stage-remove-pairing':
        if (pairing) confirm('Remove this pairing?', 'The match will be removed from this stage’s plan.', 'Remove pairing',
          () => ManagedCampaigns.removePairing(campaignId, pairedStage.id, pairing.id), 'Battle pairing removed.');
        break;
    }
  }

  function nextChange(stages) {
    const time = stages?.active ? stages.active.scheduledEnd : stages?.next?.scheduledStart;
    if (!time) return null;
    return Date.parse(time);
  }

  return { render, act, nextChange };
})();
