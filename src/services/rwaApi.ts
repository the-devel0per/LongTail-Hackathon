import { useEffect, useState } from 'react';
import type { MarketAsset, TokenSymbol } from '../types/market';
export type RwaCategory = 'Tokenized Equities' | 'Commodities' | 'Indices' | 'Other RWA';

export interface PoolEvidence {
  state: 'live' | 'stale' | 'unavailable' | 'pending' | 'unverified' | 'failed';
  expiresAt: number | null;
  checkedAt?: number;
  partial?: boolean;
  pool: {
    id: string;
    mint: string;
    poolAddress: string;
    family: string;
    dex: string | null;
    priceUsd: number | null;
    reserveUsd: number | null;
    volume24hUsd: number | null;
    retrievedAt: number;
  } | null;
}

export function usePoolEvidence(...sources: Array<PoolEvidence | undefined>) {
  const evidence = sources.filter((p): p is PoolEvidence => !!p)
    .sort((a,b) => (b.checkedAt ?? 0) - (a.checkedAt ?? 0))[0];
  const expiry = evidence?.expiresAt;
  useObservationExpiry([expiry ? new Date(expiry).toISOString() : null], 0);
  const state = evidence?.state === 'live' && (!expiry || Date.now() >= expiry) ? 'stale'
    : evidence?.state ?? 'unverified';
  return { state, partial: evidence?.partial, pool: state === 'live' ? evidence?.pool : null };
}

export interface DiscoveredRwaAsset {
  poolEvidence?: PoolEvidence;
  id: string;
  symbol: string;
  name: string;
  image: string | null;
  category: RwaCategory;
  priceUsd: number | null;
  change24hPct: number | null;
  marketCapUsd: number | null;
  volume24hUsd: number | null;
  high24hUsd: number | null;
  low24hUsd: number | null;
  sparkline: number[];
  solanaMint: string | null;
  isSolanaVerified: boolean;
  identity: 'registry-match' | 'conflicting' | 'unverified';
  priceScope: 'global-reference' | 'coingecko-market';
  onchainMarket: 'unverified' | 'observed';
  quoteSupported: boolean;
  routeAvailable: boolean | null;
  executionEligible: boolean | null;
  marketSession?: {
    tokenVenueStatus: string;
    underlyingMarketStatus: string;
    label: string;
  };
  source: string;
  lastUpdated: string | null;
}

export interface RwaDiscoveryResponse {
  ok: boolean;
  plan?: 'demo' | 'pro';
  source?: string;
  rankedBy?: string;
  count?: number;
  assets?: DiscoveredRwaAsset[];
  updatedAt?: string;
  partial?: boolean;
  stale?: boolean;
  warning?: string;
  errorCode?: 'AUTH_ERROR' | 'PLAN_RESTRICTION' | 'RATE_LIMITED' | 'PROVIDER_ERROR';
  error?: string;
}

export interface RwaChartPoint {
  ts: number;
  price: number;
  volume: number | null;
}

export interface RwaAssetDetailResponse {
  poolEvidence?: PoolEvidence;
  ok: boolean;
  id: string;
  symbol: string;
  name: string;
  image: string | null;
  contractAddress?: string | null;
  contractNetwork?: string | null;
  days: string;
  priceUsd: number | null;
  change24hPct: number | null;
  marketCapUsd: number | null;
  volume24hUsd: number | null;
  high24hUsd: number | null;
  low24hUsd: number | null;
  liquidityUsd: number | null;
  priceNote: string;
  source: string;
  lastUpdated: string | null;
  points: RwaChartPoint[];
  error?: string;
}

export async function fetchDiscoveredRwas(force = false): Promise<RwaDiscoveryResponse> {
  const res = await fetch(`/api/v1/rwa/discover${force ? '?force=1' : ''}`);
  const body = (await res.json().catch(() => ({}))) as RwaDiscoveryResponse & { message?: string };
  if (!res.ok || body.ok === false) {
    const errorCode: RwaDiscoveryResponse['errorCode'] =
      body.errorCode ||
      (res.status === 401
        ? 'AUTH_ERROR'
        : res.status === 403
          ? 'PLAN_RESTRICTION'
          : res.status === 429
            ? 'RATE_LIMITED'
            : 'PROVIDER_ERROR');
    return {
      ok: false,
      errorCode,
      error:
        body.error ||
        body.message ||
        (res.status === 404
          ? 'Backend RWA discovery route not found (restart backend server).'
          : `Provider returned HTTP ${res.status}`),
    };
  }
  return body;
}

export type RwaChartRange = '1H' | '1' | '7' | '30' | '90' | '365';

export async function fetchRwaAssetChart(
  id: string,
  days: RwaChartRange,
  signal?: AbortSignal
): Promise<RwaAssetDetailResponse> {
  const res = await fetch(
    `/api/v1/rwa/${encodeURIComponent(id)}/chart?days=${encodeURIComponent(days)}`,
    { signal }
  );
  return (await res.json()) as RwaAssetDetailResponse;
}

export function observationStatus(timestamp: string | null, now = Date.now()) {
  const ms = Date.parse(timestamp ?? '');
  if (!Number.isFinite(ms) || ms > now) return 'UNVERIFIED';
  return now - ms >= 90_000 ? 'STALE' : 'UPDATED';
}

export function mergeDiscovery(item: DiscoveredRwaAsset, markets: Record<TokenSymbol, MarketAsset>) {
  const current = Object.values(markets).find(m=>m.coingeckoId===item.id);
  if (!current?.available || !current.priceUsd || !Number.isFinite(Date.parse(current.lastUpdated??"")) || Date.parse(current.lastUpdated??"")>Date.now() || current.coingeckoId !== item.id || !current.lastUpdated ||
      Date.parse(current.lastUpdated) < Date.parse(item.lastUpdated ?? '')) return item;
  return {
    ...item, priceUsd: current.priceUsd, change24hPct: current.change24h,
    volume24hUsd: current.verification.volume24hUsd, marketCapUsd: current.marketCapUsd ?? null,
    lastUpdated: current.lastUpdated,
  };
}

// Re-render only when a displayed observation actually expires.
export function useObservationExpiry(times: Array<string | null | undefined>, ttl = 90_000) {
  const [, setClock] = useState(0);
  const now = Date.now();
  const next = Math.min(...times.map(value => Date.parse(value ?? '') + ttl).filter(t => t > now));
  useEffect(() => {
    if (!Number.isFinite(next)) return;
    const timer = window.setTimeout(() => setClock(Date.now()), Math.max(1, next - Date.now()));
    return () => window.clearTimeout(timer);
  }, [next]);
}
