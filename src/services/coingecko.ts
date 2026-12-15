import type {
  AssetFreshness,
  FeedStatus,
  MarketAsset,
  MarketSession,
  SparklinePoint,
  TokenSymbol,
} from '../types/market';

export interface BackendAssetPayload {
  symbol: TokenSymbol;
  name?: string;
  coingeckoId?: string;
  available: boolean;
  freshness?: AssetFreshness;
  reason?: string;
  priceUsd: number | null;
  change24h: number | null;
  volume24hUsd: number | null;
  marketCapUsd: number | null;
  high24hUsd: number | null;
  low24hUsd: number | null;
  sparkline?: SparklinePoint[];
  marketSession?: MarketSession;
  source?: string;
  lastUpdated?: string | null;
}

export interface BackendSnapshotPayload {
  ok: boolean;
  status: FeedStatus;
  wsConnected: boolean;
  plan?: string;
  endpoint?: string;
  updatedAt: string | null;
  error?: string | null;
  coverage?: Partial<Record<TokenSymbol, AssetFreshness>>;
  assets: Partial<Record<TokenSymbol, BackendAssetPayload>>;
}

export interface BackendTickPayload {
  status: FeedStatus;
  wsConnected: boolean;
  updatedAt: string | null;
  asset: BackendAssetPayload;
}

export interface PingResult {
  ok: boolean;
  plan?: string;
  geckoSays?: string | null;
  checkedAt?: string;
  error?: string;
}

export function mapBackendAssetToPatch(
  entry: BackendAssetPayload,
  existing: MarketAsset
): Partial<MarketAsset> {
  const next = Date.parse(entry.lastUpdated ?? '');
  if (next < Date.parse(existing.lastUpdated ?? '')) return {};
  if (!entry.coingeckoId || entry.coingeckoId !== existing.coingeckoId || entry.symbol !== existing.symbol) {
    return {
      available: false, freshness: 'UNVERIFIED', source: 'unverified',
      unavailableReason: !entry.coingeckoId ? 'Missing CoinGecko ID' : 'Market identity mismatch',
      priceUsd: null, change24h: null, marketCapUsd: null, high24hUsd: null, low24hUsd: null,
      sparkline: [], priceDirection: null,
      verification: { trustScore: null, poolLiquidityUsd: null, volume24hUsd: null, source: 'unverified' },
    };
  }
  const valid = Number.isFinite(next) && next <= Date.now() &&
    typeof entry.priceUsd === 'number' && Number.isFinite(entry.priceUsd) && entry.priceUsd > 0;
  const freshness = valid && Date.now() - next >= 90_000 ? 'STALE' :
    !valid && entry.available ? 'UNVERIFIED' : entry.freshness ?? 'UNAVAILABLE';
  const available = valid && entry.available && (freshness === 'LIVE' || freshness === 'UPDATED');
  const status = !available && (freshness === 'LIVE' || freshness === 'UPDATED') ? 'UNAVAILABLE'
    : freshness === 'LIVE' && entry.source !== 'coingecko-ws' ? 'UPDATED' : freshness;
  const source = available ? 'live' : freshness === 'STALE' ? 'stale' :
    freshness === 'UNVERIFIED' ? 'unverified' : 'unavailable';
  return {
    available, freshness: status, source,
    unavailableReason: available ? undefined : entry.reason ?? freshness,
    priceUsd: available ? entry.priceUsd : null,
    change24h: available ? entry.change24h ?? null : null,
    marketCapUsd: available ? entry.marketCapUsd ?? null : null,
    high24hUsd: available ? entry.high24hUsd ?? null : null,
    low24hUsd: available ? entry.low24hUsd ?? null : null,
    marketSession: entry.marketSession,
    priceDirection: available && existing.priceUsd && entry.priceUsd && existing.priceUsd !== entry.priceUsd
      ? entry.priceUsd > existing.priceUsd ? 'up' : 'down' : null,
    sparkline: available ? entry.sparkline ?? [] : [],
    verification: {
      trustScore: null, poolLiquidityUsd: null,
      volume24hUsd: available ? entry.volume24hUsd ?? null : null, source,
    },
    lastUpdated: valid ? entry.lastUpdated : null,
  };
}

export async function pingCoinGeckoProxy(): Promise<PingResult> {
  try {
    const response = await fetch('/api/coingecko/ping', {
      headers: { Accept: 'application/json' },
    });
    const payload = (await response.json()) as PingResult;
    if (!response.ok || !payload.ok) {
      return {
        ok: false,
        error: payload.error || `Ping failed (HTTP ${response.status})`,
      };
    }
    return payload;
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Unable to reach CoinGecko proxy',
    };
  }
}

export async function fetchCoinGeckoMarkets(force = false): Promise<BackendSnapshotPayload> {
  const url = force ? '/api/coingecko/markets?force=1' : '/api/coingecko/markets';
  const response = await fetch(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(25_000) });
  const payload = (await response.json()) as BackendSnapshotPayload;
  if (!response.ok) {
    throw new Error(payload.error || `HTTP ${response.status}`);
  }
  return payload;
}

export function subscribeMarketStream(handlers: {
  onSnapshot: (snap: BackendSnapshotPayload) => void;
  onTick: (tick: BackendTickPayload) => void;
  onStatus: (snap: BackendSnapshotPayload) => void;
  onDisconnect: () => void;
}): () => void {
  const source = new EventSource('/api/markets/stream');

  source.addEventListener('snapshot', (ev) => {
    try {
      handlers.onSnapshot(JSON.parse((ev as MessageEvent).data) as BackendSnapshotPayload);
    } catch {
      // ignore malformed SSE payload
    }
  });

  source.addEventListener('tick', (ev) => {
    try {
      handlers.onTick(JSON.parse((ev as MessageEvent).data) as BackendTickPayload);
    } catch {
      // ignore malformed SSE payload
    }
  });

  source.addEventListener('status', (ev) => {
    try {
      handlers.onStatus(JSON.parse((ev as MessageEvent).data) as BackendSnapshotPayload);
    } catch {
      // ignore malformed SSE payload
    }
  });

  source.onerror = () => {
    handlers.onDisconnect();
  };

  return () => {
    source.close();
  };
}
