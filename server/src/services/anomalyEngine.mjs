import { store } from '../db/store.mjs';

export function detectMarketAnomalies(snapshot, historyStore = store) {
  const prefs = historyStore.getAlertPreferences();
  const assets = snapshot?.assets || {};
  const events = [];


  for (const [symbol, asset] of Object.entries(assets)) {
    if (!asset?.available || !asset.lastUpdated || !Number.isFinite(asset.priceUsd)) continue;

    historyStore.recordSnapshot(symbol, {
      timestamp: asset.lastUpdated,
      priceUsd: asset.priceUsd,
      volume24hUsd: asset.volume24hUsd ?? null,
      change24h: asset.change24h ?? null,
    });

    if (
      Number.isFinite(asset.change24h) &&
      Math.abs(asset.change24h) >= prefs.priceMoveThresholdPct
    ) {
      events.push({
        asset: symbol,
        eventType: asset.change24h > 0 ? 'ELEVATED_UPSIDE_MOVE' : 'ELEVATED_DOWNSIDE_MOVE',
        observedValue: `${asset.change24h > 0 ? '+' : ''}${asset.change24h.toFixed(2)}% (24h)`,
        thresholdMultiple: Math.abs(asset.change24h) / prefs.priceMoveThresholdPct,
        comparisonBaseline: `Configured threshold ±${prefs.priceMoveThresholdPct}%`,
        timestamp: asset.lastUpdated,
        dataSource: asset.source || 'coingecko-rest',
        confidence: snapshot?.status === 'LIVE' || snapshot?.status === 'UPDATED' ? 'high' : 'medium',
        note: 'Statistical 24h movement exceeding threshold; observational only.',
      });
    }

    const history = historyStore.getSnapshots(symbol, 24);
    if (history.length >= 4 && typeof asset.volume24hUsd === 'number' && asset.volume24hUsd > 0) {
      const priorVols = history
        .filter(h => h.timestamp !== asset.lastUpdated)
        .map((h) => h.volume24hUsd)
        .filter((v) => typeof v === 'number' && v > 0);
      if (priorVols.length >= 3) {
        const avgVol = priorVols.reduce((a, b) => a + b, 0) / priorVols.length;
        const ratio = asset.volume24hUsd / avgVol;
        if (ratio >= prefs.volumeSpikeMultiplier) {
          events.push({
            asset: symbol,
            eventType: 'VOLUME_EXPANSION',
            observedValue: `${ratio.toFixed(2)}x recent baseline`,
            thresholdMultiple: ratio / prefs.volumeSpikeMultiplier,
            comparisonBaseline: `Avg 24h vol $${Math.round(avgVol).toLocaleString()}`,
            timestamp: asset.lastUpdated,
            dataSource: asset.source || 'coingecko-rest',
            confidence: 'medium',
            note: 'Observed 24h volume expansion relative to stored snapshots.',
          });
        }
      }
    }
  }

  const sol = assets.SOL;
  const paxg = assets.PAXG;
  if (
    sol?.available &&
    paxg?.available &&
    typeof sol.change24h === 'number' &&
    typeof paxg.change24h === 'number'
  ) {
    const divergence = Number((paxg.change24h - sol.change24h).toFixed(2));
    if (Math.abs(divergence) >= 3.0) {
      events.push({
        asset: 'PAXG/SOL',
        eventType: 'CROSS_ASSET_DIVERGENCE',
        observedValue: `${divergence > 0 ? '+' : ''}${divergence}% (PAXG vs SOL 24h)`,
        thresholdMultiple: Math.abs(divergence) / 3,
        comparisonBaseline: 'Configured cross-asset spread baseline ±3.0%',
        timestamp: sol.lastUpdated > paxg.lastUpdated ? sol.lastUpdated : paxg.lastUpdated,
        dataSource: sol.source || 'coingecko-rest',
        confidence: 'high',
        note: 'Relative 24h performance divergence between tokenized gold and SOL.',
      });
    }
  }

  historyStore.recordAnomalies(events);

  return events;
}
