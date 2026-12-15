import { env } from '../config/env.mjs';
import { TARGET_ASSETS, marketEvidence } from './assetDiscovery.mjs';
import { cgRestFetch, CoinGeckoHttpError } from './coingeckoRest.mjs';
import { getAssetMarketSession } from './marketHours.mjs';

const DISCOVERY_CACHE_TTL_MS = 60_000;
const CHART_CACHE_TTL_MS = 60_000;

let cachedDiscovery = null;
let cachedDiscoveryAt = 0;
const chartCache = new Map();

function classifyRwaCategory(row, knownCfg) {
  if (knownCfg?.assetClass === 'tokenized_equity') return 'Tokenized Equities';
  if (knownCfg?.assetClass === 'crypto_rwa') return 'Commodities';

  const text = `${row?.name || ''} ${row?.symbol || ''} ${row?.id || ''}`.toLowerCase();
  if (
    text.includes('xstock') ||
    text.includes('bstock') ||
    text.includes('stock') ||
    text.includes('equity') ||
    text.includes('nvda') ||
    text.includes('tsla') ||
    text.includes('aapl') ||
    text.includes('msft') ||
    text.includes('spy')
  ) {
    return 'Tokenized Equities';
  }
  if (
    text.includes('gold') ||
    text.includes('paxg') ||
    text.includes('xaut') ||
    text.includes('silver') ||
    text.includes('commodity')
  ) {
    return 'Commodities';
  }
  if (text.includes('index') || text.includes('indices') || text.includes('etf') || text.includes('sp500')) {
    return 'Indices';
  }
  return 'Other RWA';
}

export function normalizeRwaRow(row, sourceCategory) {
  const evidence = marketEvidence(row.id, row.symbol, row.current_price);
  const knownCfg = TARGET_ASSETS.find(a => a.defaultId === row.id &&
    a.symbol.toLowerCase() === String(row.symbol).toLowerCase());
  const category = sourceCategory || classifyRwaCategory(row, knownCfg);
  const rawSparkline = Array.isArray(row?.sparkline_in_7d?.price) ? row.sparkline_in_7d.price : [];
  // Downsample 168 hourly points to ~28 points for crisp ticker sparkline without fabricating any data
  const step = Math.max(1, Math.floor(rawSparkline.length / 28));
  const sparkline = rawSparkline
    .filter((_, idx) => idx % step === 0 || idx === rawSparkline.length - 1)
    .map((p) => Number(p))
    .filter((p) => Number.isFinite(p) && p > 0);

  const isEquity = category === 'Tokenized Equities';
  const session = getAssetMarketSession(isEquity ? 'tokenized_equity' : 'crypto_rwa');

  return {
    id: row.id,
    symbol: knownCfg?.symbol || String(row.symbol || '').toUpperCase(),
    name: row.name || knownCfg?.name || row.id,
    image: row.image || null,
    category,
    priceUsd: typeof row.current_price === 'number' ? row.current_price : null,
    change24hPct:
      typeof row.price_change_percentage_24h === 'number'
        ? Number(row.price_change_percentage_24h.toFixed(2))
        : null,
    marketCapUsd: typeof row.market_cap === 'number' ? row.market_cap : null,
    volume24hUsd: typeof row.total_volume === 'number' ? row.total_volume : null,
    high24hUsd: typeof row.high_24h === 'number' ? row.high_24h : null,
    low24hUsd: typeof row.low_24h === 'number' ? row.low_24h : null,
    sparkline,
    ...evidence,
    marketSession: session,
    source: 'coingecko',
    lastUpdated: row.last_updated ?? null,
  };
}

