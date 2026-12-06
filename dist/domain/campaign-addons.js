'use strict';

const CampaignAddons = (() => {
  const mapEnabled = settings => settings?.addons?.map !== false;
  const presetsEnabled = settings => settings?.addons?.battlepacks === true;

  function normalize(value) {
    const addons = {};
    for (const key of ['map', 'battlepacks']) {
      if (typeof value?.[key] === 'boolean') addons[key] = value[key];
    }
    return Object.keys(addons).length ? { addons } : {};
  }

  function renownRanks(settings) {
    return presetsEnabled(settings) && ['Ascension', 'Blighted Wilds'].includes(settings.pack)
      ? [[5, 'Aspiring'], [15, 'Elite'], [30, 'Mighty'], [45, 'Legendary']] : [];
  }

  return { mapEnabled, presetsEnabled, normalize, renownRanks };
})();
