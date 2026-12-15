import { reviewIssue as quoteIssue, selected } from '../services/swapAssets';
import { spendable } from '../services/walletBalanceState';
import { pollTransaction } from '../services/transactionStatus';
import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { AlertCircle, CheckCircle2, ExternalLink, Loader2, X } from 'lucide-react';
import {
  fetchSolanaTxStatus,
  prepareBackendJupiterSwap,
  simulateBackendJupiterSwap,
  simulateDevnetSpend,
  simulationProblem,
  submitSignedSolanaTx,
  type BackendJupiterSimulateResponse,
} from '../services/backendApi';
import { signJupiterSwapTransaction } from '../services/solanaWallet';
import { useAfterHoursStore } from '../store/useAfterHoursStore';
import { TokenBadge } from './TokenBadge';

type TxLifecycleState =
  | 'review'
  | 'preparing'
  | 'signing'
  | 'submitting'
  | 'confirming'
  | 'unverified'
  | 'confirmed'
  | 'error';

export function SwapConfirmModal() {
  const isOpen = useAfterHoursStore((s) => s.isSwapModalOpen);
  const setOpen = useAfterHoursStore((s) => s.setSwapModalOpen);
  const setWalletModalOpen = useAfterHoursStore((s) => s.setWalletModalOpen);
  const liveQuote = useAfterHoursStore((s) => s.liveQuote);
  const buy=useAfterHoursStore(selected);
  const quoteProblem = useAfterHoursStore(s => quoteIssue(s, s.liveQuote));
  useEffect(()=>{
    if (!isOpen || !liveQuote?.quotedAt) return;
    const expiry=Date.parse(liveQuote.quotedAt)+30000;
    const timer=window.setTimeout(()=>{
      if (useAfterHoursStore.getState().liveQuote===liveQuote) useAfterHoursStore.setState({});
    },Math.max(0,expiry-Date.now()+5));
    return ()=>window.clearTimeout(timer);
  },[isOpen,liveQuote]);
  const wallet = useAfterHoursStore((s) => s.wallet);
  const solanaNetwork = useAfterHoursStore((s) => s.solanaNetwork);
  const enableMainnetTx = useAfterHoursStore((s) => s.enableMainnetTx);
  const walletProviderId = useAfterHoursStore((s) => s.walletProviderId);
  const refreshWalletBalances = useAfterHoursStore((s) => s.refreshWalletBalances);

  const [status, setStatus] = useState<TxLifecycleState>('review');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const unsigned=useRef<string|null>(null);
  const [networkFeeLamports, setNetworkFeeLamports] = useState<number | null>(null);
  const [txSignature, setTxSignature] = useState<string | null>(null);
  const [confirmationStatus, setConfirmationStatus] = useState<string | null>(null);
  const [simulating, setSimulating] = useState(false);
  const [simResult, setSimResult] = useState<BackendJupiterSimulateResponse | null>(null);
  const [simError, setSimError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') handleClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  });

  const session = useAfterHoursStore((s) => s.walletSession);
  const active = useRef<symbol | null>(null);
  const isCurrent = (id: symbol) => {
    const state = useAfterHoursStore.getState();
    return active.current === id && state.walletSession === session && state.liveQuote === liveQuote;
  };

  useEffect(() => {
    active.current = null;
    setStatus('review');
    setErrorMsg(null);
    unsigned.current=null;
    setNetworkFeeLamports(null);
    setTxSignature(null);
    setConfirmationStatus(null);
    setSimulating(false);
    setSimResult(null);
    setSimError(null);
    return () => { active.current = null; };
  }, [session, liveQuote]);

  const handleClose = () => {
    if (status === 'signing' || status === 'submitting') return;
    if (status === 'confirming' || status === 'unverified' || txSignature) {
      setOpen(false);
      return;
    }
    active.current = null;
    setStatus('review');
    setErrorMsg(null);
    unsigned.current=null;
    setNetworkFeeLamports(null);
    setTxSignature(null);
    setConfirmationStatus(null);
    setSimulating(false);
    setSimResult(null);
    setSimError(null);
    setOpen(false);
  };

  const devnet=solanaNetwork==='devnet';
  const passed=simResult?.network==='devnet' ? simResult.err===null : simResult?.routeVerified;
  const handleSimulate = async () => {
    if (simulating || !liveQuote || !wallet.address || quoteIssue(useAfterHoursStore.getState(), liveQuote)) return;
    if (!liveQuote.rawQuoteResponse) {
      setSimError('Quote payload is missing. Close and refresh quote.');
      return;
    }
    if (active.current) return;
    const id = Symbol();
    active.current = id;
    setSimulating(true);
    setNetworkFeeLamports(null);
    setSimError(null);
    setSimResult(null);
    try {
      const res = devnet
        ? await simulateDevnetSpend(wallet.address, liveQuote.fromToken, String(liveQuote.rawQuoteResponse.inAmount))
        : await simulateBackendJupiterSwap(liveQuote.rawQuoteResponse, wallet.address);
      if (!isCurrent(id)) return;
      const problem = devnet ? null : simulationProblem(res);
      if (problem) {
        setSimError('Simulation unverified. ' + problem);
      } else {
        setNetworkFeeLamports(res.networkFeeLamports??null);
        setSimResult(res);
      }
    } catch (err) {
      if (!isCurrent(id)) return;
      setSimError('Simulation unavailable. ' + (err instanceof Error ? err.message : 'Unable to reach provider.'));
    } finally {
      if (isCurrent(id)) {
        active.current = null;
        setSimulating(false);
      }
    }
  };

  const canFund = () => {
    const state = useAfterHoursStore.getState();
    if (!liveQuote || state.liveQuote !== liveQuote || quoteIssue(state, liveQuote) || state.solanaNetwork !== 'mainnet-beta' || !state.enableMainnetTx) return false;
    if (state.wallet.address !== wallet.address || state.wallet.providerId !== wallet.providerId) return false;
    const balance = spendable(state.wallet, liveQuote.fromToken);
    return balance !== null && balance >= liveQuote.inputAmount;
  };

  const handleExecuteSwap = async () => {
    if (
      active.current ||
      status === 'preparing' ||
      status === 'signing' ||
      status === 'submitting' ||
      status === 'confirming' ||
      !liveQuote
    ) {
      return;
    }

    if (!wallet.connected || !wallet.address || !walletProviderId) {
      setStatus('error');
      setErrorMsg('Please connect Phantom or Solflare before signing.');
      return;
    }

    if (!liveQuote.rawQuoteResponse) {
      setStatus('error');
      setErrorMsg('Quote expired or missing raw payload. Close and refresh quote.');
      return;
    }

    if (!canFund()) return;
    const id = Symbol();
    active.current = id;
    setErrorMsg(null);
    setTxSignature(null);
    let submitting = false;
    try {
      if (!unsigned.current) {
        setStatus('preparing');
        const prepared = await prepareBackendJupiterSwap(liveQuote.rawQuoteResponse,wallet.address);
        if (!isCurrent(id)) return;
        if (!prepared.ok || !prepared.swapTransaction)
          throw new Error(prepared.error || 'Failed to construct Jupiter swap transaction.');
        if (!canFund()) throw new Error('Refresh balance and quote.');
        if (prepared.networkFeeLamports==null) throw new Error('Network fee unavailable.');
        unsigned.current=prepared.swapTransaction;
        setNetworkFeeLamports(prepared.networkFeeLamports);
        setStatus('review');
        return;
      }
      const sol=spendable(useAfterHoursStore.getState().wallet,'SOL');
      if (sol===null || networkFeeLamports===null ||
          sol < networkFeeLamports/1e9 + (liveQuote.fromToken==='SOL'?liveQuote.inputAmount:0))
        throw new Error('Check SOL balance for the transaction fee.');

      // 2. Request explicit user signature in Phantom / Solflare
      setStatus('signing');
      const signedTxBase64 = await signJupiterSwapTransaction(
        walletProviderId,
        unsigned.current,
        wallet.address
      );

      // 3. Submit signed transaction to Solana RPC via backend
      if (!isCurrent(id)) return;
      if (!canFund()) throw new Error(quoteIssue(useAfterHoursStore.getState(), liveQuote) ?? 'Balance needs verification. Transaction was not submitted.');
      submitting = true;
      setStatus('submitting');
      const sent = await submitSignedSolanaTx(signedTxBase64);
      if (!isCurrent(id)) return;
      if (!sent.ok || !sent.signature) throw new Error(sent.error || 'Submission unverified.');
      setTxSignature(sent.signature);
      setStatus('confirming');
      const outcome = await pollTransaction(sent.signature, fetchSolanaTxStatus, 15, () => isCurrent(id));
      if (!isCurrent(id)) return;
      if (outcome === 'failed') {
        setStatus('error');
        setErrorMsg('Transaction failed on-chain.');
      } else if (outcome === 'unverified') {
        setStatus('unverified');
        setErrorMsg('Submitted. Confirmation unverified. Check the signature before retrying.');
      } else {
        setConfirmationStatus(outcome);
        setStatus('confirmed');
        void refreshWalletBalances();
      }
    } catch (err) {
      if (!isCurrent(id)) return;
      setStatus(submitting ? 'unverified' : 'error');
      setErrorMsg(submitting ? 'Submission unverified. Check wallet activity before retrying.' :
        err instanceof Error ? err.message : 'Swap preparation or signing failed.');
    } finally {
      if (isCurrent(id)) active.current = null;
    }
  };

  const rateText =
    liveQuote && liveQuote.inputAmount > 0 && liveQuote.estimatedOutput > 0
      ? `1 ${liveQuote.fromToken} ≈ ${(liveQuote.estimatedOutput / liveQuote.inputAmount).toFixed(
          liveQuote.estimatedOutput / liveQuote.inputAmount < 1 ? 6 : 4
        )} ${liveQuote.toToken}`
      : '--';

  const statusText: Record<TxLifecycleState, string> = {
    review: '',
    unverified: '',
    preparing: 'Constructing Jupiter transaction...',
    signing: `Waiting for ${wallet.providerName || 'wallet'} approval...`,
    submitting: 'Submitting signed transaction to Solana...',
    confirming: 'Confirming transaction on-chain...',
    confirmed: 'Swap confirmed on Solana.',
    error: '',
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-sm"
          onClick={handleClose}
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-labelledby="swap-confirm-title"
            initial={{ opacity: 0, scale: 0.96, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 8 }}
            transition={{ duration: 0.18 }}
            onClick={(e) => e.stopPropagation()}
            className="glass-panel max-h-[90dvh] w-full max-w-md overflow-y-auto rounded-2xl p-5"
          >
            <div className="mb-4 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <h3 id="swap-confirm-title" className="text-base font-semibold text-white">
                  {devnet?'Review Devnet test':'Review Jupiter Swap'}
                </h3>
                <span
                  className={`rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold uppercase ${
                    solanaNetwork === 'devnet'
                      ? 'border-amber-400/40 bg-amber-500/10 text-amber-300'
                      : 'border-emerald-400/40 bg-emerald-500/10 text-emerald-300'
                  }`}
                >
                  {solanaNetwork === 'devnet' ? 'Wallet · Devnet' : 'Mainnet'}
                </span>
              </div>
              <button
                type="button"
                onClick={handleClose}
                aria-label="Close modal"
                className="rounded-lg p-1 text-slate-400 transition hover:bg-white/10 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {!wallet.connected ? (
              <div className="space-y-4">
                <p className="text-sm text-slate-300">
                  Connect your Phantom or Solflare wallet to sign and submit this Jupiter swap.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    setWalletModalOpen(true);
                  }}
                  className="jupiter-cta w-full rounded-xl py-2.5 text-sm font-semibold text-white"
                >
                  Connect Solana Wallet
                </button>
              </div>
            ) : !liveQuote || (quoteProblem && !txSignature && status !== 'submitting') ? (
              <div className="space-y-4">
                <div className="flex items-center gap-2 rounded-xl border border-rose-400/30 bg-rose-500/10 p-3 text-xs text-rose-200">
                  <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
                  {quoteProblem ?? 'Quote unavailable'} · Close and refresh before continuing.
                </div>
                <button
                  type="button"
                  onClick={handleClose}
                  className="w-full rounded-xl border border-white/15 bg-white/5 py-2.5 text-sm font-semibold text-white hover:bg-white/10"
                >
                  Back to Swap
                </button>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="glass-subcard space-y-2.5 rounded-xl p-4 text-sm">
                  <div className="flex items-center justify-between">
                    <span className="text-slate-400">Sell</span>
                    <span className="inline-flex items-center gap-2 font-mono font-semibold text-white">
                      <TokenBadge symbol={liveQuote.fromToken} size="sm" />
                      {liveQuote.inputAmount} {liveQuote.fromToken}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-400">{devnet?'Mainnet estimate':'Estimated Output'}</span>
                    <span className="inline-flex items-center gap-2 font-mono font-semibold text-[#A8E063]">
                      <TokenBadge symbol={liveQuote.toToken} image={buy?.image} size="sm" />
                      {liveQuote.estimatedOutput} {liveQuote.toToken}
                    </span>
                  </div>
                  <div className="space-y-1.5 border-t border-white/10 pt-2.5 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="text-slate-400">Rate</span>
                      <span className="font-mono text-slate-200">{rateText}</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-slate-400">Price Impact</span>
                      <span className="font-mono text-slate-200">{liveQuote.priceImpactPct == null ? 'Unavailable' : liveQuote.priceImpactPct + '%'}</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-slate-400">Max Slippage</span>
                      <span className="font-mono text-slate-200">{liveQuote.slippagePct}%</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-slate-400">{devnet?'Mainnet minimum':'Minimum received'}</span>
                      <span>{liveQuote.minimumOutput} {liveQuote.toToken}</span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-400">{devnet?'Devnet test fee':'Estimated network fee'}</span>
                      <span className="font-mono text-slate-200">
                        {networkFeeLamports !== null
                          ? `${(networkFeeLamports / 1e9).toFixed(9)} SOL`
                          : simResult || simError ? 'Unavailable' : 'Pending'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="shrink-0 text-slate-400">{devnet?'Mainnet route':'Route'}</span>
                      <span className="truncate text-right text-slate-200">{liveQuote.routeLabel}</span>
                    </div>
                  </div>
                </div>

                {solanaNetwork !== 'mainnet-beta' || !enableMainnetTx ? (
                  <div className="space-y-2.5">
                    <button
                      type="button"
                      disabled={simulating}
                      onClick={() => void handleSimulate()}
                      className="jupiter-cta inline-flex w-full items-center justify-center gap-2 rounded-xl py-2.5 text-sm font-semibold text-white transition active:scale-[0.99] disabled:opacity-60"
                    >
                      {simulating && <Loader2 className="h-4 w-4 animate-spin" />}
                      {simulating
                        ? devnet?'Testing on Devnet...':'Simulating Mainnet Route...'
                        : devnet?'Simulate Devnet self-transfer'
                        : 'Simulate Jupiter Swap (Mainnet Dry-Run)'}
                    </button>

                    <p className="text-[11px] text-slate-400">
                      {devnet ? 'Tests your sell amount and fee on Devnet. Jupiter prices are a mainnet preview only. No funds move or tokens are purchased.'
                        : 'Mainnet simulation checks this address on mainnet. No funds move.'}
                    </p>
                    {simError && (
                      <div className="flex items-start gap-2 rounded-xl border border-rose-400/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
                        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
                        <span>{simError}</span>
                      </div>
                    )}

                    {simResult && (
                      <div className="space-y-2 rounded-xl border border-white/10 bg-[#10182A]/85 p-3 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={`inline-flex items-center gap-1.5 font-semibold ${
                              passed ? 'text-[#A8E063]' : 'text-amber-300'
                            }`}
                          >
                            {passed ? <CheckCircle2 className="h-3.5 w-3.5" /> : <AlertCircle className="h-3.5 w-3.5" />}
                            {devnet ? (passed?'Devnet self-transfer simulated':'Devnet test failed') :
                              (passed?'Mainnet simulation successful':'Mainnet simulation failed')}
                          </span>
                          {simResult.unitsConsumed !== null && simResult.unitsConsumed !== undefined && (
                            <span className="font-mono text-[10.5px] text-slate-400">
                              {simResult.unitsConsumed.toLocaleString()} CU
                            </span>
                          )}
                        </div>

                        {!passed && simResult.err != null && (
                          <p className="text-[11px] text-amber-200/90">
                            {devnet ? 'Devnet rejected the test. Check your test balance and refresh.' :
                              simResult.err === 'InvalidAccountForFee' ? 'Solana rejected this fee payer. Select a standard mainnet wallet.' :
                              simResult.err === 'AccountNotFound' ? 'Account not found on mainnet. Devnet balances do not apply.' :
                              simResult.err === 'InsufficientFundsForFee' || simResult.err === 'InsufficientFunds'
                              ? 'Insufficient funds'
                              : JSON.stringify(simResult.err)}
                          </p>
                        )}

                        {Array.isArray(simResult.logs) && simResult.logs.length > 0 && (
                          <details className="text-[10.5px] text-slate-400">
                            <summary className="cursor-pointer font-medium text-slate-300 hover:text-white">
                              Jupiter Program Logs ({simResult.logs.length})
                            </summary>
                            <pre className="custom-scrollbar mt-1.5 max-h-28 overflow-auto rounded-lg bg-slate-950/70 p-2 font-mono text-[10px] leading-relaxed text-slate-300">
                              {simResult.logs.join('\n')}
                            </pre>
                          </details>
                        )}
                      </div>
                    )}

                    {!devnet && <a
                      href={liveQuote.jupiterUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-white/15 bg-white/5 py-2 text-xs font-semibold text-slate-200 transition hover:border-white/25 hover:bg-white/10"
                    >
                      Open Route on Jupiter (jup.ag)
                      <ExternalLink className="h-3.5 w-3.5" />
                    </a>}
                  </div>
                ) : (
                  status === 'review' && (
                    <button
                      type="button"
                      disabled={!canFund()}
                      onClick={() => void handleExecuteSwap()}
                      className="jupiter-cta w-full rounded-xl py-2.5 text-sm font-semibold text-white transition active:scale-[0.99]"
                    >
                      {canFund() ? (networkFeeLamports===null?'Review network fee':`Approve & Sign in ${wallet.providerName}`) : 'Refresh balance before signing'}
                    </button>
                  )
                )}

                {(status === 'preparing' ||
                  status === 'signing' ||
                  status === 'submitting' ||
                  status === 'confirming') && (
                  <div className="flex items-center justify-center gap-2 rounded-xl border border-white/10 bg-white/[0.05] py-2.5 text-sm text-slate-200">
                    <Loader2 className="h-4 w-4 animate-spin text-[#19BFFF]" />
                    <span>{statusText[status]}</span>
                  </div>
                )}

                {status === 'unverified' && (
                  <p className="text-xs text-amber-200">{errorMsg}</p>
                )}
                {txSignature && status !== 'confirmed' && (
                  <a className="block break-all font-mono text-xs text-slate-300 underline"
                    href={`https://solscan.io/tx/${encodeURIComponent(txSignature)}`} target="_blank" rel="noreferrer">
                    {txSignature}
                  </a>
                )}
                {status === 'error' && (
                  <div className="space-y-2.5">
                    <div className="flex items-start gap-2 rounded-xl border border-rose-400/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
                      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
                      <span>{errorMsg}</span>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        disabled={!canFund()}
                        onClick={() => void handleExecuteSwap()}
                        className="rounded-xl border border-white/15 bg-white/5 py-2.5 text-xs font-semibold text-white hover:bg-white/10"
                      >
                        Retry
                      </button>
                      <a
                        href={liveQuote.jupiterUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="jupiter-cta inline-flex items-center justify-center gap-1.5 rounded-xl py-2.5 text-xs font-semibold text-white"
                      >
                        Open jup.ag
                        <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                    </div>
                  </div>
                )}

                {status === 'confirmed' && txSignature && (
                  <div className="space-y-2.5">
                    <div className="flex items-start gap-2 rounded-xl border border-emerald-400/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200">
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                      <div className="min-w-0">
                        <p className="font-semibold">
                          Swap {confirmationStatus || 'confirmed'} on Solana
                        </p>
                        <p className="mt-0.5 truncate font-mono text-[11px] text-emerald-300/80">
                          {txSignature}
                        </p>
                      </div>
                    </div>
                    <a
                      href={`https://solscan.io/tx/${encodeURIComponent(txSignature)}`}
                      target="_blank"
                      rel="noreferrer"
                      className="jupiter-cta inline-flex w-full items-center justify-center gap-2 rounded-xl py-2.5 text-sm font-semibold text-white"
                    >
                      View on Solscan
                      <ExternalLink className="h-4 w-4" />
                    </a>
                  </div>
                )}
              </div>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
