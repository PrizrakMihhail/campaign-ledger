'use strict';

const CampaignEconomy = (() => {
  const buildings = {
    fortress: { name: 'Fortress', cost: 50, capital: true, description: 'Gain 10 Glory Points in each eligible aftermath.' },
    infirmary: { name: 'Infirmary', cost: 30, description: 'Heal D3 Battle Scars from one unit in each eligible aftermath.' },
    'trade-route': { name: 'Trade Route', cost: 25, resource: true, description: 'Gain 1 of your campaign resource in each eligible aftermath.' },
  };
  const emberstone = 'Emberstone Shards';
  const emberstoneActions = {
    'ember-enhancement': ['Gain an enhancement', 3], 'ember-spell': ['Gain a spell or prayer', 2],
    'ember-forge': ['Forge an Emberstone weapon', 2], 'ember-regiment': ['Hire a Ravaged Coast Regiment of Renown', 2],
  };

  function pack(settings) {
    if (!CampaignAddons.presetsEnabled(settings)) return '';
    return settings.pack === 'Ascension' || settings.pack === 'Blighted Wilds' ||
      (settings.pack === 'Ravaged Coast' && settings.resource === emberstone) ? settings.pack : '';
  }

  function rosterCost(battlepack, points) {
    if (battlepack !== 'Ravaged Coast') return points;
    const bracket = [100, 200, 300, 400, 500, 600, Infinity].findIndex(limit => points <= limit);
    return [2, 3, 4, 6, 8, 10, 15][bracket];
  }

  function canUseAction(warband, battleId, action, battlepack) {
    const recruitment = ['recruit', 'reinforce'];
    return Boolean(battleId) && !warband.ledger.some(entry => entry.battleId === battleId &&
      (entry.action === action || (battlepack !== 'Ascension' && recruitment.includes(entry.action) && recruitment.includes(action))));
  }

  function ownedBuildings(campaign, userId, battleDate) {
    if (!campaign || !CampaignAddons.buildingsEnabled(campaign.settings)) return [];
    const owned = new Set(campaign.provinces.filter(province => province.ownerId === userId).map(province => province.id));
    return (campaign.buildings ?? []).filter(building => owned.has(building.provinceId) && (!battleDate || building.date <= battleDate));
  }

  function aftermathBenefits(campaign, userId, battleDate, hasResource) {
    const kinds = new Set(ownedBuildings(campaign, userId, battleDate).map(building => building.kind));
    return { glory: kinds.has('fortress') ? 10 : 0, resource: hasResource && kinds.has('trade-route') ? 1 : 0,
      infirmary: kinds.has('infirmary') };
  }

  return { buildings, emberstone, emberstoneActions, pack, rosterCost, canUseAction, ownedBuildings, aftermathBenefits };
})();
