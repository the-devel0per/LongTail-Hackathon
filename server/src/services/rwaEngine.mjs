import { env } from '../config/env.mjs';
import { TARGET_ASSETS, marketEvidence } from './assetDiscovery.mjs';
import { fetchFinnhubReferenceQuote } from './finnhubReference.mjs';
import { getAssetMarketSession } from './marketHours.mjs';

export async function analyzeRwaMarkets(snapshot) {
  const assets = snapshot?.assets || {};
  const now = Date.now();
  const rwaSymbols = ['PAXG', 'NVDAx', 'TSLAx'];

  const refEntries = await Promise.all(
    rwaSymbols.map(async (sym) => [sym, await fetchFinnhubReferenceQuote(sym)])
  );
  const refsBySymbol = new Map(refEntries);

  const items = [];

  for (const sym of rwaSymbols) {
    const cfg = TARGET_ASSETS.find((a) => a.symbol === sym);
    const candidate = assets[sym];
    const live = candidate?.coingeckoId === cfg.defaultId && candidate.symbol === cfg.symbol ? candidate : null;
    const evidence = {
      ...marketEvidence(cfg.defaultId, sym, live?.available ? live.priceUsd : null, live?.lastUpdated ? true : null),
      coingeckoId: cfg.defaultId,
      network: cfg.solanaMint ? 'mainnet-beta' : null,
      issuer: cfg.issuer ?? null,
    };
    if (candidate && (candidate.coingeckoId !== cfg.defaultId || candidate.symbol !== cfg.symbol)) {
      evidence.identity = 'conflicting';
      evidence.isSolanaVerified = false;
      evidence.quoteSupported = false;
      evidence.executionEligible = false;
      evidence.solanaMint = null;
    }
    const session = getAssetMarketSession(cfg?.assetClass || 'tokenized_equity');
    const refQuote = refsBySymbol.get(sym) || null;

    if (!live || !live.available || typeof live.priceUsd !== 'number') {
      items.push({
        symbol: sym,
        name: cfg?.name || sym,
        assetClass: cfg?.assetClass || 'tokenized_equity',
        ...evidence,
        available: false,
        marketPriceUsd: null,
        onchainPriceUsd: null,
        referencePriceUsd: refQuote?.referencePriceUsd ?? null,
        previousCloseUsd: refQuote?.previousCloseUsd ?? null,
        referenceSource: refQuote ? 'Finnhub (US Equity)' : null,
        referenceTimestamp: refQuote?.referenceTimestamp ?? null,
        premiumDiscountPct: null,
        comparisonStatus: 'unavailable',
        comparisonReason: 'Tokenized asset price unavailable from active CoinGecko feed',
        volume24hUsd: null,
        marketCapUsd: null,
        marketSession: session,
        freshness: live?.freshness?.toLowerCase() ?? 'offline',
        dataSource: live?.source || 'none',
        timestamp: live?.lastUpdated || null,
      });
      continue;
    }

    const updatedMs = live.lastUpdated ? Date.parse(live.lastUpdated) : 0;
    const ageSec = updatedMs ? Math.max(0, Math.round((now - updatedMs) / 1000)) : null;
    const freshness = updatedMs && now - updatedMs < env.staleThresholdMs ? 'fresh' : 'stale';

    const hasRef = refQuote && typeof refQuote.referencePriceUsd === 'number' && refQuote.referencePriceUsd > 0;
    const premiumDiscountPct = hasRef
      ? Number((((live.priceUsd - refQuote.referencePriceUsd) / refQuote.referencePriceUsd) * 100).toFixed(2))
      : null;

    items.push({
      symbol: sym,
      name: live.name,
      assetClass: live.assetClass,
      ...evidence,
      available: true,
      marketPriceUsd: live.priceUsd,
      onchainPriceUsd: null,
      change24hPct: live.change24h,
      referencePriceUsd: hasRef ? refQuote.referencePriceUsd : null,
      previousCloseUsd: hasRef ? refQuote.previousCloseUsd : null,
      referenceSource: hasRef ? 'Finnhub (US Equity)' : null,
      referenceTimestamp: hasRef ? refQuote.referenceTimestamp : null,
      premiumDiscountPct,
      comparisonStatus: hasRef ? 'verified_spread' : 'insufficient_reference_feed',
      comparisonReason: cfg.walletRepresentation
        ? cfg.swapDisabledReason
        : hasRef ? 'CoinGecko market price compared with the latest Finnhub reference.'
          : 'Only a CoinGecko market price is available.',
      volume24hUsd: live.volume24hUsd,
      marketCapUsd: live.marketCapUsd,
      marketSession: live.marketSession || session,
      freshness,
      ageSeconds: ageSec,
      dataSource: live.source,
      timestamp: live.lastUpdated,
    });
  }

  return {
    generatedAt: new Date().toISOString(),
    feedStatus: snapshot?.status || 'OFFLINE',
    usEquitySession: getAssetMarketSession('tokenized_equity'),
    assets: items,
  };
}