export async function discoverRwaAssets(force = false) {
  const now = Date.now();
  if (!force && cachedDiscovery && now - cachedDiscoveryAt < DISCOVERY_CACHE_TTL_MS) {
    return cachedDiscovery;
  }

  const verifiedRwaIds = TARGET_ASSETS.filter(
    (a) => a.assetClass === 'tokenized_equity' || a.assetClass === 'crypto_rwa'
  ).map((a) => a.defaultId);

  const errors = [];
  const safeFetch = async (endpoint) => {
    try {
      const rows=await cgRestFetch(endpoint);
      if(!Array.isArray(rows)||!rows.length) throw Error('Empty discovery source');
      if(rows.some(r=>!r?.id||!(r.current_price>0))) errors.push(Error('Missing market observations'));
      return rows;
    } catch (err) {
      errors.push(err);
      return null;
    }
  };

  const [stockRows, commodityRows, etfRows, treasuryRows, productRows, verifiedRows] =
    await Promise.all([
      safeFetch(
        '/coins/markets?vs_currency=usd&category=tokenized-stock&order=volume_desc&per_page=50&page=1&sparkline=true&price_change_percentage=24h'
      ),
      safeFetch(
        '/coins/markets?vs_currency=usd&category=tokenized-commodities&order=volume_desc&per_page=50&page=1&sparkline=true&price_change_percentage=24h'
      ),
      safeFetch(
        '/coins/markets?vs_currency=usd&category=tokenized-exchange-traded-funds-etfs&order=volume_desc&per_page=50&page=1&sparkline=true&price_change_percentage=24h'
      ),
      safeFetch(
        '/coins/markets?vs_currency=usd&category=tokenized-treasuries&order=volume_desc&per_page=25&page=1&sparkline=true&price_change_percentage=24h'
      ),
      safeFetch(
        '/coins/markets?vs_currency=usd&category=tokenized-products&order=volume_desc&per_page=50&page=1&sparkline=true&price_change_percentage=24h'
      ),
      safeFetch(
        `/coins/markets?vs_currency=usd&ids=${encodeURIComponent(
          verifiedRwaIds.join(',')
        )}&sparkline=true&price_change_percentage=24h`
      ),
    ]);

  const byId = new Map();

  for (const row of Array.isArray(verifiedRows) ? verifiedRows : []) {
    if (row?.id && typeof row.current_price === 'number') {
      byId.set(row.id, normalizeRwaRow(row));
    }
  }

  for (const row of Array.isArray(commodityRows) ? commodityRows : []) {
    if (row?.id && typeof row.current_price === 'number' && !byId.has(row.id)) {
      byId.set(row.id, normalizeRwaRow(row, 'Commodities'));
    }
  }

  for (const row of Array.isArray(etfRows) ? etfRows : []) {
    if (row?.id && typeof row.current_price === 'number' && !byId.has(row.id)) {
      byId.set(row.id, normalizeRwaRow(row, 'Indices'));
    }
  }

  for (const row of Array.isArray(stockRows) ? stockRows : []) {
    if (row?.id && typeof row.current_price === 'number' && !byId.has(row.id)) {
      byId.set(row.id, normalizeRwaRow(row, 'Tokenized Equities'));
    }
  }

  for (const row of Array.isArray(treasuryRows) ? treasuryRows : []) {
    if (row?.id && typeof row.current_price === 'number' && !byId.has(row.id)) {
      byId.set(row.id, normalizeRwaRow(row, 'Other RWA'));
    }
  }

  for (const row of Array.isArray(productRows) ? productRows : []) {
    if (row?.id && typeof row.current_price === 'number' && !byId.has(row.id)) {
      byId.set(row.id, normalizeRwaRow(row));
    }
  }

  const totalDiscovered = byId.size;
  const eligible = [...byId.values()].filter((a) => a.priceUsd !== null && a.priceUsd > 0);
  const assets = eligible
    .sort((a, b) => (b.volume24hUsd ?? 0) - (a.volume24hUsd ?? 0))
    .slice(0, 50);

  if (assets.length === 0 && errors.length > 0) {
    if (cachedDiscovery && cachedDiscovery.assets?.length > 0) {
      return {
        ...cachedDiscovery,
        stale: true,
        warning: errors[0]?.message || 'Using cached RWA snapshot due to provider error.',
      };
    }
    const primaryErr = errors.find((e) => e instanceof CoinGeckoHttpError) || errors[0];
    const status = primaryErr?.status || 502;
    const errorCode =
      status === 401
        ? 'AUTH_ERROR'
        : status === 403
          ? 'PLAN_RESTRICTION'
          : status === 429
            ? 'RATE_LIMITED'
            : 'PROVIDER_ERROR';
    const err = new CoinGeckoHttpError(status, primaryErr?.message || 'CoinGecko RWA discovery failed.');
    err.errorCode = errorCode;
    throw err;
  }

  const payload = {
    ok: true,
    plan: env.isPro ? 'pro' : 'demo',
    source: 'coingecko',
    partial: errors.length > 0 || assets.length < 50,
    rankedBy: 'volume_24h_usd',
    totalDiscovered,
    eligibleCount: eligible.length,
    withValidPricesCount: assets.filter((a) => (a.priceUsd ?? 0) > 0).length,
    withSparklineCount: assets.filter((a) => a.sparkline.length >= 2).length,
    withVolumeCount: assets.filter((a) => (a.volume24hUsd ?? 0) > 0).length,
    count: assets.length,
    assets,
    updatedAt: new Date().toISOString(),
  };

  if (assets.length > 0) {
    cachedDiscovery = payload;
    cachedDiscoveryAt = now;
  }

  return payload;
}

