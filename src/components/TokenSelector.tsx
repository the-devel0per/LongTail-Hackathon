import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, ChevronDown, Search, X } from 'lucide-react';
import { TokenBadge } from './TokenBadge';

interface Option {
  symbol:string; name:string; category:string; solanaMint:string|null; image?:string;
  priceUsd?:number|null; change24hPct?:number|null; balanceLabel?:string; unsupported?:boolean;
}
interface TokenSelectorProps<T extends string> {
  label:string;
  selectedSymbol:T;
  markets:Record<T,Option>;
  tokens:T[];
  onSelect:(key:T)=>void;
}
export function TokenSelector<T extends string>({label,selectedSymbol,markets,tokens,onSelect}:TokenSelectorProps<T>) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== 'undefined' ? window.matchMedia('(max-width: 639px)').matches : false
  );

  useEffect(() => {
    const mq = window.matchMedia('(max-width: 639px)');
    const onChange = () => setIsMobile(mq.matches);
    onChange();
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const containerRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const listboxId = useId();

  const selectedAsset = markets[selectedSymbol];

  const filteredTokens = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return tokens;
    return tokens.filter((sym) => {
      const asset = markets[sym];
      return (
        asset.symbol.toLowerCase().includes(q) ||
        asset.name.toLowerCase().includes(q) ||
        asset.solanaMint === query.trim() ||
        asset.category.toLowerCase().includes(q)
      );
    });
  }, [markets, query, tokens]);

  useEffect(() => {
    if (!open) return;
    setActiveIndex(0);
    const timer = window.setTimeout(() => {
      searchInputRef.current?.focus();
    }, 20);
    return () => window.clearTimeout(timer);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    if (isMobile) {
      const prev = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
      const handleKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'Escape') setOpen(false);
      };
      document.addEventListener('keydown', handleKeyDown);
      return () => {
        document.body.style.overflow = prev;
        document.removeEventListener('keydown', handleKeyDown);
      };
    }
    const handlePointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, isMobile]);

  const handleSelect = (sym:T) => {
    onSelect(sym);
    setOpen(false);
    setQuery('');
  };

  const handleKeyDownInMenu = (e: React.KeyboardEvent) => {
    if (filteredTokens.length === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((prev) => (prev + 1) % filteredTokens.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((prev) => (prev - 1 + filteredTokens.length) % filteredTokens.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const target = filteredTokens[activeIndex];
      if (target) handleSelect(target);
    }
  };

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listboxId}
        onClick={() => setOpen((prev) => !prev)}
        className="group inline-flex min-h-[44px] items-center gap-2.5 rounded-xl border border-white/10 bg-[#10182A]/85 px-2.5 py-1.5 text-left transition hover:border-[#8DC63F]/50 hover:shadow-[0_0_14px_-6px_rgba(141,198,63,0.45)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#19BFFF]/60 sm:min-h-0"
      >
        {selectedAsset && <TokenBadge symbol={selectedAsset.symbol} image={selectedAsset.image} size="md" />}
        <div className="min-w-0">
          <div className="flex items-center gap-1">
            <span className="text-sm font-semibold leading-tight text-[#F5F7FB]">
              {selectedAsset?.symbol || 'Select'}
            </span>
            <ChevronDown
              className={`h-3.5 w-3.5 text-[#A5B2C7] transition-transform duration-150 ${
                open ? 'rotate-180 text-[#A8E063]' : 'group-hover:text-[#F5F7FB]'
              }`}
            />
          </div>
          <p className="max-w-[92px] truncate text-[11px] leading-tight text-[#A5B2C7]">
            {selectedAsset?.name || 'Equity'}
          </p>
        </div>
      </button>

      {!isMobile && (
        <AnimatePresence>
          {open && (
            <motion.div
              id={listboxId}
              role="listbox"
              aria-label={`${label} options`}
              initial={{ opacity: 0, y: 6, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 4, scale: 0.98 }}
              transition={{ duration: 0.14 }}
              onKeyDown={handleKeyDownInMenu}
              className="absolute left-0 top-full z-40 mt-2 w-72 max-w-[calc(100vw-4rem)] rounded-xl border border-white/12 bg-[#10182A]/95 p-2 shadow-2xl backdrop-blur-xl sm:w-72"
            >
              <div className="relative mb-2">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#A5B2C7]" />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setActiveIndex(0);
                  }}
                  placeholder="Search symbol, name, or mint..."
                  aria-label="Search supported tokens"
                  className="w-full rounded-lg border border-white/10 bg-[#151F32] py-1.5 pl-8 pr-2.5 text-xs text-[#F5F7FB] placeholder-[#A5B2C7]/70 outline-none transition focus:border-[#19BFFF]/60"
                />
              </div>

              <div className="custom-scrollbar max-h-72 space-y-1 overflow-y-auto pr-0.5">
                {filteredTokens.length === 0 ? (
                  <p className="px-2 py-3 text-center text-xs text-[#A5B2C7]">
                    {query ? 'No supported token matches “'+query+'”' : 'No eligible assets available'}
                  </p>
                ) : (
                  filteredTokens.map((sym, idx) => {
                    const asset = markets[sym];
                    const isSelected = sym === selectedSymbol;

                    const isActive = idx === activeIndex;

                    return (
                      <button
                        key={sym}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        onMouseEnter={() => setActiveIndex(idx)}
                        onClick={() => handleSelect(sym)}
                        className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left transition ${
                          isSelected
                            ? 'border border-[#8DC63F]/35 bg-[#8DC63F]/10'
                            : isActive
                              ? 'bg-white/[0.07]'
                              : 'hover:bg-white/[0.05]'
                        }`}
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          <TokenBadge symbol={asset.symbol} image={asset.image} size="sm" />
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="text-xs font-semibold text-[#F5F7FB]">
                                {asset.symbol}
                              </span>
                              <span className="rounded bg-white/[0.06] px-1.5 py-0.5 text-[10px] font-medium text-[#A5B2C7]">
                                {asset.category}
                              </span>
                            </div>
                            <p title={asset.name} className="whitespace-normal text-left text-[11px] text-[#A5B2C7]">{asset.name}</p>
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-1.5 text-right">
                          <span className="font-mono text-[11px] text-[#A5B2C7]">
                            {asset.balanceLabel ?? (asset.change24hPct!=null
                              ? <span className={asset.change24hPct>=0?'text-lime-300':'text-rose-300'}>
                                  {asset.change24hPct>0?'+':''}{asset.change24hPct.toFixed(2)}%
                                </span> : 'Unavailable')}
                          </span>
                          {isSelected && <Check className="h-3.5 w-3.5 text-[#A8E063]" />}
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      )}

      {isMobile &&
        typeof document !== 'undefined' &&
        createPortal(
          <AnimatePresence>
            {open && (
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.16 }}
                onClick={() => setOpen(false)}
                className="fixed inset-0 z-[70] flex items-end bg-slate-950/75 backdrop-blur-sm sm:hidden"
              >
                <motion.div
                  id={listboxId}
                  role="dialog"
                  aria-modal="true"
                  aria-label={`${label} options`}
                  initial={{ y: '100%' }}
                  animate={{ y: 0 }}
                  exit={{ y: '100%' }}
                  transition={{ type: 'spring', damping: 28, stiffness: 320 }}
                  onClick={(e) => e.stopPropagation()}
                  onKeyDown={handleKeyDownInMenu}
                  className="pb-safe flex max-h-[82dvh] w-full flex-col rounded-t-2xl border-t border-white/15 bg-[#0E1626] px-4 pt-3 shadow-2xl"
                >
                  <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-white/20" />
                  <div className="mb-3 flex items-center justify-between">
                    <h3 className="text-base font-semibold text-[#F5F7FB]">
                      {label.replace(/\s*selector$/i, '')}
                    </h3>
                    <button
                      type="button"
                      onClick={() => setOpen(false)}
                      aria-label="Close token selector"
                      className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-white/10 bg-[#151F32] text-[#A5B2C7] transition hover:text-white"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>

                  <div className="relative mb-3">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#A5B2C7]" />
                    <input
                      ref={searchInputRef}
                      type="text"
                      value={query}
                      onChange={(e) => {
                        setQuery(e.target.value);
                        setActiveIndex(0);
                      }}
                      placeholder="Search symbol, name, or mint..."
                      aria-label="Search supported tokens"
                      className="min-h-[44px] w-full rounded-xl border border-white/12 bg-[#151F32] py-2.5 pl-9 pr-3 text-sm text-[#F5F7FB] placeholder-[#A5B2C7]/70 outline-none transition focus:border-[#19BFFF]/60"
                    />
                  </div>

                  <div className="custom-scrollbar flex-1 space-y-1.5 overflow-y-auto pb-4">
                    {filteredTokens.length === 0 ? (
                      <p className="px-3 py-6 text-center text-sm text-[#A5B2C7]">
                        {query ? `No supported token matches “${query}”` : 'No eligible assets available'}
                      </p>
                    ) : (
                      filteredTokens.map((sym) => {
                        const asset = markets[sym];
                        const isSelected = sym === selectedSymbol;
                        return (
                          <button
                            key={sym}
                            type="button"
                            role="option"
                            aria-selected={isSelected}
                            onClick={() => handleSelect(sym)}
                            className={`flex min-h-[56px] w-full items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-left transition ${
                              isSelected
                                ? 'border border-[#8DC63F]/45 bg-[#8DC63F]/10'
                                : 'border border-white/[0.06] bg-[#151F32]/70 active:bg-white/[0.08]'
                            }`}
                          >
                            <div className="flex min-w-0 items-center gap-3">
                              <TokenBadge symbol={asset.symbol} image={asset.image} size="md" />
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="text-sm font-semibold text-[#F5F7FB]">
                                    {asset.symbol}
                                  </span>
                                  <span className="rounded bg-white/[0.07] px-1.5 py-0.5 text-[10px] font-medium text-[#A5B2C7]">
                                    {asset.category}
                                  </span>
                                  {(asset.unsupported || !asset.solanaMint) && (
                                    <span className="rounded border border-amber-400/30 bg-amber-400/10 px-1.5 py-0.5 text-[10px] font-medium text-amber-200">
                                      Unsupported
                                    </span>
                                  )}
                                </div>
                                <p className="truncate text-xs text-[#A5B2C7]">{asset.name}</p>
                              </div>
                            </div>

                            <div className="flex shrink-0 items-center gap-2 text-right">
                              <div className="font-mono text-xs">
                                {asset.priceUsd != null && Number.isFinite(asset.priceUsd) ? (
                                  <div className="font-semibold text-[#F5F7FB]">
                                    ${asset.priceUsd.toLocaleString(undefined, {
                                      minimumFractionDigits: asset.priceUsd < 10 ? 3 : 2,
                                      maximumFractionDigits: asset.priceUsd < 10 ? 4 : 2,
                                    })}
                                  </div>
                                ) : null}
                                <div className="text-[11px] text-[#A5B2C7]">
                                  {asset.balanceLabel ?? (asset.change24hPct != null ? (
                                    <span className={asset.change24hPct >= 0 ? 'text-lime-300' : 'text-rose-300'}>
                                      {asset.change24hPct > 0 ? '+' : ''}{asset.change24hPct.toFixed(2)}%
                                    </span>
                                  ) : 'Unavailable')}
                                </div>
                              </div>
                              {isSelected && <Check className="h-4 w-4 text-[#A8E063]" />}
                            </div>
                          </button>
                        );
                      })
                    )}
                  </div>
                </motion.div>
              </motion.div>
            )}
          </AnimatePresence>,
          document.body
        )}
    </div>
  );
}
