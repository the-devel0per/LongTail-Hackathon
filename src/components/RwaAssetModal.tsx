import { INITIAL_MARKETS } from '../data/mockData';
import { fetchBackendJupiterQuote } from '../services/backendApi';
import { reviewIssue } from '../services/swapAssets';
import { freshness, tradeCandidate } from '../services/marketPresentation';
import type { SwapQuote } from '../types/market';
import { mergeDiscovery, useObservationExpiry } from '../services/rwaApi';
import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  Clock,
  Copy,
  TrendingDown,
  TrendingUp,
  X,
} from 'lucide-react';
import {
  fetchRwaAssetChart,
  type RwaAssetDetailResponse,
  type RwaChartRange,
} from '../services/rwaApi';
import { useAfterHoursStore } from '../store/useAfterHoursStore';

const TIMEFRAMES: { label: string; days: RwaChartRange }[] = [
  { label: '1H', days: '1H' },
  { label: '24H', days: '1' },
  { label: '7D', days: '7' },
  { label: '30D', days: '30' },
  { label: '90D', days: '90' },
  { label: '1Y', days: '365' },
];

function formatCompactUsd(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val) || val < 0) return 'Unavailable';
  if (val >= 1_000_000_000) return `$${(val / 1_000_000_000).toFixed(2)}B`;
  if (val >= 1_000_000) return `$${(val / 1_000_000).toFixed(2)}M`;
  if (val >= 1_000) return `$${(val / 1_000).toFixed(1)}K`;
  return `$${val.toFixed(0)}`;
}

function poolUsd(n: number | null) {
  return n === 0 ? '$0' : n !== null && n > 0 && n < 1 ? '<$1' : formatCompactUsd(n);
}

function formatPrice(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return 'Unavailable';
  return `$${val.toLocaleString(undefined, {
    minimumFractionDigits: val < 10 ? 3 : 2,
    maximumFractionDigits: val < 10 ? 4 : 2,
  })}`;
}

