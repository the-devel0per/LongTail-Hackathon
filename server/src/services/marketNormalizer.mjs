import { getAssetMarketSession } from './marketHours.mjs';

export function formatChartPoints(prices) {
  if (!Array.isArray(prices) || prices.length === 0) return [];
  const targetCount = 18;
  const step = Math.max(1, Math.floor(prices.length / targetCount));
  const points = [];
  const seenTimes = new Set();

  for (let i = 0; i < prices.length; i += step) {
    const pair = prices[i];
    if (Array.isArray(pair) && typeof pair[0] === 'number' && typeof pair[1] === 'number') {
      const d = new Date(pair[0]);
      const time = `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
      if (!seenTimes.has(time)) {
        seenTimes.add(time);
        points.push({
          ts: pair[0],
          time,
          price: Number(pair[1].toFixed(4)),
        });
      }
    }
  }

  const last = prices[prices.length - 1];
  if (Array.isArray(last) && typeof last[0] === 'number' && typeof last[1] === 'number') {
    const d = new Date(last[0]);
    const time = `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
    if (!seenTimes.has(time)) {
      points.push({
        ts: last[0],
        time,
        price: Number(last[1].toFixed(4)),
      });
    }
  }

  return points.sort((a, b) => a.ts - b.ts);
}

export function appendSparklineTick(existingPoints, epochMs, price) {
  if (typeof price !== 'number' || !Number.isFinite(price)) return existingPoints || [];
  const base = Array.isArray(existingPoints) ? [...existingPoints] : [];
  const d = new Date(epochMs);
  const time = `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}:${String(d.getUTCSeconds()).padStart(2, '0')}`;

  const last = base[base.length - 1];
  if (last && last.ts >= epochMs) {
    if (last.ts === epochMs && last.price !== price) {
      base[base.length - 1] = { ts: epochMs, time, price: Number(price.toFixed(4)) };
    }
    return base;
  }

  base.push({ ts: epochMs, time, price: Number(price.toFixed(4)) });
  if (base.length > 28) {
    return base.slice(base.length - 28);
  }
  return base;
}

export function normalizeRestMarketRow(cfg, row, sparkline) {
  const session = getAssetMarketSession(cfg.assetClass);
  if (!Number.isFinite(row?.current_price) || row.current_price <= 0) {
    return {
      symbol: cfg.symbol,
      name: cfg.name,
      assetClass: cfg.assetClass,
      coingeckoId: cfg.defaultId,
      available: false,
      reason: 'Asset unavailable on CoinGecko',
      priceUsd: null,
      change24h: null,
      volume24hUsd: null,
      marketCapUsd: null,
      high24hUsd: null,
      low24hUsd: null,
      sparkline: [],
      marketSession: session,
      source: 'coingecko-rest',
      lastUpdated: null,
    };
  }

  return {
    symbol: cfg.symbol,
    name: cfg.name,
    assetClass: cfg.assetClass,
    coingeckoId: row.id,
    available: true,
    priceUsd: row.current_price,
    change24h:
      typeof row.price_change_percentage_24h === 'number'
        ? Number(row.price_change_percentage_24h.toFixed(2))
        : null,
    volume24hUsd: typeof row.total_volume === 'number' ? row.total_volume : null,
    marketCapUsd: typeof row.market_cap === 'number' ? row.market_cap : null,
    high24hUsd: typeof row.high_24h === 'number' ? row.high_24h : null,
    low24hUsd: typeof row.low_24h === 'number' ? row.low_24h : null,
    sparkline: Array.isArray(sparkline) ? sparkline : [],
    marketSession: session,
    source: 'coingecko-rest',
    lastUpdated: row.last_updated ?? null,
  };
}
