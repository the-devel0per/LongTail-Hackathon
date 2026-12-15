import { SELL, requestKey, selectionIssue as pairIssue, reviewIssue as quoteIssue, selected } from '../services/swapAssets';
import {useSwapAssetSync} from '../hooks/useSwapAssetSync';
import {INITIAL_MARKETS} from '../data/mockData';
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertCircle,
  ArrowUpDown,
  Loader2,
  RefreshCw,
  Settings2,
  Wallet,
} from 'lucide-react';
import { balanceStatus, spendable } from '../services/walletBalanceState';
import { fetchBackendJupiterQuote } from '../services/backendApi';
import { useAfterHoursStore } from '../store/useAfterHoursStore';
import { TokenSelector } from './TokenSelector';

const QUICK_PCTS = [
  { label: '25%', value: 25 },
  { label: '50%', value: 50 },
  { label: '75%', value: 75 },
  { label: 'MAX', value: 100 },
] as const;

const SLIPPAGE_PRESETS = [
  { label: '0.1%', bps: 10 },
  { label: '0.5%', bps: 50 },
  { label: '1.0%', bps: 100 },
] as const;



const DevnetTrading=lazy(()=>import('./DevnetTrading'));
export function SwapPanel() {
  const [trading,setTrading]=useState(false);
  const phantom=useAfterHoursStore(s=>s.walletProviderId==='phantom');
  useSwapAssetSync();
  const equities=useAfterHoursStore(s=>s.equities);
  const ranking=useAfterHoursStore(s=>s.ranking);
  const toAsset=useAfterHoursStore(selected);
  const selectedBuyAsset=useAfterHoursStore(s=>s.selectedBuyAsset);
  const selectedBuyKey=selectedBuyAsset&&!toAsset?`rwa:${selectedBuyAsset.id}`:'';
  const buyOptions=useMemo(()=>{
    const base:Record<string,{symbol:string;name:string;category:string;solanaMint:string|null;image?:string;priceUsd?:number|null;change24hPct?:number|null;unsupported?:boolean}>=
      Object.fromEntries(equities.map(a=>[a.key,{...a,category:'Equity'}]));
    if (selectedBuyAsset && selectedBuyKey) {
      base[selectedBuyKey] = {
        symbol: selectedBuyAsset.symbol,
        name: selectedBuyAsset.name,
        category: selectedBuyAsset.category,
        solanaMint: selectedBuyAsset.solanaMint,
        image: selectedBuyAsset.image ?? undefined,
        priceUsd: selectedBuyAsset.priceUsd,
        unsupported: !selectedBuyAsset.solanaMint,
      };
    }
    return base;
  },[equities,selectedBuyAsset,selectedBuyKey]);
  const markets = useAfterHoursStore((s) => s.markets);
  const fromToken = useAfterHoursStore((s) => s.fromToken);
  const toToken = useAfterHoursStore((s) => s.toToken);
  const swapAmount = useAfterHoursStore((s) => s.swapAmount);
  const slippageBps = useAfterHoursStore((s) => s.slippageBps);
  const issue = useAfterHoursStore(pairIssue);
  const reviewOpen = useAfterHoursStore(s => s.isSwapModalOpen);
  const liveQuote = useAfterHoursStore(s => quoteIssue(s, s.liveQuote) ? null : s.liveQuote);
  const recommendationTitle = useAfterHoursStore((s) => s.recommendationTitle);
  const wallet = useAfterHoursStore(s=>s.wallet);
  const tradeRevision=useAfterHoursStore(s=>s.tradeRevision);
  const session=useAfterHoursStore(s=>s.walletSession);
  const devnet=useAfterHoursStore(s=>s.solanaNetwork==='devnet');
  const networkLabel=devnet?'Devnet':'Mainnet';
  const balanceIsCurrent=()=>{
    const state=useAfterHoursStore.getState();
    return state.walletSession===session && state.wallet.address===wallet.address &&
      spendable(state.wallet,fromToken)===availableBalance;
  };

  const setFromToken = useAfterHoursStore((s) => s.setFromToken);
  const setToToken = useAfterHoursStore((s) => s.setToToken);

  const setSwapAmount = useAfterHoursStore((s) => s.setSwapAmount);
  const setSlippageBps = useAfterHoursStore((s) => s.setSlippageBps);
  const setLiveQuote = useAfterHoursStore((s) => s.setLiveQuote);
  const setSwapModalOpen = useAfterHoursStore((s) => s.setSwapModalOpen);
  const setWalletModalOpen = useAfterHoursStore((s) => s.setWalletModalOpen);


  const [settingsOpen, setSettingsOpen] = useState(false);
  const [customSlippage, setCustomSlippage] = useState('');
  const [invertRate, setInvertRate] = useState(false);


  const notice=useAfterHoursStore(s=>s.quoteNotice);
  const key=requestKey({fromToken,toToken,swapAmount,slippageBps});
  const isQuoting=notice?.key===key && notice.state==='pending';
  const quoteError=notice?.key===key ? notice.message : null;
  const [quoteRefreshNonce, setQuoteRefreshNonce] = useState(0);

  const settingsRef = useRef<HTMLDivElement>(null);

  const fromAsset = markets[fromToken];

  const availableBalance = spendable(wallet, fromToken);
  const balanceState = balanceStatus(wallet, fromToken);

  const parsedAmount = useMemo(() => {
    if (!swapAmount.trim()) return 0;
    const n = Number(swapAmount);
    return Number.isFinite(n) && n > 0 ? n : 0;
  }, [swapAmount]);

  const insufficientBalance = availableBalance !== null && parsedAmount > availableBalance;

  useEffect(() => {
    if (!settingsOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (settingsRef.current && !settingsRef.current.contains(e.target as Node)) {
        setSettingsOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSettingsOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [settingsOpen]);

  useEffect(() => {
    // The modal guards the reviewed quote itself. Keep its transaction state intact
    // if a background registry refresh fails while confirmation is in progress.
    if (reviewOpen) return;
    if (parsedAmount <= 0 || !toToken || issue) {
      setLiveQuote(null,null);
      return;
    }

    setLiveQuote(null,{key,state:'pending'});
    const controller = new AbortController();

    const timer = window.setTimeout(async () => {
      try {
        const res = await fetchBackendJupiterQuote(
          INITIAL_MARKETS[fromToken].solanaMint!,
          toToken,
          parsedAmount,
          slippageBps,
          controller.signal
        );
        if (controller.signal.aborted) return;

        if (!res.ok || !res.quote) {
          const state=res.errorCode==='NO_LIQUIDITY'?'low-depth':
            res.errorCode==='NO_ROUTE_FOUND'?'no-route':
            /identity mismatch|mint mismatch/i.test(res.error??'')?'mismatch':'failed';
          setLiveQuote(null,{key,state,message:res.error || 'Unable to fetch live Jupiter quote'});
          return;
        }

        const quote = {
          assetKey: res.quote.assetKey,
          minimumOutput: res.quote.minimumOutput,
          fromToken: res.quote.fromToken,
          toToken: res.quote.toToken,
          inputMint: res.quote.inputMint,
          outputMint: res.quote.outputMint,
          inputAmount: res.quote.inputAmount,
          estimatedOutput: res.quote.estimatedOutput,
          slippagePct: res.quote.slippagePct,
          priceImpactPct: res.quote.priceImpactPct,
          routeLabel: res.quote.routeLabel,
          jupiterUrl: res.quote.jupiterUrl,
          rawQuoteResponse: res.quote.rawQuoteResponse,
          source: 'jupiter-live' as const,
          quotedAt: res.quote.quotedAt,
        };
        const mismatch = quoteIssue(useAfterHoursStore.getState(), quote);
        setLiveQuote(mismatch ? null : quote, mismatch ?
          {key,state:mismatch==='Identity mismatch'?'mismatch':'failed',message:mismatch}:null);
      } catch (err) {
        if (!controller.signal.aborted) setLiveQuote(null,{key,state:'failed',
          message:err instanceof Error ? err.message : 'Jupiter quote service unavailable'});
      }
    }, 320);

    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [key, fromToken, toToken, parsedAmount, slippageBps, issue, reviewOpen, tradeRevision, quoteRefreshNonce, setLiveQuote]);

  const handleAmountChange = (raw: string) => {
    const cleaned = raw.replace(/,/g, '');
    if (cleaned === '' || /^\d*\.?\d*$/.test(cleaned)) {
      setSwapAmount(cleaned);
    }
  };

  const handleQuickPct = (pct: number) => {
    if (availableBalance === null || availableBalance <= 0 ||
      !balanceIsCurrent()) return;
    const raw = (availableBalance * pct) / 100;
    const formatted = pct === 100 ? String(availableBalance) : String(Number(raw.toFixed(6)));
    setSwapAmount(formatted);
  };

  useEffect(()=>{
    if (!liveQuote?.quotedAt || reviewOpen) return;
    const timer=window.setTimeout(()=>setQuoteRefreshNonce(n=>n+1),
      Math.max(0,Date.parse(liveQuote.quotedAt)+25000-Date.now()));
    return ()=>window.clearTimeout(timer);
  },[liveQuote,reviewOpen]);

  const handleCustomSlippage = (val: string) => {
    if (val === '' || /^\d*\.?\d*$/.test(val)) {
      setCustomSlippage(val);
      const pct = Number(val);
      if (Number.isFinite(pct) && pct >= 0.01 && pct <= 50) {
        setSlippageBps(Math.round(pct * 100));
      }
    }
  };

  const sellUsd = fromAsset.priceUsd !== null && fromAsset.priceUsd > 0 && parsedAmount > 0 ? parsedAmount * fromAsset.priceUsd : null;
  const buyUsd =
    toAsset && toAsset.priceUsd !== null && toAsset.priceUsd > 0 && liveQuote && liveQuote.estimatedOutput > 0
      ? liveQuote.estimatedOutput * toAsset.priceUsd
      : null;

  const rateText = useMemo(() => {
    if (!liveQuote || liveQuote.inputAmount <= 0 || liveQuote.estimatedOutput <= 0) return null;
    if (invertRate) {
      const rate = liveQuote.inputAmount / liveQuote.estimatedOutput;
      return `1 ${liveQuote.toToken} ≈ ${rate.toFixed(rate < 1 ? 6 : 4)} ${liveQuote.fromToken}`;
    }
    const rate = liveQuote.estimatedOutput / liveQuote.inputAmount;
    return `1 ${liveQuote.fromToken} ≈ ${rate.toFixed(rate < 1 ? 6 : 4)} ${liveQuote.toToken}`;
  }, [liveQuote, invertRate]);

  const priceImpactTone =
    liveQuote?.priceImpactPct == null
      ? 'text-[#A5B2C7]'
      : liveQuote.priceImpactPct >= 3
        ? 'text-[#F16D75]'
        : liveQuote.priceImpactPct >= 1
          ? 'text-amber-300'
          : 'text-[#A8E063]';

  const dryRunOnly = useAfterHoursStore(s=>s.solanaNetwork!=='mainnet-beta'||!s.enableMainnetTx);
  const fundingIssue=devnet && wallet.connected && fromToken==='USDT' ? 'USDT has no verified Devnet mint. Choose SOL or Devnet USDC.' :
    wallet.connected && fromToken==='SOL' && parsedAmount>0 && parsedAmount===availableBalance ?
      'Reduce the amount to leave SOL for fees.' : null;
  const canReviewSwap =
    wallet.connected &&
    parsedAmount > 0 &&
    !fundingIssue && availableBalance !== null && !insufficientBalance &&
    !isQuoting &&
    Boolean(liveQuote) &&
    !quoteError;

  const ctaLabel = selectedBuyAsset && !toAsset ? 'Trading Unavailable' : issue ? 'Swaps disabled' : !wallet.connected
    ? 'Connect Wallet to Swap'
    : parsedAmount <= 0
      ? 'Enter Sell Amount'
        : fundingIssue ? 'Check '+networkLabel+' balance'
        : availableBalance === null
          ? `${fromToken} balance · ${balanceState}`
        : insufficientBalance
          ? `Insufficient ${fromToken} Balance`
          : isQuoting
            ? 'Fetching Jupiter Quote...'
            : quoteError || !liveQuote
              ? 'Quote Unavailable'
              : devnet ? 'Review Devnet test' : dryRunOnly ? 'Review mainnet dry run'
              : `Review ${fromToken} → ${toAsset?.symbol} Swap`;

  return (
    <section
      aria-label="AfterHours Jupiter Swap" id="swap-panel" tabIndex={-1}
      className="glass-panel flex min-h-0 flex-col justify-start gap-3 rounded-2xl p-4 lg:p-[18px]"
    >
      {trading&&devnet&&phantom&&wallet.connected&&wallet.address&&
        <Suspense fallback={<span>Loading Devnet…</span>}>
          <DevnetTrading key={session} address={wallet.address} close={()=>setTrading(false)}/>
        </Suspense>}
      {/* Header: Mode Tabs + Settings */}
      <div className="flex shrink-0 items-center justify-between gap-2">
        <div className="flex items-center gap-1 rounded-xl border border-white/[0.08] bg-[#10182A]/80 p-1">
          <button
            type="button"
            aria-pressed="true"
            className="rounded-lg bg-[#1B263B] px-3 py-1 text-xs font-semibold text-[#F5F7FB] shadow-sm ring-1 ring-[#8DC63F]/35 transition"
          >
            Market
          </button>
          <button
            type="button"
            disabled
            aria-disabled="true"
            title="Limit orders are not enabled yet"
            className="inline-flex cursor-not-allowed items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium text-[#A5B2C7]/55"
          >
            Limit
            <span className="rounded bg-white/[0.06] px-1 py-0.5 text-[9px] uppercase tracking-wider text-[#A5B2C7]/60">
              Soon
            </span>
          </button>
          {devnet&&wallet.connected&&phantom?<button type="button"
            className="rounded-lg border border-amber-300/30 bg-amber-300/10 px-2 py-1 text-xs font-medium text-amber-200"
            onClick={()=>setTrading(true)}>Devnet trading</button>:<button
            type="button"
            disabled
            aria-disabled="true"
            title="DCA is not enabled yet"
            className="inline-flex cursor-not-allowed items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium text-[#A5B2C7]/55"
          >
            DCA
            <span className="rounded bg-white/[0.06] px-1 py-0.5 text-[9px] uppercase tracking-wider text-[#A5B2C7]/60">
              Soon
            </span>
          </button>}
        </div>

        <div className="flex items-center gap-2">
          <span
            title={`AI Desk Strategy: ${recommendationTitle}`}
            className="hidden rounded-full border border-[#8DC63F]/25 bg-[#8DC63F]/10 px-2.5 py-0.5 text-[11px] font-medium text-[#A8E063] sm:inline-flex"
          >
            {recommendationTitle}
          </span>

          <div ref={settingsRef} className="relative">
            <button
              type="button"
              onClick={() => setSettingsOpen((prev) => !prev)}
              aria-label="Swap slippage settings"
              aria-expanded={settingsOpen}
              className={`inline-flex h-10 items-center gap-1.5 rounded-xl border px-2.5 text-xs font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#19BFFF]/60 sm:h-8 ${
                settingsOpen
                  ? 'border-[#19BFFF]/50 bg-[#1B263B] text-[#19BFFF]'
                  : 'border-white/10 bg-[#10182A]/75 text-[#A5B2C7] hover:border-[#8DC63F]/45 hover:text-[#F5F7FB]'
              }`}
            >
              <Settings2 className="h-3.5 w-3.5" />
              <span className="font-mono text-[11px]">{(slippageBps / 100).toFixed(2)}%</span>
            </button>

            <AnimatePresence>
              {settingsOpen && (
                <motion.div
                  initial={{ opacity: 0, y: 6, scale: 0.97 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 4, scale: 0.97 }}
                  transition={{ duration: 0.14 }}
                  className="absolute right-0 top-full z-40 mt-2 w-64 rounded-xl border border-white/12 bg-[#10182A]/95 p-3 shadow-2xl backdrop-blur-xl"
                >
                  <div className="mb-2 flex items-center justify-between">
                    <span className="text-xs font-semibold text-[#F5F7FB]">Max Slippage</span>
                    <span className="font-mono text-[11px] text-[#A8E063]">
                      {(slippageBps / 100).toFixed(2)}%
                    </span>
                  </div>
                  <div className="grid grid-cols-4 gap-1.5">
                    {SLIPPAGE_PRESETS.map((preset) => {
                      const active = slippageBps === preset.bps && customSlippage === '';
                      return (
                        <button
                          key={preset.bps}
                          type="button"
                          onClick={() => {
                            setCustomSlippage('');
                            setSlippageBps(preset.bps);
                          }}
                          className={`rounded-lg border py-1.5 text-[11px] font-semibold transition ${
                            active
                              ? 'border-[#8DC63F]/60 bg-[#8DC63F]/15 text-[#A8E063]'
                              : 'border-white/10 bg-[#151F32] text-[#A5B2C7] hover:border-white/20 hover:text-white'
                          }`}
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                    <input
                      type="text"
                      inputMode="decimal"
                      value={customSlippage}
                      onChange={(e) => handleCustomSlippage(e.target.value)}
                      placeholder="Custom"
                      aria-label="Custom slippage percentage"
                      className="rounded-lg border border-white/10 bg-[#151F32] px-2 py-1.5 text-center font-mono text-[11px] text-[#F5F7FB] placeholder-[#A5B2C7]/60 outline-none focus:border-[#19BFFF]/60"
                    />
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>
      </div>

      {/* Sell & Buy Stack */}
      <div className="flex flex-col">
        {/* SELL PANEL */}
        <div
          className={`glass-subcard rounded-xl px-3.5 py-3 transition focus-within:border-[#9945FF]/55 focus-within:ring-1 focus-within:ring-[#9945FF]/30 ${
            insufficientBalance ? 'border-[#F16D75]/60' : 'hover:border-white/15'
          }`}
        >
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-medium text-[#A5B2C7]">Sell</span>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => (wallet.connected ? handleQuickPct(100) : setWalletModalOpen(true))}
                className="inline-flex items-center gap-1 text-[11px] text-[#A5B2C7] transition hover:text-[#F5F7FB]"
              >
                <Wallet className="h-3 w-3 text-[#19BFFF]" />
                <span>
                  {wallet.connected
                    ? availableBalance === null ? `${fromToken} · ${networkLabel} ${balanceState}`
                      : `${availableBalance.toLocaleString(undefined, { maximumFractionDigits: 9 })} ${fromToken} · ${networkLabel}`
                    : 'Connect wallet'}
                </span>
              </button>

              <div className="flex items-center gap-1">
                {QUICK_PCTS.map((item) => (
                  <button
                    key={item.label}
                    type="button"
                    disabled={availableBalance === null || availableBalance <= 0}
                    onClick={() => handleQuickPct(item.value)}
                    className="min-h-[34px] rounded-md border border-white/10 bg-[#10182A]/80 px-2 py-1 text-[10px] font-semibold text-[#A5B2C7] transition hover:border-[#8DC63F]/50 hover:bg-[#8DC63F]/10 hover:text-[#A8E063] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#8DC63F]/60 disabled:cursor-not-allowed disabled:opacity-40 sm:min-h-0 sm:px-1.5 sm:py-0.5"
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="flex items-center justify-between gap-3">
            <TokenSelector
              label="Sell token selector"
              selectedSymbol={fromToken}
              markets={{...markets,...Object.fromEntries(SELL.map(sym=>[sym,{...INITIAL_MARKETS[sym],
                balanceLabel:wallet.connected ? String(spendable(wallet,sym)??balanceStatus(wallet,sym)) : 'Connect wallet'}]))}}
              tokens={SELL}
              onSelect={sym=>setFromToken(sym)}
            />

            <div className="min-w-0 flex-1 text-right">
              <input
                type="text"
                inputMode="decimal"
                aria-label="Sell amount"
                value={swapAmount}
                onChange={(e) => handleAmountChange(e.target.value)}
                placeholder="0.00"
                className={`w-full bg-transparent text-right font-mono text-xl font-semibold tabular-nums outline-none placeholder:text-[#A5B2C7]/40 sm:text-2xl ${
                  insufficientBalance ? 'text-[#F16D75]' : 'text-[#F5F7FB]'
                }`}
              />
              <p className="mt-0.5 font-mono text-[11px] text-[#A5B2C7]">
                {sellUsd !== null
                  ? `≈ $${sellUsd.toLocaleString(undefined, { maximumFractionDigits: 2 })}`
                  : 'Enter amount'}
              </p>
            </div>
          </div>

          {fundingIssue && <p role="status" className="mt-2 text-[11px] text-amber-200">{fundingIssue}</p>}
          {!fundingIssue && insufficientBalance && (
            <p className="mt-2 flex items-center gap-1.5 text-[11px] font-medium text-[#F16D75]">
              <AlertCircle className="h-3.5 w-3.5 shrink-0" />
              Insufficient {networkLabel} {fromToken} balance ({availableBalance} available)
            </p>
          )}
        </div>

        {/* DIRECTION SWITCH */}
        <div className="relative z-10 -my-3 flex justify-center">
          <motion.button
            type="button"
            disabled
            title="Sell and Buy support different asset types"
            aria-label="Switch sell and buy tokens"
            whileTap={{ scale: 0.92 }}
            className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-white/15 bg-[#151F32] text-[#F5F7FB] shadow-lg transition hover:border-[#19BFFF]/60 hover:text-[#19BFFF] hover:shadow-[0_0_16px_-4px_rgba(25,191,255,0.45)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#9945FF]/60"
          >
            <motion.span
              
              transition={{ type: 'spring', stiffness: 260, damping: 22 }}
              className="inline-flex"
            >
              <ArrowUpDown className="h-4 w-4" />
            </motion.span>
          </motion.button>
        </div>

        {/* BUY PANEL */}
        <div className="glass-subcard rounded-xl px-3.5 py-3 transition hover:border-white/15">
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-[#A5B2C7]">{devnet?'Buy · Mainnet preview':'Buy'}</span>
            {selectedBuyAsset && !toAsset && (
              <span className="rounded border border-amber-400/30 bg-amber-400/10 px-2 py-0.5 text-[10px] font-medium text-amber-200">
                {selectedBuyAsset.solanaMint
                  ? 'Solana · Route unavailable'
                  : selectedBuyAsset.contractNetwork
                    ? `${selectedBuyAsset.contractNetwork} · Not on Solana`
                    : 'Network unverified'}
              </span>
            )}
          </div>

          <div className="flex items-center justify-between gap-3">
            <TokenSelector
              label="Buy token selector"
              selectedSymbol={toToken || selectedBuyKey}
              markets={buyOptions}
              tokens={equities.map(a=>a.key)}
              onSelect={(sym) => {
                if (sym!==toToken) setToToken(sym);
              }}
            />

            <div className="min-w-0 flex-1 text-right">
              {isQuoting ? (
                <div className="ml-auto flex flex-col items-end gap-1.5">
                  <div className="h-7 w-28 animate-pulse rounded-md bg-white/10" />
                  <div className="h-3 w-16 animate-pulse rounded bg-white/[0.06]" />
                </div>
              ) : (
                <>
                  <div
                    aria-label="Estimated output amount"
                    className={`truncate font-mono text-xl font-semibold tabular-nums sm:text-2xl ${
                      liveQuote ? 'text-[#A8E063]' : 'text-[#A5B2C7]/55'
                    }`}
                  >
                    {liveQuote
                      ? liveQuote.estimatedOutput.toLocaleString(undefined, {
                          maximumFractionDigits: 6,
                        })
                      : '—'}
                  </div>
                  <p className="mt-0.5 font-mono text-[11px] text-[#A5B2C7]">
                    {buyUsd !== null
                      ? `≈ $${buyUsd.toLocaleString(undefined, { maximumFractionDigits: 2 })}`
                      : liveQuote
                        ? 'Jupiter live quote'
                        : 'Est. output'}
                  </p>
                </>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* QUOTE DETAILS */}
      <div className="flex shrink-0 flex-col gap-2.5">
        {ranking==='partial' && !issue && !selectedBuyAsset && <p className="text-xs text-amber-200">Partial market coverage</p>}
        {selectedBuyAsset && !toAsset ? (
          <div role="status" className="rounded-xl border border-amber-400/25 bg-amber-400/10 px-3 py-2 text-xs text-amber-200">
            <p className="font-semibold">Trading unavailable</p>
            <p className="mt-0.5 text-[11px] text-amber-200/85">{selectedBuyAsset.reason}</p>
          </div>
        ) : issue ? <p role="status" className="text-xs text-amber-200">{issue}</p> : null}
        {parsedAmount > 0 && !issue && (
          <div className="rounded-xl border border-white/[0.08] bg-[#10182A]/70 px-3 py-2 text-[11.5px]">
            {isQuoting ? (
              <div className="flex items-center justify-between text-[#A5B2C7]">
                <span className="inline-flex items-center gap-1.5">
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[#19BFFF]" />
                  Fetching live Jupiter route...
                </span>
                <div className="h-3 w-20 animate-pulse rounded bg-white/10" />
              </div>
            ) : quoteError ? (
              <div className="flex items-center justify-between gap-2 text-[#F16D75]">
                <span className="inline-flex items-center gap-1.5 truncate">
                  <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">{quoteError}</span>
                </span>
                <button
                  type="button"
                  onClick={() => setQuoteRefreshNonce((n) => n + 1)}
                  className="inline-flex shrink-0 items-center gap-1 rounded-md border border-white/10 px-2 py-0.5 text-[10px] font-semibold text-[#F5F7FB] hover:border-[#19BFFF]/50"
                >
                  <RefreshCw className="h-2.5 w-2.5" />
                  Retry
                </button>
              </div>
            ) : liveQuote ? (
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#A5B2C7]">Rate</span>
                  <button
                    type="button"
                    onClick={() => setInvertRate((prev) => !prev)}
                    className="font-mono font-medium text-[#F5F7FB] transition hover:text-[#19BFFF]"
                    title="Click to invert rate"
                  >
                    {rateText}
                  </button>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[11px]">
                  <span className="text-[#A5B2C7]">
                    Impact: <span className={`font-mono font-medium ${priceImpactTone}`}>{liveQuote.priceImpactPct == null ? 'Unavailable' : liveQuote.priceImpactPct + '%'}</span>
                  </span>
                  <span className="text-[#A5B2C7]">
                    Slippage: <span className="font-mono text-[#F5F7FB]">{liveQuote.slippagePct}%</span>
                  </span>
                  <span className="text-[#A5B2C7]">
                    {devnet?'Test fee':'Net Fee'}: <span className="font-mono text-[#F5F7FB]">At review</span>
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 border-t border-white/[0.06] pt-1 text-[11px]">
                  <span className="truncate text-[#A5B2C7]">{liveQuote.routeLabel}</span>
                  <span className="shrink-0 rounded bg-[#14F195]/10 px-1.5 py-0.5 text-[10px] font-semibold text-[#14F195]">
                    Jupiter quote
                  </span>
                </div>
              </div>
            ) : null}
          </div>
        )}

        <button
          type="button"
          disabled={Boolean(issue) || (wallet.connected && !canReviewSwap)}
          onClick={() => {
            if (!wallet.connected) {
              setWalletModalOpen(true);
              return;
            }
            if (canReviewSwap && !quoteIssue(useAfterHoursStore.getState(), liveQuote) && balanceIsCurrent()) {
              setSwapModalOpen(true);
            }
          }}
          className="jupiter-cta inline-flex h-[44px] w-full cursor-pointer items-center justify-center gap-2 rounded-xl text-sm font-semibold text-white transition active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#19BFFF]/70 disabled:cursor-not-allowed disabled:opacity-45 disabled:shadow-none"
        >
          {isQuoting && <Loader2 className="h-4 w-4 animate-spin" />}
          {ctaLabel}
        </button>
      </div>
    </section>
  );
}
