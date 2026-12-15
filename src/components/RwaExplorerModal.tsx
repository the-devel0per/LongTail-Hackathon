import { coverage, freshness } from '../services/marketPresentation';
import { mergeDiscovery, useObservationExpiry } from '../services/rwaApi';
import { useEffect, useMemo, useRef } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { AlertCircle, ArrowDown, ArrowUp, ArrowUpDown, RefreshCw, Search, ShieldAlert, X } from 'lucide-react';
import type { RwaCategory } from '../services/rwaApi';
import { useAfterHoursStore } from '../store/useAfterHoursStore';
import { SparklineChart } from './SparklineChart';

const ALL_CATEGORIES: ('All RWA' | RwaCategory)[] = [
  'All RWA',
  'Tokenized Equities',
  'Commodities',
  'Indices',
  'Other RWA',
];

function formatCompactUsd(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val) || val <= 0) return '—';
  if (val >= 1_000_000_000) return `$${(val / 1_000_000_000).toFixed(2)}B`;
  if (val >= 1_000_000) return `$${(val / 1_000_000).toFixed(1)}M`;
  if (val >= 1_000) return `$${(val / 1_000).toFixed(0)}K`;
  return `$${val.toFixed(0)}`;
}

export function RwaExplorerModal() {
  const isOpen = useAfterHoursStore((s) => s.isRwaExplorerOpen);
  const closeRwaExplorer = useAfterHoursStore((s) => s.closeRwaExplorer);
  const openRwaModal = useAfterHoursStore((s) => s.openRwaModal);
  const discoveredRwas = useAfterHoursStore((s) => s.discoveredRwas);
  const rwaDiscoveryStatus = useAfterHoursStore((s) => s.rwaDiscoveryStatus);
  const rwaDiscoveryError = useAfterHoursStore((s) => s.rwaDiscoveryError);
  const loadRwaDiscovery = useAfterHoursStore((s) => s.loadRwaDiscovery);
  const markets = useAfterHoursStore((s) => s.markets);

  const partial=useAfterHoursStore(s=>s.discoveryPartial);
  const rwaDiscoveryUpdatedAt = useAfterHoursStore((s) => s.rwaDiscoveryUpdatedAt);
  const filter = useAfterHoursStore((s) => s.rwaExplorerFilter);
  const setFilter = useAfterHoursStore((s) => s.setRwaExplorerFilter);

  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    if (discoveredRwas.length === 0 && rwaDiscoveryStatus === 'idle') {
      void loadRwaDiscovery(true);
    }
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeRwaExplorer();
    };
    document.addEventListener('keydown', onKeyDown);

    // Restore scroll position when returning from asset chart modal
    const timer = window.setTimeout(() => {
      if (listRef.current && filter.scrollTop > 0) {
        listRef.current.scrollTop = filter.scrollTop;
      }
    }, 20);

    return () => {
      document.body.style.overflow = prevOverflow;
      document.removeEventListener('keydown', onKeyDown);
      window.clearTimeout(timer);
    };
  }, [isOpen, closeRwaExplorer, filter.scrollTop, discoveredRwas.length, rwaDiscoveryStatus, loadRwaDiscovery]);

  const mergedAssets = useMemo(() => {
    return discoveredRwas.map(item => mergeDiscovery(item, markets));
  }, [discoveredRwas, markets]);
  useObservationExpiry(isOpen?[rwaDiscoveryUpdatedAt,...mergedAssets.map(a=>a.lastUpdated)]:[]);

  const availableCategories = useMemo(() => {
    const counts = new Set<string>();
    for (const a of mergedAssets) counts.add(a.category);
    return ALL_CATEGORIES.filter((cat) => cat === 'All RWA' || counts.has(cat));
  }, [mergedAssets]);

  const filteredRows = useMemo(() => {
    const q = filter.search.trim().toLowerCase();
    const list = mergedAssets.filter((a) => {
      if (filter.category !== 'All RWA' && a.category !== filter.category) return false;
      if (!q) return true;
      return a.symbol.toLowerCase().includes(q) || a.name.toLowerCase().includes(q);
    });

    const mult = filter.sortDir === 'desc' ? -1 : 1;
    return [...list].sort((a, b) => {
      if (filter.sortBy === 'price') {
        return ((a.priceUsd ?? 0) - (b.priceUsd ?? 0)) * mult;
      }
      if (filter.sortBy === 'change') {
        return ((a.change24hPct ?? -9999) - (b.change24hPct ?? -9999)) * mult;
      }
      return ((a.volume24hUsd ?? 0) - (b.volume24hUsd ?? 0)) * mult;
    });
  }, [mergedAssets, filter.category, filter.search, filter.sortBy, filter.sortDir]);

  const toggleSort = (col: 'volume' | 'price' | 'change') => {
    if (filter.sortBy === col) {
      setFilter({ sortDir: filter.sortDir === 'desc' ? 'asc' : 'desc' });
    } else {
      setFilter({ sortBy: col, sortDir: 'desc' });
    }
  };

  const renderSortIcon = (col: 'volume' | 'price' | 'change') => {
    if (filter.sortBy !== col) return <ArrowUpDown className="h-3 w-3 opacity-50" />;
    return filter.sortDir === 'desc' ? (
      <ArrowDown className="h-3 w-3 text-[#A8E063]" />
    ) : (
      <ArrowUp className="h-3 w-3 text-[#A8E063]" />
    );
  };

  const {status:feedStatus,reason}=coverage(mergedAssets,rwaDiscoveryUpdatedAt,partial||!!rwaDiscoveryError);
  const updatedIso = rwaDiscoveryUpdatedAt;
  const formattedUpdated = updatedIso
    ? new Date(updatedIso).toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,
      })
    : null;

  const statusDotColor =
    feedStatus === 'LIVE'
        ? 'bg-[#19BFFF]'
        : feedStatus !== 'UNAVAILABLE'
          ? 'bg-amber-400'
          : 'bg-[#F16D75]';

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-2.5 backdrop-blur-md sm:p-5"
          onClick={closeRwaExplorer}
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-labelledby="rwa-explorer-title"
            initial={{ opacity: 0, scale: 0.97, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 12 }}
            transition={{ duration: 0.18 }}
            onClick={(e) => e.stopPropagation()}
            className="glass-panel flex max-h-[90dvh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl p-4 sm:p-6"
          >
            {/* Header */}
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-white/[0.08] pb-4">
              <div>
                <div className="flex flex-wrap items-center gap-2.5">
                  <h2 id="rwa-explorer-title" className="text-lg font-bold text-[#F5F7FB] sm:text-xl">
                    RWA Market Explorer
                  </h2>
                  <span className="rounded-full border border-[#8DC63F]/30 bg-[#8DC63F]/10 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-[#A8E063]">
                    {mergedAssets.length} Discovered
                  </span>
                </div>
                <p className="mt-1 text-xs text-[#A5B2C7]">
                  Tokenized assets ranked by 24h volume · <a href="https://www.coingecko.com/en/api" rel="noopener noreferrer" target="_blank" className="hover:underline">Data provided by CoinGecko</a>
                  <span className="block text-[11px] text-slate-400">{reason}</span>
                </p>
              </div>

              <div className="flex items-center gap-3">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-[#10182A]/80 px-2.5 py-1 text-[11px] font-medium text-[#A5B2C7]">
                  <span className={`h-1.5 w-1.5 rounded-full ${statusDotColor}`} />
                  <span>
                    {feedStatus}
                    {formattedUpdated ? ` · Scan ${formattedUpdated}` : ''}
                  </span>
                </span>
                <button
                  type="button"
                  onClick={closeRwaExplorer}
                  aria-label="Close RWA Explorer"
                  className="rounded-xl border border-white/10 bg-[#10182A]/80 p-2 text-[#A5B2C7] transition hover:border-white/20 hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            {/* Filters & Search */}
            <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex flex-wrap items-center gap-1 rounded-xl border border-white/[0.08] bg-[#10182A]/80 p-1">
                {availableCategories.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setFilter({ category: cat })}
                    className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                      filter.category === cat
                        ? 'bg-[#1B263B] text-[#A8E063] ring-1 ring-[#8DC63F]/40'
                        : 'text-[#A5B2C7] hover:text-white'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>

              <div className="relative w-full sm:w-64">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#A5B2C7]" />
                <input
                  type="text"
                  value={filter.search}
                  onChange={(e) => setFilter({ search: e.target.value })}
                  placeholder="Search by name or symbol..."
                  aria-label="Search RWA assets"
                  className="w-full rounded-xl border border-white/10 bg-[#10182A]/80 py-1.5 pl-8 pr-7 text-xs text-[#F5F7FB] placeholder-[#A5B2C7]/65 outline-none transition focus:border-[#8DC63F]/60"
                />
                {filter.search && (
                  <button
                    type="button"
                    onClick={() => setFilter({ search: '' })}
                    aria-label="Clear search"
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-[#A5B2C7] hover:text-white"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>

            {/* Table Column Headers */}
            <div className="mt-3 grid grid-cols-12 items-center gap-2 border-b border-white/[0.08] px-3 pb-2 text-[11px] font-semibold uppercase tracking-wider text-[#A5B2C7]">
              <div className="col-span-1">#</div>
              <div className="col-span-5 sm:col-span-4">Asset</div>
              <div className="col-span-3 text-right sm:col-span-2">
                <button
                  type="button"
                  onClick={() => toggleSort('price')}
                  className="inline-flex items-center gap-1 hover:text-white"
                >
                  Price {renderSortIcon('price')}
                </button>
              </div>
              <div className="col-span-3 text-right sm:col-span-2">
                <button
                  type="button"
                  onClick={() => toggleSort('change')}
                  className="inline-flex items-center gap-1 hover:text-white"
                >
                  24h % {renderSortIcon('change')}
                </button>
              </div>
              <div className="hidden text-right sm:col-span-2 sm:block">
                <button
                  type="button"
                  onClick={() => toggleSort('volume')}
                  className="inline-flex items-center gap-1 hover:text-white"
                >
                  24h Vol {renderSortIcon('volume')}
                </button>
              </div>
              <div className="hidden text-right sm:col-span-1 sm:block">7D</div>
            </div>

            {/* Scrollable Asset Rows */}
            <div
              ref={listRef}
              onScroll={(e) => setFilter({ scrollTop: e.currentTarget.scrollTop })}
              className="custom-scrollbar mt-1.5 flex-1 space-y-1.5 overflow-y-auto pr-1"
            >
              {rwaDiscoveryStatus === 'loading' && mergedAssets.length === 0 ? (
                <div className="space-y-2 py-2">
                  {[0, 1, 2, 3, 4, 5].map((i) => (
                    <div key={i} className="h-12 animate-pulse rounded-xl bg-white/[0.05]" />
                  ))}
                </div>
              ) : (rwaDiscoveryStatus === 'auth_error' ||
                  rwaDiscoveryStatus === 'plan_restriction' ||
                  rwaDiscoveryStatus === 'rate_limited' ||
                  rwaDiscoveryStatus === 'error') &&
                mergedAssets.length === 0 ? (
                <div className="glass-subcard my-4 flex flex-col items-center justify-center gap-2.5 rounded-xl border border-rose-400/25 p-6 text-center">
                  {rwaDiscoveryStatus === 'auth_error' || rwaDiscoveryStatus === 'plan_restriction' ? (
                    <ShieldAlert className="h-6 w-6 text-amber-300" />
                  ) : (
                    <AlertCircle className="h-6 w-6 text-[#F16D75]" />
                  )}
                  <div className="text-sm font-semibold text-[#F5F7FB]">
                    {rwaDiscoveryStatus === 'auth_error'
                      ? 'CoinGecko Authentication Failure'
                      : rwaDiscoveryStatus === 'plan_restriction'
                        ? 'CoinGecko API Plan Restriction'
                        : rwaDiscoveryStatus === 'rate_limited'
                          ? 'CoinGecko Rate Limit Reached'
                          : 'CoinGecko RWA Provider Error'}
                  </div>
                  <p className="max-w-md text-xs text-[#A5B2C7]">
                    {rwaDiscoveryError || 'Unable to retrieve RWA assets from CoinGecko.'}
                  </p>
                  <button
                    type="button"
                    onClick={() => void loadRwaDiscovery(true)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#8DC63F]/40 bg-[#8DC63F]/10 px-3 py-1.5 text-xs font-semibold text-[#A8E063] transition hover:bg-[#8DC63F]/20"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    Retry Discovery
                  </button>
                </div>
              ) : filteredRows.length === 0 ? (
                <div className="py-10 text-center text-xs text-[#A5B2C7]">
                  {mergedAssets.length === 0
                    ? 'No eligible RWA assets returned by CoinGecko.'
                    : 'No matching RWA assets for your current search or category filter.'}
                </div>
              ) : (
                filteredRows.map((asset, index) => {
                  const isPos = (asset.change24hPct ?? 0) >= 0;
                  const sparkPoints = asset.sparkline.map((price, idx) => ({
                    time: String(idx),
                    price,
                  }));

                  return (
                    <button
                      key={asset.id}
                      type="button"
                      onClick={() => {
                        setFilter({ scrollTop: listRef.current?.scrollTop ?? 0 });
                        openRwaModal(asset, true);
                      }}
                      className="glass-subcard grid w-full grid-cols-12 items-center gap-2 rounded-xl px-3 py-2 text-left transition hover:border-[#8DC63F]/50 hover:bg-[#1B263B]/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8DC63F]/60"
                    >
                      <div className="col-span-1 font-mono text-xs text-[#A5B2C7]">
                        {index + 1}
                      </div>

                      <div className="col-span-5 flex min-w-0 items-center gap-2.5 sm:col-span-4">
                        {asset.image ? (
                          <img
                            src={asset.image}
                            alt={asset.symbol}
                            className="h-7 w-7 shrink-0 rounded-full border border-white/15 bg-[#10182A] object-cover"
                          />
                        ) : (
                          <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-[#8DC63F]/35 bg-[#10182A] font-mono text-[10px] font-bold text-[#A8E063]">
                            {asset.symbol.slice(0, 3)}
                          </span>
                        )}
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="font-mono text-xs font-bold text-[#F5F7FB]">
                              {asset.symbol}{asset.priceScope === 'global-reference' ? ' · Ref' : ''}
                            </span>
                            <span className="hidden rounded bg-white/[0.06] px-1.5 py-0.5 text-[9px] text-[#A5B2C7] md:inline">
                              {asset.category}
                            </span>
                          </div>
                          <p className="truncate text-[11px] text-[#A5B2C7]">{freshness(asset.lastUpdated) === 'LIVE' ? asset.name : `${freshness(asset.lastUpdated)==='STALE'?'STALE':'Time unknown'} · ${asset.name}`}</p>
                        </div>
                      </div>

                      <div className="col-span-3 text-right font-mono text-xs font-semibold text-[#F5F7FB] sm:col-span-2">
                        {asset.priceUsd !== null
                          ? `$${asset.priceUsd.toLocaleString(undefined, {
                              minimumFractionDigits: asset.priceUsd < 10 ? 3 : 2,
                              maximumFractionDigits: asset.priceUsd < 10 ? 4 : 2,
                            })}`
                          : '—'}
                      </div>

                      <div
                        className={`col-span-3 text-right font-mono text-xs font-semibold sm:col-span-2 ${
                          asset.change24hPct === null
                            ? 'text-[#A5B2C7]'
                            : isPos
                              ? 'text-[#A8E063]'
                              : 'text-[#F16D75]'
                        }`}
                      >
                        {asset.change24hPct === null
                          ? '—'
                          : `${isPos ? '+' : ''}${asset.change24hPct.toFixed(2)}%`}
                      </div>

                      <div className="hidden text-right font-mono text-xs text-[#19BFFF] sm:col-span-2 sm:block">
                        {formatCompactUsd(asset.volume24hUsd)}
                      </div>

                      <div className="hidden justify-end sm:col-span-1 sm:flex">
                        <SparklineChart
                          data={sparkPoints}
                          positive={isPos}
                          id={`exp-${asset.id}`}
                          widthClass="w-12"
                        />
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