function formatTs(ts: number, days: RwaChartRange): string {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  if (days === '1H' || days === '1' || days === '7') {
    return d.toLocaleString([], {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
  }
  return d.toLocaleDateString([], {
    month: 'short',
    day: 'numeric',
    year: days === '365' ? '2-digit' : undefined,
  });
}

export function RwaAssetModal() {
  const activeAsset = useAfterHoursStore((s) => s.activeRwaAsset);
  const closeRwaModal = useAfterHoursStore((s) => s.closeRwaModal);
  const returnToExplorer = useAfterHoursStore((s) => s.rwaModalReturnToExplorer);

  const [days, setDays] = useState<RwaChartRange>('7');
  const [loadedDetail, setDetail] = useState<RwaAssetDetailResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [copiedCa, setCopiedCa] = useState<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  useEffect(() => {
    setCopiedCa(null);
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, [activeAsset?.id]);

  function copyCa(ca: string) {
    const notify = () => {
      setCopiedCa(ca);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => setCopiedCa(null), 2200);
    };
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(ca).then(notify).catch(() => {
        const el = document.createElement('textarea');
        el.value = ca;
        el.style.position = 'fixed';
        el.style.opacity = '0';
        document.body.appendChild(el);
        el.select();
        document.execCommand('copy');
        document.body.removeChild(el);
        notify();
      });
    } else {
      const el = document.createElement('textarea');
      el.value = ca;
      el.style.position = 'fixed';
      el.style.opacity = '0';
      document.body.appendChild(el);
      el.select();
      document.execCommand('copy');
      document.body.removeChild(el);
      notify();
    }
  }

  useEffect(() => {
    if (!activeAsset) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeRwaModal();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [activeAsset, closeRwaModal]);

  useEffect(() => {
    if (!activeAsset) return;
    const controller = new AbortController();
    setDetail(null);
    setLoading(true);
    setError(null);
    setHoverIdx(null);

    fetchRwaAssetChart(activeAsset.id, days, controller.signal)
      .then((res) => {
        if (controller.signal.aborted) return;
        if (!res.ok || res.id!==activeAsset.id || (res.days!==days && !(days==='1H' && res.days==='1')) || !Array.isArray(res.points)) {
          setError(res.error || 'Unable to load historical CoinGecko data');
          setDetail(null);
          return;
        }
        setDetail(res);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : 'Unable to load historical CoinGecko data');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, [activeAsset, days]);

  const detail = loadedDetail?.id===activeAsset?.id && (loadedDetail?.days===days || (days==='1H' && loadedDetail?.days==='1')) ? loadedDetail : null;
  const latest=useAfterHoursStore(s=>s.discoveredRwas.find(a=>a.id===activeAsset?.id));
  const markets=useAfterHoursStore(s=>s.markets);
  const row=latest??activeAsset;
  const market=row?mergeDiscovery(row,markets):null;
  const equities=useAfterHoursStore(s=>s.equities);
  const ranking=useAfterHoursStore(s=>s.ranking);
  const fromToken=useAfterHoursStore(s=>s.fromToken);
  const entered=useAfterHoursStore(s=>s.swapAmount);
  const slippageBps=useAfterHoursStore(s=>s.slippageBps);
  const swapAmount=entered.trim()||(fromToken==='SOL'?'0.1':'10');
  const selection={fromToken,swapAmount,slippageBps,equities,ranking,toToken:''};
  const candidate=row?tradeCandidate(row,selection):null;
  const asset=candidate?.asset;
  const pool=candidate?.pool;
  const target=asset?.key;
  const [result,setResult]=useState<{key:string;quote?:SwapQuote;error?:string}>();
  const key=JSON.stringify([target,fromToken,swapAmount,slippageBps]);
  const [retry,refresh]=useState(0);
  useEffect(()=>{
    setResult(undefined);
    if(!target||!(Number(swapAmount)>0)) return;
    const controller=new AbortController();
    let timer:number;
    fetchBackendJupiterQuote(INITIAL_MARKETS[fromToken].solanaMint!,target,Number(swapAmount),slippageBps,controller.signal)
      .then(res=>{
        if(controller.signal.aborted) return;
        if(!res.ok||!res.quote?.available||res.quote.source!=='jupiter-live'){
          setResult({key,error:res.errorCode==='NO_ROUTE_FOUND'?'No route for this amount':
            res.errorCode==='NO_LIQUIDITY'?'Insufficient liquidity':'Route check unavailable'});
          return;
        }
        const quote={...res.quote,source:'jupiter-live' as const};
        setResult({key,quote});
        const left=Date.parse(quote.quotedAt)-Date.now()+25000;
        if(left>0) timer=window.setTimeout(()=>refresh(n=>n+1),left);
      }).catch(()=>{if(!controller.signal.aborted) setResult({key,error:'Route check failed'});});
    return ()=>{controller.abort();window.clearTimeout(timer);};
  },[key,target,fromToken,swapAmount,slippageBps,retry]);
  const isSwapModalOpen=useAfterHoursStore(s=>s.isSwapModalOpen);
  const quote=result?.key===key?result.quote:undefined;
  const canInstantTrade=!!asset && !candidate?.reason && row?.identity!=='conflicting';
  const reason=candidate?.reason||(!(Number(swapAmount)>0)?'Enter a positive Sell amount':
    !quote?(result?.key===key?result.error:'Checking Jupiter route'):
    reviewIssue({...selection,toToken:target!},quote));
  function trade(){
    const state=useAfterHoursStore.getState();
    if(!row||state.isSwapModalOpen) return;
    const latestRow=state.discoveredRwas.find(a=>a.id===row.id)??row;
    const latestCandidate=tradeCandidate(latestRow,{...state,swapAmount});
    const nextTarget=latestCandidate?.asset?.key??target;
    if(nextTarget && !latestCandidate?.reason && latestRow.identity!=='conflicting'){
      useAfterHoursStore.setState({toToken:nextTarget,selectedBuyAsset:null,swapAmount,initialSelection:false,
        liveQuote:null,quoteNotice:null,tradeRevision:state.tradeRevision+1,
        activeRwaAsset:null,isRwaExplorerOpen:false,rwaModalReturnToExplorer:false});
    } else {
      const ca=latestCandidate?.asset?.solanaMint??latestRow.solanaMint??detail?.contractAddress??null;
      const net=detail?.contractNetwork??(latestRow.solanaMint?'solana':null);
      useAfterHoursStore.setState({
        toToken:'',
        selectedBuyAsset:{
          id:latestRow.id,
          symbol:latestRow.symbol,
          name:latestRow.name,
          image:latestRow.image,
          category:latestRow.category,
          solanaMint:latestRow.solanaMint,
          contractAddress:ca,
          contractNetwork:net,
          priceUsd:newer?.priceUsd??latestRow.priceUsd??null,
          reason:latestCandidate?.reason||reason||'No verified Solana route',
        },
        initialSelection:false,
        liveQuote:null,
        quoteNotice:null,
        tradeRevision:state.tradeRevision+1,
        activeRwaAsset:null,
        isRwaExplorerOpen:false,
        rwaModalReturnToExplorer:false,
      });
    }
    window.requestAnimationFrame(()=>{
      const panel=document.getElementById('swap-panel');
      panel?.focus({preventScroll:true});
      panel?.scrollIntoView({block:'center',behavior:'smooth'});
    });
  }
  const contractAddress=asset?.solanaMint??row?.solanaMint??detail?.contractAddress??null;
  const points = detail?.points || [];
  const chartBounds = useMemo(() => {
    if (!points.length) return null;
    let minP = Infinity;
    let maxP = -Infinity;
    let maxV = 0;
    for (const p of points) {
      if (p.price < minP) minP = p.price;
      if (p.price > maxP) maxP = p.price;
      if (p.volume !== null && p.volume > maxV) maxV = p.volume;
    }
    const pad = (maxP - minP) * 0.08 || maxP * 0.01 || 1;
    return {
      minPrice: minP - pad,
      maxPrice: maxP + pad,
      maxVol: maxV || 1,
    };
  }, [points]);

  const activePoint =
    hoverIdx !== null && points[hoverIdx]
      ? points[hoverIdx]
      : points.length > 0
        ? points[points.length - 1]
        : null;

  const newer=detail?.priceUsd && Date.parse(detail.lastUpdated??'')<=Date.now() &&
    !(Date.parse(market?.lastUpdated??'')>=Date.parse(detail.lastUpdated??''))?detail:market;
  const observedAt=newer?.lastUpdated??null;
  useObservationExpiry([observedAt]);
  const displayPrice=newer?.priceUsd??null;
  const displayChange=newer?.change24hPct??null;
  const isPositive=displayChange!==null && displayChange>=0;
  const chartColor=points.length<2?'#19BFFF':points.at(-1)!.price>=points[0]!.price?'#A8E063':'#F16D75';

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!svgRef.current || points.length === 0) return;
    const rect = svgRef.current.getBoundingClientRect();
    const relX = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const idx = Math.min(points.length - 1, Math.max(0, Math.floor(relX * points.length)));
    setHoverIdx(idx);
  };

  return (
    <AnimatePresence>
      {activeAsset && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-2.5 backdrop-blur-md sm:p-5"
          onClick={closeRwaModal}
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-labelledby="rwa-modal-title"
            initial={{ opacity: 0, scale: 0.97, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 12 }}
            transition={{ duration: 0.18 }}
            onClick={(e) => e.stopPropagation()}
            className="glass-panel custom-scrollbar flex max-h-[92dvh] w-full max-w-3xl flex-col overflow-y-auto rounded-2xl p-4 sm:p-6"
          >
            {/* Back to Explorer bar when navigated from Explorer */}
            {returnToExplorer && (
              <div className="mb-3">
                <button
                  type="button"
                  onClick={closeRwaModal}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#10182A]/80 px-2.5 py-1 text-xs font-medium text-[#A5B2C7] transition hover:border-[#8DC63F]/45 hover:text-[#A8E063]"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  Back to RWA Explorer
                </button>
              </div>
            )}

            {/* Header */}
            <div className="flex shrink-0 flex-col gap-3 border-b border-white/[0.08] pb-4 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
              <div className="flex min-w-0 flex-1 items-start gap-3">
                {activeAsset.image ? (
                  <img
                    src={activeAsset.image}
                    alt={activeAsset.symbol}
                    className="h-10 w-10 shrink-0 rounded-full border border-white/15 bg-[#10182A] object-cover"
                  />
                ) : (
                  <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-[#8DC63F]/40 bg-[#10182A] font-mono text-xs font-bold text-[#A8E063]">
                    {activeAsset.symbol.slice(0, 3)}
                  </span>
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      <h2 id="rwa-modal-title" className="break-words text-lg font-bold text-[#F5F7FB] sm:text-xl">
                        {activeAsset.name}
                      </h2>
                      <button
                        type="button"
                        disabled={!contractAddress}
                        onClick={() => contractAddress && copyCa(contractAddress)}
                        title={contractAddress ? `Copy CA: ${contractAddress}` : undefined}
                        className={`whitespace-nowrap rounded-md border border-white/10 bg-[#10182A] px-2 py-0.5 font-mono text-xs font-semibold text-[#19BFFF] ${
                          contractAddress ? 'cursor-pointer transition hover:border-[#19BFFF]/45' : 'cursor-default'
                        }`}
                      >
                        {activeAsset.symbol}
                      </button>
                      {contractAddress && (
                        <button
                          type="button"
                          onClick={() => copyCa(contractAddress)}
                          title={`Copy contract address: ${contractAddress}`}
                          className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-white/10 bg-[#10182A] px-2 py-0.5 font-mono text-[11px] font-medium text-[#A5B2C7] transition hover:border-[#19BFFF]/45 hover:text-[#F5F7FB]"
                        >
                          <span>
                            CA: {contractAddress.slice(0, 4)}…{contractAddress.slice(-4)}
                          </span>
                          {copiedCa === contractAddress ? (
                            <Check className="h-3 w-3 text-[#A8E063]" />
                          ) : (
                            <Copy className="h-3 w-3 text-[#19BFFF]" />
                          )}
                        </button>
                      )}
                      <span className="whitespace-nowrap rounded border border-[#8DC63F]/30 bg-[#8DC63F]/10 px-2 py-0.5 text-[10px] font-semibold text-[#A8E063]">
                        {activeAsset.category}
                      </span>
                      <span className="whitespace-nowrap text-[11px] text-slate-400">
                        {row?.identity === 'conflicting'
                          ? 'Solana mint conflict'
                          : asset
                            ? 'Solana · Mainnet'
                            : 'Network unverified'}
                      </span>
                    </div>

                    <button
                      type="button"
                      onClick={closeRwaModal}
                      aria-label="Close asset detail modal"
                      className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-[#151F32] text-[#A5B2C7] transition hover:border-white/25 hover:text-white sm:hidden"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-2.5 text-xs text-[#A5B2C7]">
                    <span>
                      <a
                        href="https://www.coingecko.com/en/api"
                        rel="noopener noreferrer"
                        target="_blank"
                        className="hover:underline"
                      >
                        Data provided by CoinGecko
                      </a>{' '}
                      · {freshness(observedAt) === 'LIVE' ? 'Global price' : freshness(observedAt)}
                    </span>
                    {observedAt && freshness(observedAt) !== 'UNAVAILABLE' && (
                      <span className="inline-flex items-center gap-1 text-[11px] text-[#A5B2C7]/85">
                        <Clock className="h-3 w-3" />
                        As of{' '}
                        {new Date(observedAt).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                          second: '2-digit',
                          hour12: false,
                        })}
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex shrink-0 items-start gap-3 border-t border-white/[0.06] pt-2.5 sm:border-0 sm:pt-0">
                <div className="flex w-full items-baseline justify-between gap-2 sm:block sm:w-auto sm:text-right">
                  <div className="font-mono text-xl font-bold text-[#F5F7FB] sm:text-2xl">
                    {formatPrice(displayPrice)}
                  </div>
                  <div
                    className={`inline-flex items-center justify-end gap-1 font-mono text-xs font-semibold ${
                      displayChange === null
                        ? 'text-[#A5B2C7]'
                        : isPositive
                          ? 'text-[#A8E063]'
                          : 'text-[#F16D75]'
                    }`}
                  >
                    {displayChange !== null &&
                      (isPositive ? (
                        <TrendingUp className="h-3.5 w-3.5" />
                      ) : (
                        <TrendingDown className="h-3.5 w-3.5" />
                      ))}
                    {displayChange === null
                      ? '24h change unavailable'
                      : `${isPositive ? '+' : ''}${displayChange.toFixed(2)}% (24h)`}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={closeRwaModal}
                  aria-label="Close asset detail modal"
                  className="hidden h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-[#10182A]/80 text-[#A5B2C7] transition hover:border-white/20 hover:text-white sm:inline-flex"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            {/* Timeframe Selector */}
            <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1 rounded-xl border border-white/[0.08] bg-[#10182A]/80 p-1">
                {TIMEFRAMES.map((tf) => (
                  <button
                    key={tf.days}
                    type="button"
                    onClick={() => setDays(tf.days)}
                    className={`rounded-lg px-2.5 py-1 font-mono text-xs font-semibold transition ${
                      days === tf.days
                        ? 'bg-[#1B263B] text-[#A8E063] ring-1 ring-[#8DC63F]/45'
                        : 'text-[#A5B2C7] hover:text-white'
                    }`}
                  >
                    {tf.label}
                  </button>
                ))}
              </div>

              {activeAsset.marketSession && (
                <span className="rounded-full border border-white/10 bg-[#10182A]/80 px-2.5 py-1 text-[11px] font-medium text-[#A5B2C7]">
                  {activeAsset.marketSession.label}
                </span>
              )}
            </div>

            {/* Interactive Historical Chart */}
            <div className="glass-subcard mt-3 rounded-xl p-3 sm:p-4">
              {activePoint && (
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] text-[#A5B2C7]">
                  <div className="flex items-center gap-3">
                    <span>
                      Price:{' '}
                      <strong className="text-[#F5F7FB]">{formatPrice(activePoint.price)}</strong>
                    </span>
                    <span>
                      Global 24h vol:{' '}
                      <strong className="text-[#19BFFF]">
                        {formatCompactUsd(activePoint.volume)}
                      </strong>
                    </span>
                  </div>
                  <span>{formatTs(activePoint.ts, days)}</span>
                </div>
              )}

              {loading ? (
                <div className="h-56 w-full animate-pulse rounded-lg bg-white/[0.04] sm:h-64" />
              ) : error ? (
                <div className="flex h-56 flex-col items-center justify-center gap-2 text-center text-xs text-[#F16D75] sm:h-64">
                  <AlertCircle className="h-5 w-5" />
                  <span>{error}</span>
                </div>
              ) : points.length < 2 || !chartBounds ? (
                <div className="flex h-56 items-center justify-center text-xs text-[#A5B2C7] sm:h-64">
                  No historical price data available for {activeAsset.symbol}.
                </div>
              ) : (
                <div className="relative h-56 w-full select-none sm:h-64">
                  <svg
                    ref={svgRef}
                    viewBox="0 0 800 250"
                    preserveAspectRatio="none"
                    onPointerMove={handlePointerMove}
                    onPointerLeave={() => setHoverIdx(null)}
                    className="h-full w-full cursor-crosshair overflow-visible"
                  >
                    <defs>
                      <linearGradient id="rwaAreaGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop
                          offset="0%"
                          stopColor={chartColor}
                          stopOpacity="0.32"
                        />
                        <stop
                          offset="100%"
                          stopColor={chartColor}
                          stopOpacity="0.0"
                        />
                      </linearGradient>
                    </defs>

                    {[0.15, 0.45, 0.75].map((ratio) => {
                      const y = ratio * 195;
                      const p =
                        chartBounds.maxPrice -
                        ratio * (chartBounds.maxPrice - chartBounds.minPrice);
                      return (
                        <g key={ratio}>
                          <line
                            x1={0}
                            y1={y}
                            x2={735}
                            y2={y}
                            stroke="rgba(255,255,255,0.06)"
                            strokeDasharray="3 3"
                          />
                          <text
                            x={742}
                            y={y + 4}
                            fill="#A5B2C7"
                            fontSize="10"
                            fontFamily="monospace"
                          >
                            {p >= 100 ? p.toFixed(0) : p.toFixed(2)}
                          </text>
                        </g>
                      );
                    })}

                    {/* Area Fill */}
                    <polygon
                      fill="url(#rwaAreaGrad)"
                      points={`0,195 ${points
                        .map((pt, i) => {
                          const x = (i / Math.max(1, points.length - 1)) * 735;
                          const y =
                            ((chartBounds.maxPrice - pt.price) /
                              (chartBounds.maxPrice - chartBounds.minPrice)) *
                            195;
                          return `${x.toFixed(1)},${y.toFixed(1)}`;
                        })
                        .join(' ')} 735,195`}
                    />

                    {/* Price Line */}
                    <polyline
                      fill="none"
                      stroke={chartColor}
                      strokeWidth="2.2"
                      points={points
                        .map((pt, i) => {
                          const x = (i / Math.max(1, points.length - 1)) * 735;
                          const y =
                            ((chartBounds.maxPrice - pt.price) /
                              (chartBounds.maxPrice - chartBounds.minPrice)) *
                            195;
                          return `${x.toFixed(1)},${y.toFixed(1)}`;
                        })
                        .join(' ')}
                    />

                    {/* Volume Bars */}
                    {points.map((pt, i) => {
                      if (pt.volume === null) return null;
                      const step = 735 / Math.max(1, points.length);
                      const x = i * step;
                      const h = (pt.volume / chartBounds.maxVol) * 38;
                      return (
                        <rect
                          key={pt.ts}
                          x={x}
                          y={242 - h}
                          width={Math.max(1.2, step * 0.7)}
                          height={Math.max(1, h)}
                          fill="rgba(25, 191, 255, 0.25)"
                        />
                      );
                    })}

                    {/* Crosshair & Active Dot */}
                    {hoverIdx !== null && points[hoverIdx] && (
                      <>
                        <line
                          x1={(hoverIdx / Math.max(1, points.length - 1)) * 735}
                          y1={0}
                          x2={(hoverIdx / Math.max(1, points.length - 1)) * 735}
                          y2={242}
                          stroke="rgba(25,191,255,0.55)"
                          strokeDasharray="3 3"
                        />
                        <circle
                          cx={(hoverIdx / Math.max(1, points.length - 1)) * 735}
                          cy={
                            ((chartBounds.maxPrice - points[hoverIdx].price) /
                              (chartBounds.maxPrice - chartBounds.minPrice)) *
                            195
                          }
                          r="4"
                          fill="#19BFFF"
                          stroke="#080D19"
                          strokeWidth="1.5"
                        />
                      </>
                    )}
                  </svg>
                </div>
              )}
            </div>

            {/* Metrics Grid */}
            <dl className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              <div className="glass-subcard rounded-xl px-3 py-2">
                <dt className="text-[11px] text-[#A5B2C7]">Global market cap</dt>
                <dd className="mt-0.5 font-mono text-sm font-semibold text-[#F5F7FB]">
                  {formatCompactUsd(newer?.marketCapUsd)}
                </dd>
              </div>
              <div className="glass-subcard rounded-xl px-3 py-2">
                <dt className="text-[11px] text-[#A5B2C7]">Global 24h volume</dt>
                <dd className="mt-0.5 font-mono text-sm font-semibold text-[#19BFFF]">
                  {formatCompactUsd(newer?.volume24hUsd)}
                </dd>
              </div>
              <div className="glass-subcard rounded-xl px-3 py-2">
                <dt className="text-[11px] text-[#A5B2C7]">Solana pool liquidity</dt>
                <dd className={pool?'mt-0.5 font-mono text-sm text-lime-300':'mt-1 text-xs text-slate-400'}>
                  {pool?poolUsd(pool.reserveUsd):'Liquidity unavailable'}
                </dd>
              </div>
              <div className="glass-subcard rounded-xl px-3 py-2">
                <dt className="text-[11px] text-[#A5B2C7]">24h Range</dt>
                <dd className="mt-0.5 font-mono text-xs font-semibold text-[#F5F7FB]">
                  {newer?.low24hUsd && newer?.high24hUsd && newer.low24hUsd<=newer.high24hUsd
                    ? `${formatPrice(newer.low24hUsd)} – ${formatPrice(newer.high24hUsd)}`
                    : 'Unavailable'}
                </dd>
              </div>
            </dl>

            <div className="mt-4 flex shrink-0 flex-wrap items-center justify-between gap-3 text-xs text-slate-400">
              <div className="min-w-0 flex-1 basis-56 space-y-1">
                {pool&&<p><a className="text-cyan-300 underline" href={'https://solscan.io/account/'+pool.poolAddress} target="_blank" rel="noreferrer">{pool.dex}</a>
                  {' · Pool price '+formatPrice(pool.priceUsd)+' · Pool 24h volume '+poolUsd(pool.volume24hUsd??null)}</p>}
                {reason?<p>Trading unavailable · {reason}</p>:
                  <p>Jupiter preview · {swapAmount} {fromToken} → {asset?.symbol} · {quote?.routeLabel}</p>}
                {result?.key===key&&result.error&&asset&&<button className="text-cyan-300" onClick={()=>refresh(n=>n+1)}>Retry route</button>}
              </div>
              <button
                type="button"
                disabled={isSwapModalOpen}
                onClick={trade}
                className="jupiter-cta rounded-xl px-7 py-2.5 text-sm font-semibold text-white transition disabled:cursor-not-allowed disabled:opacity-50"
              >
                {canInstantTrade ? 'Trade' : 'View in Swap'}
              </button>
            </div>
          </motion.div>
          <AnimatePresence>
            {copiedCa && (
              <motion.div
                initial={{ opacity: 0, y: -8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                role="status"
                aria-live="polite"
                className="pointer-events-none fixed left-1/2 top-5 z-[70] flex -translate-x-1/2 items-center gap-2 rounded-full border border-[#8DC63F]/45 bg-[#0B1220]/95 px-4 py-2 text-xs font-medium text-[#F5F7FB] shadow-lg backdrop-blur-md"
              >
                <Check className="h-3.5 w-3.5 text-[#A8E063]" />
                <span>CA copied to clipboard</span>
                <span className="font-mono text-[#A8E063]">
                  {copiedCa.slice(0, 4)}…{copiedCa.slice(-4)}
                </span>
              </motion.div>
            )}
          </AnimatePresence>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
