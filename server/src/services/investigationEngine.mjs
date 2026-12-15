// Comparisons are observations from a single provider. Retrieval time is not trade time.
const maxSkew = 30_000;
const minReserve = 10_000;
const spreadThreshold = 2;
const validPrice = row => Number.isFinite(row.priceUsd) && row.priceUsd > 0;
const identity = r => r.id + ':' + r.mint;
const poolKey = r => identity(r) + ':' + r.poolAddress;
const pct = n => n.toFixed(2) + '%';

function observation(row) {
  const { id, mint, poolAddress, dex, priceUsd, reserveUsd, volume24hUsd, retrievedAt, source, baseMint, quoteMint } = row;
  return { id, mint, poolAddress, dex, priceUsd, reserveUsd, volume24hUsd, retrievedAt, source, baseMint, quoteMint };
}

export function compareVenues(rows) {
  const groups = new Map();
  for (const r of rows) {
    if (!r.dex || !r.id || !r.mint || !validPrice(r) || !Number.isFinite(r.reserveUsd) ||
        r.reserveUsd < minReserve || !Number.isFinite(r.retrievedAt)) continue;
    const venues = groups.get(identity(r)) ?? new Map();
    if (!venues.has(r.dex) || venues.get(r.dex).reserveUsd < r.reserveUsd) venues.set(r.dex, r);
    groups.set(identity(r), venues);
  }
  const comparisons = [];
  for (const venues of groups.values()) {
    const sorted = [...venues.values()].sort((a,b) => a.priceUsd - b.priceUsd);
    for (let i = 0; i < sorted.length; i++) {
      for (const high of sorted.slice(i+1)) {
        const low = sorted[i];
        if (low.poolAddress === high.poolAddress || Math.abs(high.retrievedAt - low.retrievedAt) > maxSkew) continue;
        const gapPct = (high.priceUsd - low.priceUsd) / low.priceUsd * 100;
        if (!Number.isFinite(gapPct)) continue;
        comparisons.push({ id: low.id, mint: low.mint, symbol: low.symbol,
          gapPct, low: observation(low), high: observation(high) });
      }
    }
  }
  return comparisons.sort((a,b) => b.gapPct - a.gapPct);
}

export class InvestigationEngine {
  constructor(history) {
    this.history = history;
    this.previous = new Map();
    this.comparisons = [];
    this.status = { market: 'pending', pools: 'pending' };
  }

  market(events, assets) {
    const evaluated = new Set();
    for (const [symbol, a] of Object.entries(assets)) {
      if (!a.available) continue;
      if (Number.isFinite(a.change24h)) {
        evaluated.add(symbol + ':ELEVATED_UPSIDE_MOVE');
        evaluated.add(symbol + ':ELEVATED_DOWNSIDE_MOVE');
      }
      if (Number.isFinite(a.volume24hUsd)) evaluated.add(symbol + ':VOLUME_EXPANSION');
    }
    if (assets.PAXG?.available && assets.SOL?.available && Number.isFinite(assets.PAXG.change24h) &&
        Number.isFinite(assets.SOL.change24h)) evaluated.add('PAXG/SOL:CROSS_ASSET_DIVERGENCE');
    const reports = events.map(e => ({
      key: e.asset + ':' + e.eventType, type: e.eventType, symbol: e.asset,
      thresholdMultiple: e.thresholdMultiple,
      timestamp: e.timestamp, provider: e.dataSource, confidence: 'limited',
      reason: 'Single provider market observation. Cause unverified.',
      summary: e.asset + ' ' + e.observedValue + ' against ' + e.comparisonBaseline + '.',
      evidence: e.asset.split('/').map(sym => assets[sym]).filter(Boolean).map(a => ({
        id: a.coingeckoId, priceUsd: a.priceUsd, change24h: a.change24h, volume24hUsd: a.volume24hUsd,
        observedAt: a.lastUpdated, source: a.source,
      })),
    }));
    this.history.recordReports('market', reports, evaluated);
    this.status.market = Object.values(assets).some(a => a.available) ? 'evaluated' : 'unavailable';
  }

