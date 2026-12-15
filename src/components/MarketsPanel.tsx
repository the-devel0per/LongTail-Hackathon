import { useEffect, useMemo } from 'react';
import { AlertCircle, ArrowRight } from 'lucide-react';
import type { DiscoveredRwaAsset } from '../services/rwaApi';
import { useAfterHoursStore } from '../store/useAfterHoursStore';
import { mergeDiscovery, observationStatus, useObservationExpiry } from '../services/rwaApi';
import { SparklineChart } from './SparklineChart';

function TickerCard({
  asset,
  isSelected,
  premiumDiscountPct,
  onSelect,
}: {
  asset: DiscoveredRwaAsset;
  isSelected: boolean;
  premiumDiscountPct: number | null;
  onSelect: (asset: DiscoveredRwaAsset) => void;
}) {
  const status = observationStatus(asset.lastUpdated);
  const change = status === 'UPDATED' ? asset.change24hPct : null;
  const isPositive = (change ?? 0) >= 0;
  const sparkPoints = useMemo(
    () =>
      asset.sparkline.map((price, idx) => ({
        time: String(idx),
        price,
      })),
    [asset.sparkline]
  );

  return (
    <button
      type="button"
      onClick={() => onSelect(asset)}
      title={`${asset.name} (${asset.symbol})`}
      className={`glass-subcard mr-2.5 flex h-[58px] w-[244px] shrink-0 items-center justify-between gap-3 rounded-xl px-3 py-2 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8DC63F]/60 ${
        isSelected
          ? 'border-[#8DC63F]/55 bg-[#1B263B]/90 ring-1 ring-[#8DC63F]/30'
          : 'hover:border-[#8DC63F]/45 hover:bg-[#1B263B]/80'
      }`}
    >
      <div className="flex min-w-0 items-center gap-2.5">
        {asset.image ? (
          <img
            src={asset.image}
            alt={asset.symbol}
            className="h-8 w-8 shrink-0 rounded-full border border-white/15 bg-[#10182A] object-cover"
          />
        ) : (
          <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[#8DC63F]/35 bg-[#10182A] font-mono text-[10px] font-bold text-[#A8E063]">
            {asset.symbol.slice(0, 3)}
          </span>
        )}

        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <span className="truncate font-mono text-[13px] font-bold leading-tight text-[#F5F7FB]">
              {asset.symbol}{asset.priceScope === 'global-reference' ? ' · Ref' : ''}
            </span>
            {status === 'UPDATED' && premiumDiscountPct !== null && (
              <span
                className={`shrink-0 rounded px-1 py-0.5 font-mono text-[9.5px] font-semibold ${
                  premiumDiscountPct >= 0
                    ? 'bg-[#8DC63F]/15 text-[#A8E063]'
                    : 'bg-[#F16D75]/15 text-[#F16D75]'
                }`}
              >
                vs Ref: {premiumDiscountPct >= 0 ? '+' : ''}
                {premiumDiscountPct.toFixed(1)}%
              </span>
            )}
          </div>

          <div className="mt-1 flex items-baseline gap-1.5 whitespace-nowrap">
            <span className="font-mono text-xs font-semibold text-[#F5F7FB]">
              {asset.priceUsd !== null
                ? `$${asset.priceUsd.toLocaleString(undefined, {
                    minimumFractionDigits: asset.priceUsd < 10 ? 3 : 2,
                    maximumFractionDigits: asset.priceUsd < 10 ? 4 : 2,
                  })}`
                : '--'}
            </span>
            <span
              className={`font-mono text-[11px] font-semibold ${
                change === null
                  ? 'text-[#A5B2C7]'
                  : isPositive
                    ? 'text-[#A8E063]'
                    : 'text-[#F16D75]'
              }`}
            >
              {status !== 'UPDATED' ? status : change === null ? '--' : `${isPositive ? '+' : ''}${change.toFixed(1)}%`}
            </span>
          </div>
        </div>
      </div>

      <SparklineChart
        data={sparkPoints}
        positive={isPositive}
        id={`ticker-${asset.id}`}
        widthClass="w-[74px]"
      />
    </button>
  );
}

export function MarketsPanel() {
  const markets = useAfterHoursStore((s) => s.markets);
  const selectedMarketSymbol = useAfterHoursStore((s) => s.selectedMarketSymbol);
  const selectMarket = useAfterHoursStore((s) => s.selectMarket);

  const discoveredRwas = useAfterHoursStore((s) => s.discoveredRwas);
  const rwaComparisonBySymbol = useAfterHoursStore((s) => s.rwaComparisonBySymbol);
  const rwaDiscoveryStatus = useAfterHoursStore((s) => s.rwaDiscoveryStatus);
  const rwaDiscoveryError = useAfterHoursStore((s) => s.rwaDiscoveryError);
  const loadRwaDiscovery = useAfterHoursStore((s) => s.loadRwaDiscovery);

  const openRwaModal = useAfterHoursStore((s) => s.openRwaModal);
  const openRwaExplorer = useAfterHoursStore((s) => s.openRwaExplorer);

  useEffect(() => {
    void loadRwaDiscovery(false);
    const timer = window.setInterval(() => {
      void loadRwaDiscovery(false);
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [loadRwaDiscovery]);

  const mergedAssets = useMemo(() => {
    return discoveredRwas.map(item => mergeDiscovery(item, markets));
  }, [discoveredRwas, markets]);
  useObservationExpiry(mergedAssets.slice(0, 10).map(a => a.lastUpdated));

  const topTenAssets = useMemo(() => mergedAssets.slice(0, 10), [mergedAssets]);

  const handleCardClick = (asset: DiscoveredRwaAsset) => {
    if (asset.symbol === 'PAXG' || asset.symbol === 'NVDAx' || asset.symbol === 'TSLAx') {
      if (markets[asset.symbol].coingeckoId === asset.id) selectMarket(asset.symbol);
    }
    openRwaModal(asset, false);
  };

  return (
    <section
      aria-label="After-Hours RWA Markets"
      className="glass-panel min-w-0 overflow-hidden rounded-2xl p-4 lg:p-[18px]"
    >
      {/* Header Row */}
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h2 className="text-[17px] font-semibold leading-tight tracking-tight text-[#F5F7FB]">
            After-Hours RWA Markets
          </h2>
          <p className="mt-0.5 text-[11px] font-medium text-[#A5B2C7]">
            <a href="https://www.coingecko.com/en/api" rel="noopener noreferrer" target="_blank" className="hover:underline">Data provided by CoinGecko</a>
          </p>
        </div>

        <button
          type="button"
          onClick={openRwaExplorer}
          className="inline-flex shrink-0 items-center gap-1.5 self-start rounded-lg border border-[#8DC63F]/40 bg-[#8DC63F]/12 px-3 py-1.5 text-[11.5px] font-semibold text-[#A8E063] transition hover:border-[#8DC63F]/70 hover:bg-[#8DC63F]/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8DC63F]/60 sm:self-center"
        >
          <span>
            {mergedAssets.length > 0 ? `View All ${mergedAssets.length} Assets` : 'View All Assets'}
          </span>
          <ArrowRight className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Continuous Top 10 Ticker */}
      <div className="mt-3 w-full min-w-0 border-t border-white/[0.07] pt-2.5">
        <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-[#A5B2C7]">
          Top 10 by 24h Volume
        </div>

        {rwaDiscoveryStatus === 'loading' && topTenAssets.length === 0 ? (
          <div className="flex gap-2.5 overflow-hidden">
            {[0, 1, 2].map((i) => (
              <div key={i} className="h-[58px] w-[244px] shrink-0 animate-pulse rounded-xl bg-white/[0.05]" />
            ))}
          </div>
        ) : topTenAssets.length === 0 ? (
          <div className="glass-subcard flex items-center justify-between gap-2 rounded-xl p-3 text-xs text-[#F16D75]">
            <span className="inline-flex items-center gap-2">
              <AlertCircle className="h-4 w-4 shrink-0" />
              {rwaDiscoveryError || 'No CoinGecko RWA market data available right now.'}
            </span>
            <button
              type="button"
              onClick={() => void loadRwaDiscovery(true)}
              className="rounded-lg border border-white/10 px-2 py-1 text-[11px] font-semibold text-white hover:border-[#8DC63F]/50"
            >
              Retry
            </button>
          </div>
        ) : (
          <div className="rwa-ticker-viewport" aria-label="Continuous RWA market ticker">
            <div
              className="rwa-ticker-track"
              style={{ animationDuration: '28s' }}
            >
              {topTenAssets.map((asset) => (
                <TickerCard
                  key={`a-${asset.id}`}
                  asset={asset}
                  isSelected={selectedMarketSymbol === asset.symbol && markets[selectedMarketSymbol].coingeckoId === asset.id}
                  premiumDiscountPct={
                    (asset.symbol === 'NVDAx' || asset.symbol === 'TSLAx') && markets[asset.symbol].coingeckoId === asset.id &&
                    rwaComparisonBySymbol[asset.symbol]?.timestamp === asset.lastUpdated
                      ? (rwaComparisonBySymbol[asset.symbol]?.premiumDiscountPct ?? null)
                      : null
                  }
                  onSelect={handleCardClick}
                />
              ))}
              {topTenAssets.map((asset) => (
                <TickerCard
                  key={`b-${asset.id}`}
                  asset={asset}
                  isSelected={selectedMarketSymbol === asset.symbol && markets[selectedMarketSymbol].coingeckoId === asset.id}
                  premiumDiscountPct={
                    (asset.symbol === 'NVDAx' || asset.symbol === 'TSLAx') && markets[asset.symbol].coingeckoId === asset.id &&
                    rwaComparisonBySymbol[asset.symbol]?.timestamp === asset.lastUpdated
                      ? (rwaComparisonBySymbol[asset.symbol]?.premiumDiscountPct ?? null)
                      : null
                  }
                  onSelect={handleCardClick}
                />
              ))}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
