'use strict';

function managedLedgerRoute(hash = location.hash) {
  const match = /^#?ledger\/([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})(?:\/(battle-view)(\/[^/]+\/[\w-]+)|\/([^/]+))?$/i.exec(hash);
  return match ? { id: match[1].toLowerCase(), page: match[2] || match[4] || 'overview', battle: match[3] } : null;
}

function ledgerHash(page, id = managedLedgerRoute()?.id) {
  return id && page !== 'campaigns' && !page.startsWith('campaign-management')
    ? `#ledger/${id}/${page}` : `#${page}`;
}

const ManagedLedger = (() => {
  const entries = new Map();
  const keyFor = (id, userId = Account.user?.id) => `ptg_managed_ledger_${userId}_${id}`;
  const entryFor = id => Account.user && entries.get(keyFor(id));

  function write(entry) {
    try {
      if (localStorage.getItem(entry.key) !== entry.stored) {
        entry.conflict = 'browser';
        throw new Error('Another tab changed this ledger. Export your changes before reloading.');
      }
      const { data, revision, dirty } = entry;
      const value = JSON.stringify({ data, revision, dirty });
      localStorage.setItem(entry.key, value);
      entry.stored = value;
      entry.available = true;
      return true;
    } catch (error) {
      entry.available = false;
      entry.error = error.message;
      return false;
    }
  }

  function load(id, notify) {
    const userId = Account.user?.id;
    if (!userId) return null;
    const key = keyFor(id, userId);
    if (entries.has(key)) return entries.get(key);
    const entry = { id, key, userId, notify, available: true };
    entries.set(key, entry);
    entry.loading = ManagedCampaigns.getLedger(id).then(({ data, revision, armyImported }) => {
      if (Account.user?.id !== userId || entries.get(key) !== entry) return;
      let cached;
      try {
        entry.stored = localStorage.getItem(key);
        cached = JSON.parse(entry.stored);
        if (cached) cached.data = Ledger.normalize(cached.data);
      } catch {
        cached = null;
      }
      Object.assign(entry, { data, revision, armyImported, dirty: false });
      if (Number.isSafeInteger(cached?.revision) && (cached.dirty || cached.revision === revision)) {
        Object.assign(entry, cached, { data: { ...cached.data, campaign: data.campaign } });
        if (cached.revision !== revision) {
          entry.conflict = 'cloud';
          entry.error = 'Your browser and cloud versions both changed.';
        }
      }
      if (!entry.conflict) write(entry);
      if (entry.dirty && !entry.conflict) queue(entry);
    }).catch(error => {
      entry.error = error.message || 'The ledger could not be opened.';
    }).finally(() => {
      entry.loading = null;
      notify?.(id, true);
    });
    return entry;
  }

  function queue(entry) {
    if (entry.conflict || entry.userId !== Account.user?.id) return;
    clearTimeout(entry.timer);
    entry.timer = setTimeout(() => flush(entry.id), 350);
  }

  async function flush(id) {
    const entry = entryFor(id);
    if (!entry) return;
    clearTimeout(entry.timer);
    entry.timer = null;
    while (entry.saving) await entry.saving;
    if (!entry.dirty || entry.conflict || entry.userId !== Account.user?.id) return;
    const data = JSON.stringify(entry.data);
    entry.error = '';
    entry.saving = (async () => {
      try {
        const { revision } = await ManagedCampaigns.saveLedger(id, JSON.parse(data), entry.revision);
        entry.revision = revision;
        entry.dirty = JSON.stringify(entry.data) !== data;
        write(entry);
      } catch (error) {
        if (error.code === 'P0002') entry.conflict = 'cloud';
        entry.error = error.message || 'The ledger could not be synced.';
      } finally {
        entry.saving = null;
        entry.notify?.(id);
      }
    })();
    entry.notify?.(id);
    await entry.saving;
  }

  function save(markDirty = true) {
    const entry = entryFor(managedLedgerRoute()?.id);
    if (!entry?.data) return false;
    if (markDirty) entry.dirty = true;
    const saved = write(entry);
    if (entry.dirty) queue(entry);
    return saved;
  }

  async function resolve(id, useLocal) {
    const entry = entryFor(id);
    if (!entry?.conflict || (entry.conflict === 'browser' && useLocal)) return;
    const { data, revision, armyImported } = await ManagedCampaigns.getLedger(id);
    if (entry !== entryFor(id)) return;
    entry.stored = localStorage.getItem(entry.key);
    entry.data = useLocal ? { ...entry.data, campaign: data.campaign } : data;
    Object.assign(entry, { revision, armyImported, dirty: useLocal, conflict: '', error: '' });
    write(entry);
    if (useLocal) await flush(id);
  }

  async function refreshDetails(id, canApply) {
    const entry = entryFor(id);
    if (!entry?.data) return;
    const { data, revision, armyImported } = await ManagedCampaigns.getLedger(id);
    if (entry !== entryFor(id) || entry.saving || revision < entry.revision || !canApply()) return;
    entry.armyImported = armyImported;
    if (!entry.dirty && !entry.conflict && revision > entry.revision) {
      Object.assign(entry, { data, revision });
      write(entry);
    } else {
      entry.data.campaign = data.campaign;
    }
    return true;
  }

  return {
    get current() { return entryFor(managedLedgerRoute()?.id) ?? null; },
    get: entryFor,
    load,
    retry(id) { return entries.delete(keyFor(id)); },
    clear() {
      for (const entry of entries.values()) clearTimeout(entry.timer);
      entries.clear();
    },
    save,
    async build(id, stage, province, kind, armyId) {
      const entry = entryFor(id);
      await flush(id);
      if (!entry || entry !== this.current || entry.dirty || entry.conflict) throw new Error('Sync the current ledger before building.');
      entry.saving = (async () => {
        const { data, revision } = await ManagedCampaigns.build(id, stage, province, kind, armyId, entry.revision);
        Object.assign(entry, { data: Ledger.normalize(data), revision });
        write(entry);
      })();
      try { await entry.saving; }
      catch (error) {
        if (error.code === 'P0002') { entry.conflict = 'cloud'; entry.error = error.message; }
        throw error;
      } finally {
        entry.saving = null;
        entry.notify?.(id);
      }
    },
    async recordStageBattle(id, battle) {
      const entry = entryFor(id);
      await flush(id);
      if (!entry || entry !== this.current || entry.dirty || entry.conflict) {
        throw new Error('Sync this ledger before recording the stage battle. Your draft is saved.');
      }
      if (entry.data.battles.some(item => item.pairingId === battle.pairingId)) throw new Error('This stage battle has already been recorded.');
      const data = { ...entry.data, battles: [...entry.data.battles, battle] };
      entry.saving = (async () => {
        const { revision } = await ManagedCampaigns.saveLedger(id, data, entry.revision);
        entry.data.battles.push(battle);
        entry.revision = revision;
        write(entry);
      })();
      try { await entry.saving; }
      catch (error) {
        if (error.code === 'P0002') {
          entry.conflict = 'cloud';
          entry.error = error.message;
        }
        throw error;
      }
      finally {
        entry.saving = null;
        entry.notify?.(id);
      }
    },
    async importArmy(id, source) {
      const entry = entryFor(id);
      await flush(id);
      if (!entry || entry !== entryFor(id) || entry !== this.current || entry.dirty || entry.conflict) {
        throw new Error('Sync the current ledger before importing a warband.');
      }
      if (entry.armyImported !== false) throw new Error('A warband has already been imported into this ledger.');
      const army = { ...source, id: Ledger.id() };
      const data = { ...entry.data, activeWarbandId: entry.data.activeWarbandId || army.id, armies: [...entry.data.armies, army] };
      const { revision } = await ManagedCampaigns.importArmy(id, data, entry.revision);
      Object.assign(entry, { data, revision, armyImported: true });
      write(entry);
    },
    flush,
    resolve,
    refreshDetails,
  };
})();
