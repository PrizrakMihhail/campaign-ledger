'use strict';

const ManagedCampaigns = (() => {
  const maxStartingPlayers = 32;
  const missingRpc = code => code === 'PGRST202' || code === '42883';
  const buildingsUpdateRequired = () => new Error('Apply campaign_buildings.sql in Supabase before enabling Province buildings.');

  async function rpc(name, args) {
    if (!Account.user || !Account.client) throw new Error('Sign in to manage shared campaigns.');
    const { data, error } = await Account.client.rpc(`managed_campaign_${name}`, args);
    if (!error) return data;
    const missing = missingRpc(error.code);
    throw Object.assign(new Error(missing
      ? 'Shared campaigns are unavailable until the Campaign Management migration is installed.'
      : error.message || 'The campaign request failed.'), { code: error.code });
  }

  async function requireBuildingsUpdate(id = null) {
    try { await rpc('buildings', { p_campaign: id }); }
    catch (error) {
      if (missingRpc(error.code)) throw buildingsUpdateRequired();
      // The creation form has no campaign ID yet. A membership error confirms the endpoint exists.
      if (id !== null || error.code !== '42501') throw error;
    }
  }

  function settings(value) {
    const { campaign } = Ledger.normalize({ ...Ledger.blank(), campaign: value });
    return { ...campaign, stage: String(value.stage || '').trim() || 'Opening',
      ...(value.worldType !== undefined ? { worldType: value.worldType || null, worldName: value.worldName || '' } : {}) };
  }

  function summaries(data) {
    return data.armies.map(a => {
      const results = Ledger.record(data, a.id);
      const warlord = Ledger.warlord(a);
      return {
        id: a.id, name: a.name, faction: a.faction, glory: Ledger.balance(data, a), points: Ledger.points(a, data.battles),
        battles: Object.values(results).reduce((total, count) => total + count, 0), wins: results.Victory,
        warlord: warlord ? Ledger.unitName(warlord) : a.warlord,
        color: a.color, active: a.id === data.activeWarbandId, archived: a.archived,
      };
    }).sort((a, b) => Number(b.active) - Number(a.active) || Number(a.archived) - Number(b.archived));
  }

  return {
    maxStartingPlayers,
    list: () => rpc('list'),
    async get(id) {
      const campaign = await rpc('get', { p_campaign: id });
      if (!campaign) return campaign;
      try {
        campaign.games = await rpc('game_features', { p_campaign: id });
      } catch (error) {
        if (!missingRpc(error.code)) throw error;
      }
      if (CampaignAddons.buildingsEnabled(campaign.settings)) {
        try { campaign.buildings = await rpc('buildings', { p_campaign: id }); }
        catch (error) { if (!missingRpc(error.code)) throw error; }
      }
      return campaign;
    },
    listOpponents: id => rpc('opponents', { p_campaign: id }),
    opponentRoster: (id, memberId) => rpc('opponent_roster', { p_campaign: id, p_member: memberId }),
    async pairingScores(id, pairingId, opponentId, changes) {
      const args = { p_campaign: id, p_pairing: pairingId, p_opponent: opponentId, p_changes: changes };
      try { return await rpc('pairing_scores', args); }
      catch (error) {
        if (error.code !== 'P0001' || error.message !== 'Each score update must contain two scores for a valid round.' ||
          !Object.values(changes).some(row => row.length === 3)) throw error;
        const scores = Object.fromEntries(Object.entries(changes).map(([round, row]) => [round, row.slice(0, 2)]));
        return rpc('pairing_scores', { ...args, p_changes: scores });
      }
    },
    create({ settings: value, startingPlayers, mapStyle, provinces }) {
      if (!Number.isInteger(startingPlayers) || startingPlayers < 1 || startingPlayers > maxStartingPlayers) {
        throw new Error(`Starting players must be between 1 and ${maxStartingPlayers}.`);
      }
      const create = () => rpc('create', { p_settings: settings(value), p_starting_players: startingPlayers, p_map_style: mapStyle, p_provinces: provinces });
      return value.addons?.buildings === true ? requireBuildingsUpdate().then(create) : create();
    },
    join(code, importedLedger) {
      const cleanCode = String(code || '').trim().toUpperCase().replace(/[-\s]/g, '');
      if (!/^[0-9A-F]{16}$/.test(cleanCode)) throw new Error('Enter the campaign’s 16-character join code.');
      const ledger = importedLedger ? Ledger.normalize(importedLedger) : null;
      return rpc('join', { p_code: cleanCode, p_ledger: ledger, p_armies: ledger ? summaries(ledger) : [] });
    },
    async getLedger(id) {
      const { data, revision, armyImported } = await rpc('get_ledger', { p_campaign: id });
      return { data: Ledger.normalize(data), revision, armyImported };
    },
    saveLedger(id, data, expectedRevision) {
      const ledger = Ledger.normalize(data);
      return rpc('save_ledger', { p_campaign: id, p_ledger: ledger, p_armies: summaries(ledger), p_revision: expectedRevision });
    },
    build(id, stageId, provinceId, kind, armyId, revision) {
      return rpc('build', { p_campaign: id, p_stage: stageId, p_province: provinceId, p_kind: kind, p_army: armyId, p_revision: revision });
    },
    importArmy(id, data, expectedRevision) {
      const ledger = Ledger.normalize(data);
      return rpc('import_army', { p_campaign: id, p_ledger: ledger, p_armies: summaries(ledger), p_revision: expectedRevision });
    },
    generatePairings: (id, stageId, rounds, expected) => rpc('generate_pairings', {
      p_campaign: id, p_stage: stageId, p_rounds: rounds, p_expected: expected,
    }),
    async updateSettings(id, value) {
      const enablingBuildings = value.addons?.buildings === true;
      if (enablingBuildings) await requireBuildingsUpdate(id);
      const result = await rpc('update_settings', { p_campaign: id, p_settings: settings(value) });
      if (enablingBuildings) {
        const campaign = await rpc('get', { p_campaign: id });
        if (campaign?.settings?.addons?.buildings !== true) throw buildingsUpdateRequired();
      }
      return result;
    },
    saveStage: (id, stageId, { name, start, end }) => rpc('save_stage', {
      p_campaign: id, p_stage: stageId || null, p_name: name, p_start: start, p_end: end,
    }),
    transitionStage: (id, stageId, action) => rpc('transition_stage', {
      p_campaign: id, p_stage: stageId, p_action: action,
    }),
    savePairing: (id, stageId, pairingId, { one, two, battleplan }) => rpc('save_pairing', {
      p_campaign: id, p_stage: stageId, p_pairing: pairingId || null, p_one: one, p_two: two, p_battleplan: battleplan,
    }),
    removePairing: (id, stageId, pairingId) => rpc('remove_pairing', { p_campaign: id, p_stage: stageId, p_pairing: pairingId }),
    updateProvince: (id, provinceId, { name, ownerId }) => rpc('update_province', {
      p_campaign: id, p_province: provinceId, p_name: name, p_owner: ownerId || null,
    }),
    setPairingProvince: (id, pairingId, provinceId) => rpc('pairing_province', {
      p_campaign: id, p_pairing: pairingId, p_province: provinceId || null,
    }),
    resolveProvinceBattle: (id, pairingId, decision, expectedOwnerId, expectedWinnerId) => rpc('resolve_province_battle', {
      p_campaign: id, p_pairing: pairingId, p_decision: decision,
      p_expected_owner: expectedOwnerId || null, p_expected_winner: expectedWinnerId || null,
    }),
    exportArchive: id => rpc('export_archive', { p_campaign: id }),
    setModerator: (id, memberId, enabled) => rpc('set_moderator', { p_campaign: id, p_member: memberId, p_enabled: enabled }),
    setCoMaster: (id, memberId, enabled) => rpc('set_co_master', { p_campaign: id, p_member: memberId, p_enabled: enabled }),
    transferMaster: (id, memberId) => rpc('transfer_master', { p_campaign: id, p_member: memberId }),
    deleteCampaign: id => rpc('delete', { p_campaign: id }),
    depart: (id, memberId = null) => rpc('depart', { p_campaign: id, p_member: memberId }),
    allowFirstConquest: (id, memberId, enabled) => rpc('allow_first_conquest', { p_campaign: id, p_member: memberId, p_enabled: enabled }),
    claimProvince: (id, provinceId) => rpc('claim_province', { p_campaign: id, p_province: provinceId }),
  };
})();
