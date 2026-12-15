import { env } from '../config/env.mjs';

const EQUITY_TICKER_MAP = {
  NVDAx: 'NVDA',
  TSLAx: 'TSLA',
};

const CACHE_TTL_MS = 600_000; // 10 minutes
const quoteCache = new Map();

export function getUnderlyingTicker(symbol) {
  return EQUITY_TICKER_MAP[symbol] || null;
}

export async function fetchFinnhubReferenceQuote(symbol) {
  const ticker = getUnderlyingTicker(symbol);
  if (!ticker || !env.finnhubApiKey) {
    return null;
  }

  const now = Date.now();
  const cached = quoteCache.get(ticker);
  if (cached && now - cached.at < CACHE_TTL_MS) {
    return cached.data;
  }

  try {
    const res = await fetch(
      `https://finnhub.io/api/v1/quote?symbol=${encodeURIComponent(ticker)}`,
      {
        headers: {
          Accept: 'application/json',
          'X-Finnhub-Token': env.finnhubApiKey,
        },
        signal: AbortSignal.timeout(6_000),
      }
    );

    if (!res.ok) {
      return cached?.data || null;
    }

    const body = await res.json();
    const current = typeof body?.c === 'number' && body.c > 0 ? body.c : null;
    const prevClose = typeof body?.pc === 'number' && body.pc > 0 ? body.pc : null;
    const referencePriceUsd = current ?? prevClose;
    if (!referencePriceUsd) {
      return null;
    }

    const unixSec = typeof body?.t === 'number' && body.t > 0 ? body.t : Math.floor(now / 1000);
    const data = {
      ticker,
      referencePriceUsd: Number(referencePriceUsd.toFixed(2)),
      previousCloseUsd: prevClose !== null ? Number(prevClose.toFixed(2)) : null,
      referenceTimestamp: new Date(unixSec * 1000).toISOString(),
      source: 'finnhub',
    };

    quoteCache.set(ticker, { at: now, data });
    return data;
  } catch {
    return cached?.data || null;
  }
}
