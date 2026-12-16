import { env } from '../config/env.mjs';
import { TARGET_ASSETS, findTargetById } from '../services/assetDiscovery.mjs';
import { fetchAllMarketsRest } from '../services/coingeckoRest.mjs';
import { CoinGeckoWebSocketClient } from '../services/coingeckoWebSocket.mjs';
import { getAssetMarketSession } from '../services/marketHours.mjs';
import { appendSparklineTick } from '../services/marketNormalizer.mjs';

import { detectMarketAnomalies } from '../services/anomalyEngine.mjs';
import { store } from '../db/store.mjs';

export class MarketBroadcaster {
  constructor({ fetchMarkets = fetchAllMarketsRest, analyze = detectMarketAnomalies, maxClients = 200 } = {}) {
    this.fetchMarkets = fetchMarkets;
    this.analyze = analyze;
    this.maxClients = maxClients;
    this.clients = new Set();
    this.assets = {};
    this.anomalies = [];
    this.status = 'OFFLINE';
    this.wsConnected = false;
    this.streamSymbols = new Set();
    this.wsError = null;
    this.restError = null;
    this.lastRestSuccess = null;
    this.lastRestAttempt = null;
    this.lastTick = null;
    this.stopped = false;
    this.wsClient = new CoinGeckoWebSocketClient({
      onTick: tick => this.handleWsTick(tick),
      onStatusChange: (connected, reason) => this.handleWsStatus(connected, reason),
    });
  }

  start() {
    if (this.timer) return;
    this.stopped = false;
    this.wsClient.start(TARGET_ASSETS.map(a => a.defaultId));
    this.timer = setInterval(() => this.maintain(), 5000);
    void this.refreshFromRest().catch(() => {});
  }

  stop() {
    this.stopped = true;
    clearInterval(this.timer);
    this.timer = null;
    this.wsClient.stop();
    this.wsConnected = false;
    this.streamSymbols.clear();
    store.flush();
    for (const client of this.clients) client.raw.end();
    this.clients.clear();
  }

  maintain() {
    const now = Date.now();
    this.wsClient.checkHealth(now);
    this.evaluateStaleness(now);
    if (this.inFlightRest || now - Date.parse(this.lastRestAttempt) < env.restPollIntervalMs) return;
    const targets = TARGET_ASSETS.filter(cfg => {
      const asset = this.assets[cfg.symbol];
      return !this.wsConnected || asset?.freshness !== 'LIVE';
    });
    if (targets.length) {
      void this.refreshFromRest({ targets, chartsEnabled: !this.wsConnected || !this.lastRestSuccess }).catch(() => {});
    }
  }

  refreshFromRest(options) {
    if (this.inFlightRest) return this.inFlightRest;
    this.lastRestAttempt = new Date().toISOString();
    this.inFlightRest = Promise.resolve().then(() => this.fetchMarkets(options))
      .then(res => {
        if (this.stopped) return;
        const now = Date.now();
        for (const [symbol, next] of Object.entries(res.assets)) {
          const prev = this.assets[symbol];
          const time = Date.parse(next.lastUpdated);
          const valid = next.available && Number.isFinite(next.priceUsd) && next.priceUsd > 0 &&
            Number.isFinite(time) && time <= now;
          if (!valid) {
            if (!prev?.lastUpdated) this.assets[symbol] = { ...next, priceUsd: null, available: false,
              lastUpdated: null, freshness: next.available ? 'UNVERIFIED' : 'UNAVAILABLE' };
            continue;
          }
          if (prev?.lastUpdated && time <= Date.parse(prev.lastUpdated)) {
            if (next.sparkline?.length && !prev.historyLoaded) {
              prev.sparkline = [...next.sparkline, ...prev.sparkline.filter(p => p.ts > next.sparkline.at(-1).ts)];
              prev.historyLoaded = true;
            }
            continue;
          }
          const useHistory = next.sparkline?.length && (!prev?.sparkline?.length ||
            next.sparkline.at(-1).ts >= prev.sparkline.at(-1).ts);
          this.assets[symbol] = { ...next, receivedAt: new Date(now).toISOString(),
            historyLoaded: Boolean(useHistory || prev?.historyLoaded),
            sparkline: useHistory ? next.sparkline : appendSparklineTick(prev?.sparkline, time, next.priceUsd) };
        }
        this.lastRestSuccess = new Date(now).toISOString();
        this.restError = null;
        this.evaluateStaleness(now, true);
        const snap = this.getSnapshot();
        this.broadcast('snapshot', snap);
        return snap;
      }).catch(err => {
        if (this.stopped) return;
        this.restError = err instanceof Error ? err.message : 'REST refresh failed';
        this.evaluateStaleness();
        this.broadcast('status', this.getSnapshot());
        throw err;
      }).finally(() => { this.inFlightRest = null; });
    return this.inFlightRest;
  }

  handleWsStatus(connected, reason) {
    this.wsConnected = connected;
    if (!connected) this.streamSymbols.clear();
    this.wsError = connected ? null : reason;
    this.evaluateStaleness();
    this.broadcast('status', this.getSnapshot());
  }

