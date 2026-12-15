import { env } from '../config/env.mjs';
import { findTargetBySymbol, marketEvidence } from './assetDiscovery.mjs';
import { fetchFinnhubReferenceQuote } from './finnhubReference.mjs';

export async function buildAssetVerification(symbol, snapshot) {
  const cfg = findTargetBySymbol(symbol);
  const asset = snapshot?.assets?.[cfg?.symbol || symbol];
  const now = Date.now();

  if (!cfg) {
    return {
      symbol,
      verified: false,
      assetIdentity: { verified: false, coingeckoId: null, solanaMint: null },
      dataSource: { provider: 'CoinGecko API', mode: 'unavailable', verified: false },
      freshness: { status: 'OFFLINE', ageSeconds: null, lastUpdated: null },
      metrics: {
        volume24hUsd: null,
        marketCapUsd: null,
        poolLiquidityUsd: null,
        historicalCoveragePoints: 0,
      },
      priceSourceConsistency: 'Unavailable',
      methodologyNote: 'Asset is not registered in the verified AfterHours Solana RWA registry.',
    };
  }

  const available = Boolean(asset?.available && asset.coingeckoId === cfg.defaultId &&
    Number.isFinite(asset.priceUsd) && asset.priceUsd > 0);
  const evidence = marketEvidence(cfg.defaultId, cfg.symbol, available ? asset.priceUsd : null, available ? true : null);
  const updatedMs = asset?.lastUpdated ? Date.parse(asset.lastUpdated) : 0;
  const ageSeconds = updatedMs ? Math.max(0, Math.round((now - updatedMs) / 1000)) : null;

  let freshnessStatus = asset?.freshness ?? 'OFFLINE';
  if (available) {
    freshnessStatus = updatedMs && now - updatedMs < env.staleThresholdMs ? 'FRESH' : 'STALE';
  }

  const historyCount = Array.isArray(asset?.sparkline) ? asset.sparkline.length : 0;
  const refQuote = await fetchFinnhubReferenceQuote(cfg.symbol);
  const premiumDiscountPct =
    available && refQuote?.referencePriceUsd
      ? Number(
          (((asset.priceUsd - refQuote.referencePriceUsd) / refQuote.referencePriceUsd) * 100).toFixed(2)
        )
      : null;

  return {
    symbol: cfg.symbol,
    name: cfg.name,
    ...evidence,
    verified: available && evidence.isSolanaVerified,
    assetIdentity: {
      verified: evidence.isSolanaVerified,
      coingeckoId: cfg.defaultId,
      solanaMint: cfg.solanaMint,
    },
    dataSource: {
      provider: 'CoinGecko API',
      mode: asset?.source || 'unavailable',
      verified: available,
    },
    freshness: {
      status: freshnessStatus,
      ageSeconds,
      lastUpdated: asset?.lastUpdated || null,
    },
    metrics: {
      volume24hUsd: typeof asset?.volume24hUsd === 'number' ? asset.volume24hUsd : null,
      marketCapUsd: typeof asset?.marketCapUsd === 'number' ? asset.marketCapUsd : null,
      poolLiquidityUsd: null,
      historicalCoveragePoints: historyCount,
      referencePriceUsd: refQuote?.referencePriceUsd ?? null,
      premiumDiscountPct,
      referenceSource: refQuote ? 'Finnhub (US Equity)' : null,
      referenceTimestamp: refQuote?.referenceTimestamp ?? null,
    },
    priceSourceConsistency: available ? 'CoinGecko only' : 'Unavailable',
    methodologyNote: cfg.walletRepresentation ? cfg.swapDisabledReason :
      'Registry identity and market price are separate from live Solana liquidity and swap availability.',
  };
}