export async function fetchRwaAssetDetailAndChart(coingeckoId, daysParam = '7') {
  const id = String(coingeckoId || '').trim();
  const rawParam = String(daysParam || '7').toUpperCase();
  const isOneHour = rawParam === '1H';
  const validDays = isOneHour
    ? '1'
    : ['1', '7', '30', '90', '365'].includes(rawParam)
      ? rawParam
      : '7';
  const cacheKey = `${id}:${rawParam}`;
  const now = Date.now();

  const cached = chartCache.get(cacheKey);
  if (cached && now - cached.at < CHART_CACHE_TTL_MS) {
    return cached.data;
  }

  const [marketChart, coinInfo] = await Promise.all([
    cgRestFetch(
      `/coins/${encodeURIComponent(id)}/market_chart?vs_currency=usd&days=${encodeURIComponent(validDays)}`
    ),
    cgRestFetch(
      `/coins/${encodeURIComponent(id)}?localization=false&tickers=false&market_data=true&community_data=false&developer_data=false&sparkline=false`
    ).catch(() => null),
  ]);

  const prices = Array.isArray(marketChart?.prices) ? marketChart.prices : [];
  const volumes = Array.isArray(marketChart?.total_volumes) ? marketChart.total_volumes : [];

  const volumeAt = new Map(volumes.filter(pair => Array.isArray(pair) &&
    Number.isFinite(pair[0]) && Number.isFinite(pair[1]) && pair[1] >= 0));
  let points = prices.filter(pair => Array.isArray(pair) && Number.isFinite(pair[0]) &&
    pair[0] > 0 && pair[0] <= now && Number.isFinite(pair[1]) && pair[1] > 0)
    .map(([ts, price]) => ({ ts, price, volume: volumeAt.get(ts) ?? null }))
    .sort((a, b) => a.ts - b.ts);

  if(isOneHour) points=points.filter(p=>p.ts>=now-3600000);

  // Ticker volume is not executable pool depth.
  if(coinInfo?.id && coinInfo.id!==id) throw Error('Market product mismatch');
  const md = coinInfo?.market_data;
  const knownCfg = TARGET_ASSETS.find((a) => a.defaultId === id);
  const platforms = coinInfo?.platforms && typeof coinInfo.platforms === 'object' ? coinInfo.platforms : {};
  const solanaPlatformCa = typeof platforms.solana === 'string' && platforms.solana.trim() ? platforms.solana.trim() : null;
  const fallbackPlatformEntry = Object.entries(platforms).find(([, v]) => typeof v === 'string' && v.trim().length > 0);
  const contractAddress =
    knownCfg?.solanaMint ||
    solanaPlatformCa ||
    (typeof coinInfo?.contract_address === 'string' && coinInfo.contract_address.trim() ? coinInfo.contract_address.trim() : null) ||
    (fallbackPlatformEntry ? fallbackPlatformEntry[1].trim() : null);
  const contractNetwork = knownCfg?.solanaMint || solanaPlatformCa
    ? 'solana'
    : fallbackPlatformEntry?.[0] || null;

  const result = {
    ok: true,
    id,
    symbol: knownCfg?.symbol || String(coinInfo?.symbol || id).toUpperCase(),
    name: coinInfo?.name || knownCfg?.name || id,
    image: coinInfo?.image?.small || coinInfo?.image?.thumb || null,
    contractAddress,
    contractNetwork,
    days: isOneHour?'1H':validDays,
    priceUsd: md?.current_price?.usd ?? (points.length ? points[points.length - 1].price : null),
    change24hPct:
      typeof md?.price_change_percentage_24h === 'number'
        ? Number(md.price_change_percentage_24h.toFixed(2))
        : null,
    marketCapUsd: md?.market_cap?.usd ?? null,
    volume24hUsd: md?.total_volume?.usd ?? null,
    high24hUsd: md?.high_24h?.usd ?? null,
    low24hUsd: md?.low_24h?.usd ?? null,
    liquidityUsd: null,
    priceNote: knownCfg?.walletRepresentation
      ? 'Global PAX Gold reference only. The Solana mint differs from the Wormhole holding. No swap is supported.'
      : 'CoinGecko market price. Solana pool depth and route availability require separate checks.',
    source: 'coingecko',
    lastUpdated: md?.current_price?.usd != null ? coinInfo?.last_updated ?? null :
      Number.isFinite(points.at(-1)?.ts) ? new Date(points.at(-1).ts).toISOString() : null,
    points,
  };

  chartCache.set(cacheKey, { at: now, data: result });
  return result;
}