  pools(snapshot) {
    this.comparisons = [];
    this.status.pools = snapshot.state;
    if (snapshot.state !== 'live') {
      this.previous.clear();
      return;
    }
    const comparisons = compareVenues(snapshot.rows);
    const evaluated = new Set(), reports = [], next = new Map();
    const add = (key, type, row, summary, evidence, thresholdMultiple, corroborated = false) => {
      reports.push({ key, type, thresholdMultiple, id: row.id, mint: row.mint, symbol: row.symbol,
        timestamp: new Date(row.retrievedAt).toISOString(), provider: 'CoinGecko Onchain',
        confidence: corroborated && !snapshot.partial ? 'moderate' : 'limited',
        reason: snapshot.partial ? 'Partial scan. Cause unverified.' : corroborated
          ? 'Two venues sampled by one provider. Trade times and executable prices unverified.'
          : 'Same pool sampled twice. Price changes and reserve changes do not establish a cause.',
        summary, evidence });
    };
    for (const c of comparisons) {
      const prefix = 'gap:' + identity(c) + ':';
      const key = prefix + c.low.dex + ':' + c.high.dex;
      evaluated.add(prefix + c.high.dex + ':' + c.low.dex);
      evaluated.add(key);
      if (c.gapPct >= spreadThreshold) {
        add(key, 'VENUE_PRICE_GAP', { ...c, retrievedAt: Math.max(c.low.retrievedAt,c.high.retrievedAt) },
          c.symbol + ' priced ' + pct(c.gapPct) + ' higher on ' + c.high.dex + ' than ' + c.low.dex +
          ' (threshold ' + spreadThreshold + '%).', [c.low,c.high], c.gapPct / spreadThreshold, true);
      }
    }
    const threshold = this.history.getAlertPreferences().priceMoveThresholdPct;
    for (const row of snapshot.rows) {
      const key = poolKey(row);
      const prior = this.previous.get(key);
      next.set(key, row);
      if (!prior || prior.baseMint !== row.baseMint || prior.quoteMint !== row.quoteMint ||
          prior.source !== row.source || prior.dex !== row.dex || row.retrievedAt <= prior.retrievedAt ||
          row.retrievedAt - prior.retrievedAt >= 180_000) continue;
      const samples = [observation(prior),observation(row)];
      if (prior.reserveUsd > 0 && Number.isFinite(row.reserveUsd)) {
        evaluated.add('reserve:' + key);
        const drop = (1 - row.reserveUsd / prior.reserveUsd) * 100;
        if (drop >= 25) add('reserve:' + key, 'POOL_RESERVE_DROP', row,
          row.symbol + ' pool reserves declined ' + pct(drop) + ' between scans (threshold 25%).', samples, drop / 25);
      }
      if (validPrice(prior) && validPrice(row)) {
        const move = (row.priceUsd - prior.priceUsd) / prior.priceUsd * 100;
        evaluated.add('up:' + key);
        evaluated.add('down:' + key);
        if (Number.isFinite(move) && Math.abs(move) >= threshold) {
          add((move > 0 ? 'up:' : 'down:') + key, 'POOL_PRICE_MOVE', row,
            row.symbol + ' pool price changed ' + pct(move) + ' between scans (threshold ±' + threshold + '%).', samples, Math.abs(move) / threshold);
        }
      }
    }
    this.history.recordReports('pools', reports, evaluated);
    this.previous = next;
    this.comparisons = comparisons;
    this.checkedAt = snapshot.checkedAt;
  }

  snapshot(pools) {
    const current = pools.state === 'live' && pools.checkedAt === this.checkedAt && this.status.pools === 'live';
    return { status: { ...this.status, pools: pools.state === 'live' ? this.status.pools : pools.state },
      persistence: this.history.persistence, partial: pools.partial,
      comparisons: current ? this.comparisons : [], expiresAt: current ? pools.expiresAt : null,
      criteria: { minReserveUsd: minReserve, maxRetrievalSkewMs: maxSkew, gapThresholdPct: spreadThreshold },
      history: this.history.getMarketReports(100) };
  }
}
