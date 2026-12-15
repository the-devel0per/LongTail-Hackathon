import { env } from '../config/env.mjs';
import { TARGET_ASSETS } from './assetDiscovery.mjs';
import { formatChartPoints, normalizeRestMarketRow } from './marketNormalizer.mjs';

export class CoinGeckoHttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function buildHeaders() {
  const headers = { Accept: 'application/json' };
  if (env.coingeckoApiKey) {
    headers[env.isPro ? 'x-cg-pro-api-key' : 'x-cg-demo-api-key'] = env.coingeckoApiKey;
  }
  return headers;
}

const counters = { startedAt: new Date().toISOString(), attempts: 0, completed: 0, failed: 0, limited: 0 };
export function restUsage() { return { ...counters }; }

export async function readCreditBalance() {
  if (env.coingeckoBaseUrl !== 'https://pro-api.coingecko.com/api/v3') return null;
  const data = await cgRestFetch('/key');
  const remaining = data?.current_remaining_monthly_calls;
  const total = data?.monthly_call_credit;
  if (!Number.isFinite(remaining) || !Number.isFinite(total) || total <= 0) return null;
  return { remaining, total, checkedAt: new Date().toISOString() };
}

export async function cgRestFetch(endpointPath) {
  counters.attempts++;
  try {
    const body = await requestJson(endpointPath);
    counters.completed++;
    return body;
  } catch (error) {
    counters.failed++;
    if (error?.status === 429) counters.limited++;
    throw error;
  }
}

async function requestJson(endpointPath) {
  if (!env.coingeckoApiKey) {
    throw new CoinGeckoHttpError(500, 'COINGECKO_API_KEY is not configured on the server.');
  }

  let response;
  try {
    response = await fetch(`${env.coingeckoBaseUrl}${endpointPath}`, {
      headers: buildHeaders(),
      signal: AbortSignal.timeout(10_000),
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Network error';
    throw new CoinGeckoHttpError(502, `Unable to reach CoinGecko REST API: ${msg}`);
  }

  if (response.status === 401 || response.status === 403) {
    throw new CoinGeckoHttpError(response.status, 'Invalid CoinGecko API key or plan restriction.');
  }
  if (response.status === 429) {
    throw new CoinGeckoHttpError(429, 'CoinGecko API rate limit exceeded.');
  }
  if (!response.ok) {
    throw new CoinGeckoHttpError(response.status, `CoinGecko REST API returned HTTP ${response.status}.`);
  }

  try {
    return await response.json();
  } catch {
    throw new CoinGeckoHttpError(502, 'Invalid JSON response from CoinGecko REST API.');
  }
}

export async function pingCoinGecko() {
  const data = await cgRestFetch('/ping');
  return {
    ok: true,
    plan: env.isPro ? 'pro' : 'demo',
    geckoSays: data?.gecko_says || null,
    checkedAt: new Date().toISOString(),
  };
}

export async function fetchAllMarketsRest({ targets = TARGET_ASSETS, chartsEnabled = true } = {}) {
  const defaultIds = targets.map((a) => a.defaultId);
  const rows = await cgRestFetch(
    `/coins/markets?vs_currency=usd&ids=${encodeURIComponent(defaultIds.join(','))}&price_change_percentage=24h&sparkline=false`
  );

  if (!Array.isArray(rows)) {
    throw new CoinGeckoHttpError(502, 'Unexpected /coins/markets payload from CoinGecko.');
  }

  const byId = new Map();
  for (const row of rows) {
    if (row && typeof row.id === 'string') {
      byId.set(row.id, row);
    }
  }

  // Never substitute a same-ticker asset for a missing registered ID.
  const resolvedIds = new Map(targets.filter(cfg => {
    const row = byId.get(cfg.defaultId);
    return row && String(row.symbol).toLowerCase() === cfg.symbol.toLowerCase();
  }).map(cfg => [cfg.symbol, cfg.defaultId]));

  const charts = await Promise.all(
    targets.map(async (cfg) => {
      const id = resolvedIds.get(cfg.symbol);
      if (!chartsEnabled || !id || !byId.has(id)) return [cfg.symbol, []];
      try {
        const chart = await cgRestFetch(`/coins/${encodeURIComponent(id)}/market_chart?vs_currency=usd&days=1`);
        return [cfg.symbol, formatChartPoints(chart?.prices)];
      } catch {
        return [cfg.symbol, []];
      }
    })
  );
  const chartsBySymbol = new Map(charts);

  const assets = {};
  for (const cfg of targets) {
    const id = resolvedIds.get(cfg.symbol);
    const row = id ? byId.get(id) : null;
    assets[cfg.symbol] = normalizeRestMarketRow(cfg, row, chartsBySymbol.get(cfg.symbol) || []);
  }

  return {
    assets,
    updatedAt: new Date().toISOString(),
  };
}