  handleWsTick(tick) {
    const cfg = findTargetById(tick.coingeckoId);
    if (this.stopped || !cfg || !Number.isFinite(tick.priceUsd) || tick.priceUsd <= 0) return;
    const now = Date.now();
    const time = tick.epochSec * 1000;
    const prev = this.assets[cfg.symbol];
    if (!Number.isFinite(time) || time > now || now - time >= env.staleThresholdMs ||
        time < Date.parse(prev?.lastUpdated)) return;
    this.lastTick = new Date(now).toISOString();
    this.streamSymbols.add(cfg.symbol);
    const asset = {
      symbol: cfg.symbol, name: cfg.name, assetClass: cfg.assetClass, coingeckoId: cfg.defaultId,
      priceUsd: tick.priceUsd, change24h: tick.change24h ?? null,
      volume24hUsd: tick.volume24hUsd ?? null, marketCapUsd: tick.marketCapUsd ?? null,
      historyLoaded: prev?.historyLoaded,
      sparkline: appendSparklineTick(prev?.sparkline, time, tick.priceUsd),
      marketSession: getAssetMarketSession(cfg.assetClass),
      source: 'coingecko-ws', lastUpdated: new Date(time).toISOString(), receivedAt: this.lastTick,
    };
    this.assets[cfg.symbol] = asset;
    this.evaluateStaleness(now, true);
    this.broadcast('tick', { status: this.status, wsConnected: this.wsConnected,
      updatedAt: this.lastUpdatedAt, asset });
  }

  evaluateStaleness(now = Date.now(), ingestion = false) {
    let changed = false;
    let fresh = 0;
    let streams = 0;
    let latest = 0;
    for (const asset of Object.values(this.assets)) {
      const ts = Date.parse(asset.lastUpdated);
      if (!Number.isFinite(ts)) continue;
      latest = Math.max(latest, ts);
      const valid = ts <= now && now - ts < env.staleThresholdMs;
      const streaming = this.wsConnected && this.streamSymbols.has(asset.symbol) && asset.source === 'coingecko-ws';
      const freshness = valid ? (streaming ? 'LIVE' : 'UPDATED') : 'STALE';
      changed ||= asset.freshness !== freshness;
      asset.freshness = freshness;
      asset.available = valid;
      if (valid) fresh++;
      if (valid && streaming) streams++;
    }
    this.lastUpdatedAt = latest ? new Date(latest).toISOString() : null;
    this.status = fresh === 0 ? (latest ? 'STALE' : 'OFFLINE') :
      fresh !== TARGET_ASSETS.length ? 'PARTIAL' : streams === fresh ? 'LIVE' : 'UPDATED';
    if (ingestion || changed) {
      try {
        this.anomalies = this.analyze({ assets: this.assets, status: this.status });
        this.onAnalysis?.(this.anomalies, this.assets);
        this.analysisError = null;
        this.lastEvaluation = new Date(now).toISOString();
      } catch {
        this.anomalies = [];
        this.analysisError = 'Anomaly evaluation failed';
      }
      if (changed && !ingestion) this.broadcast('status', this.getSnapshot());
    }
  }

  getSnapshot() {
    const coverage = Object.fromEntries(TARGET_ASSETS.map(({ symbol }) =>
      [symbol, this.assets[symbol]?.freshness ?? (this.restError ? 'FAILED' : 'PENDING')]));
    return {
      ok: ['LIVE', 'UPDATED', 'PARTIAL'].includes(this.status),
      status: this.status, wsConnected: this.wsConnected, coverage,
      plan: env.isPro ? 'pro' : 'demo',
      endpoint: this.wsConnected ? 'stream.coingecko.com/v1' : new URL(env.coingeckoBaseUrl).host + '/api/v3',
      updatedAt: this.lastUpdatedAt ?? null,
      diagnostics: {
        lastRestAttempt: this.lastRestAttempt, lastRestSuccess: this.lastRestSuccess,
        lastTick: this.lastTick, lastMessage: this.wsClient.lastFrameMs ?
          new Date(this.wsClient.lastFrameMs).toISOString() : null,
        lastEvaluation: this.lastEvaluation ?? null, analysisError: this.analysisError ?? null,
        restError: this.restError, wsError: this.wsError, staleThresholdMs: env.staleThresholdMs,
      },
      error: this.restError || this.wsError || this.analysisError || null,
      assets: Object.fromEntries(Object.entries(this.assets).map(([key, asset]) => [key, { ...asset }])),
      anomalies: this.anomalies,
    };
  }

  addSseClient(reply) {
    if (this.clients.size >= this.maxClients) return false;
    this.clients.add(reply);
    reply.raw.on('close', () => {
      this.clients.delete(reply);
    });
    reply.raw.write(`event: snapshot\ndata: ${JSON.stringify(this.getSnapshot())}\n\n`);
    return true;
  }

  broadcast(eventName, payload) {
    const line = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const client of this.clients) {
      try {
        // Bound queued data for a stalled browser. EventSource reconnects with a snapshot.
        if (client.raw.writableNeedDrain) {
          client.raw.destroy();
          this.clients.delete(client);
        } else client.raw.write(line);
      } catch {
        this.clients.delete(client);
      }
    }
  }
}
