import fs from 'node:fs';
import path from 'node:path';
import { env } from '../config/env.mjs';


const DEFAULT_STATE = {
  schemaVersion: 1,
  snapshots: {},
  anomalies: [],
  investigations: [],
  marketReports: [],
  briefings: [],
  briefingUsage: { day: null, attempts: 0 },
  reportKeys: { market: [], pools: [] },
  alertPreferences: {
    priceMoveThresholdPct: 3.5,
    rwaSpreadThresholdPct: 1.0,
    volumeSpikeMultiplier: 2.0,
  },
  sourceStatus: {
    lastRestSync: null,
    lastWsTick: null,
    lastError: null,
  },
};

export class PersistentStore {
  constructor(dataDir = env.dataDir, { backups = dataDir === env.dataDir } = {}) {
    this.backups = backups;
    this.dataDir = dataDir;
    this.file = path.join(dataDir, 'afterhours-store.json');
    this.persistence = 'pending';
    this.state = structuredClone(DEFAULT_STATE);
    this.load();
  }

  load() {
    try {
      if (!fs.existsSync(this.dataDir)) {
        fs.mkdirSync(this.dataDir, { recursive: true });
      }
      if (fs.existsSync(this.file)) {
        const raw = fs.readFileSync(this.file, 'utf-8');
        const parsed = JSON.parse(raw);
        this.state = {
          ...structuredClone(DEFAULT_STATE),
          ...parsed,
          alertPreferences: {
            ...DEFAULT_STATE.alertPreferences,
            ...(parsed.alertPreferences || {}),
          },
        };
      }
      if (!Array.isArray(this.state.anomalies) || !this.state.snapshots || Array.isArray(this.state.snapshots) ||
          typeof this.state.snapshots !== 'object' || !Object.values(this.state.snapshots).every(Array.isArray)) {
        throw Error('Invalid market history');
      }
      if (!Array.isArray(this.state.briefings) || !Number.isSafeInteger(this.state.briefingUsage?.attempts) ||
          this.state.briefingUsage.attempts < 0) throw Error('Invalid briefing history');
      if (!Array.isArray(this.state.marketReports) || !Array.isArray(this.state.reportKeys?.market) ||
          !Array.isArray(this.state.reportKeys?.pools)) throw Error('Invalid report history');
      // Pending provider calls cannot survive a process restart. Keep the reserved attempt.
      for (const item of this.state.briefings) {
        if (item.explanation?.state === 'pending') item.explanation = {state:'failed'};
      }
      this.persistence = fs.existsSync(this.file) ? 'loaded' : 'pending';
    } catch {
      this.loadFailed = true;
      this.persistence = 'failed';
      this.state = structuredClone(DEFAULT_STATE);
    }
  }

  save() {
    // Never overwrite an existing store that failed to load.
    if (this.loadFailed) return;
    try {
      if (!fs.existsSync(this.dataDir)) {
        fs.mkdirSync(this.dataDir, { recursive: true });
      }
      const tmp = `${this.file}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.state), { encoding: 'utf8', mode: 0o600, flush: true });
      // Retain a parseable previous generation. Never silently roll back usage counters.
      if (this.backups && fs.existsSync(this.file) && (!this.lastBackup || Date.now() - this.lastBackup >= 900_000)) {
        const previous = fs.readFileSync(this.file, 'utf8');
        JSON.parse(previous);
        const backup = this.file + '.backup.json';
        fs.writeFileSync(backup + '.tmp', previous, { encoding: 'utf8', mode: 0o600, flush: true });
        fs.renameSync(backup + '.tmp', backup);
        this.lastBackup = Date.now();
      }
      fs.renameSync(tmp, this.file);
    } catch (error) {
      this.persistenceCode = error?.code ?? 'STORE_WRITE_ERROR';
      this.persistence = 'failed';
      return;
    }
    this.persistenceCode = null;
    this.persistence = 'saved';
  }

  getMarketReports(limit = 25) {
    return this.state.marketReports.slice(0, limit);
  }

  recordReports(channel, reports, evaluated) {
    // Missing observations do not count as recovery. Re-arm on a measured clear.
    const active = new Set(this.state.reportKeys[channel]);
    const present = new Set(reports.map(r => r.key));
    let changed = false;
    for (const key of active) {
      if (!present.has(key) && evaluated.has(key)) {
        active.delete(key);
        changed = true;
      }
    }
    for (const report of reports) {
      if (active.has(report.key)) continue;
      active.add(report.key);
      this.state.marketReports.unshift(report);
      changed = true;
    }
    if (changed) {
      this.state.reportKeys[channel] = [...active].slice(-256);
      this.state.marketReports.length = Math.min(100, this.state.marketReports.length);
      this.scheduleSave();
    }
  }

  // Coalesce monitoring writes during bursts; preferences still save immediately.
  scheduleSave() {
    if (this.pendingSave) return;
    if (this.persistence !== 'failed') this.persistence = 'pending';
    this.pendingSave = setTimeout(() => this.flush(), 5000);
    this.pendingSave.unref();
  }

  flush() {
    if (!this.pendingSave) return;
    clearTimeout(this.pendingSave);
    this.pendingSave = null;
    this.save();
  }

  recordSnapshot(symbol, snapshot) {
    if (!this.state.snapshots[symbol]) {
      this.state.snapshots[symbol] = [];
    }
    const list = this.state.snapshots[symbol];
    const last = list[list.length - 1];
    if (last && Date.parse(snapshot.timestamp) - Date.parse(last.timestamp) < 60_000) {
      return;
    }
    list.push(snapshot);
    if (list.length > 240) {
      this.state.snapshots[symbol] = list.slice(list.length - 240);
    }
    this.scheduleSave();
  }

  getSnapshots(symbol, limit = 48) {
    const list = this.state.snapshots[symbol] || [];
    return list.slice(Math.max(0, list.length - limit));
  }

  recordAnomalies(events) {
    // Store threshold transitions, while the live snapshot keeps current values.
    const keyOf = event => event.asset + ':' + event.eventType;
    const previous = this.activeSignals ?? new Set();
    this.activeSignals = new Set(events.map(keyOf));
    if (!events.length) return;
    const existingKeys = new Set(
      this.state.anomalies.map((e) => `${e.asset}:${e.eventType}:${e.timestamp}`)
    );
    let added = false;
    for (const ev of events) {
      if (previous.has(keyOf(ev))) continue;
      const key = `${ev.asset}:${ev.eventType}:${ev.timestamp}`;
      if (!existingKeys.has(key)) {
        this.state.anomalies.unshift(ev);
        existingKeys.add(key);
        added = true;
      }
    }
    if (added) {
      this.state.anomalies = this.state.anomalies.slice(0, 100);
      this.scheduleSave();
    }
  }

  getAnomalies(limit = 25) {
    return this.state.anomalies.slice(0, limit);
  }

  getAlertPreferences() {
    return { ...this.state.alertPreferences };
  }

  updateAlertPreferences(patch) {
    const previous = this.state.alertPreferences;
    this.state.alertPreferences = {
      ...this.state.alertPreferences,
      ...patch,
    };
    this.save();
    if (this.persistence === 'failed') this.state.alertPreferences = previous;
    return this.getAlertPreferences();
  }

  updateSourceStatus(patch) {
    this.state.sourceStatus = {
      ...this.state.sourceStatus,
      ...patch,
    };
    this.save();
  }
}

export const store = new PersistentStore();
