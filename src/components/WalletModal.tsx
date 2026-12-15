import { balanceStatus } from '../services/walletBalanceState';
import { pollTransaction } from '../services/transactionStatus';
import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertCircle,
  Check,
  Copy,
  ExternalLink,
  Loader2,
  LogOut,
  RefreshCw,
  Wallet,
  X,
} from 'lucide-react';
import {
  fetchSolanaLatestBlockhash,
  fetchSolanaTxStatus,
  submitSignedSolanaTx,
} from '../services/backendApi';
import {
  detectInstalledWallets,
  signDevnetTestTransaction,
} from '../services/solanaWallet';
import { useAfterHoursStore } from '../store/useAfterHoursStore';
import type { TokenSymbol } from '../types/market';
import { TokenBadge } from './TokenBadge';

const DISPLAY_BALANCES: TokenSymbol[] = ['SOL', 'USDC', 'USDT', 'NVDAx', 'TSLAx', 'PAXG'];

export function WalletModal() {
  const isOpen = useAfterHoursStore((s) => s.isWalletModalOpen);
  const setOpen = useAfterHoursStore((s) => s.setWalletModalOpen);
  const wallet = useAfterHoursStore((s) => s.wallet);
  const solanaNetwork = useAfterHoursStore((s) => s.solanaNetwork);
  const walletProviderId = useAfterHoursStore((s) => s.walletProviderId);
  const walletConnecting = useAfterHoursStore((s) => s.walletConnecting);
  const walletBalancesLoading = useAfterHoursStore((s) => s.walletBalancesLoading);
  const walletError = useAfterHoursStore((s) => s.walletError);
  const walletBalancesFetchedAt = useAfterHoursStore((s) => s.walletBalancesFetchedAt);
  const markets = useAfterHoursStore((s) => s.markets);

  const connectWallet = useAfterHoursStore((s) => s.connectWallet);
  const disconnectWallet = useAfterHoursStore((s) => s.disconnectWallet);
  const refreshWalletBalances = useAfterHoursStore((s) => s.refreshWalletBalances);

  const [copied, setCopied] = useState(false);
  const [devnetTxState, setDevnetTxState] = useState<'idle' | 'signing' | 'confirming' | 'confirmed' | 'finalized' | 'unverified' | 'error'>('idle');
  const [devnetTxSig, setDevnetTxSig] = useState<string | null>(null);
  const [devnetTxErr, setDevnetTxErr] = useState<string | null>(null);

  const busy = useRef(false);
  const session = useAfterHoursStore((s) => s.walletSession);
  useEffect(() => {
    busy.current = false;
    setDevnetTxState('idle');
    setDevnetTxSig(null);
    setDevnetTxErr(null);
  }, [session]);

  const handleDevnetTestTx = async () => {
    if (busy.current || !wallet.connected || !wallet.address || !walletProviderId || solanaNetwork !== 'devnet') return;
    const current = () => useAfterHoursStore.getState().walletSession === session;
    busy.current = true;
    setDevnetTxState('signing');
    setDevnetTxErr(null);
    setDevnetTxSig(null);
    let submitting = false;
    try {
      const bh = await fetchSolanaLatestBlockhash();
      if (!current() || !useAfterHoursStore.getState().isWalletModalOpen) {
        if (current()) setDevnetTxState('idle');
        return;
      }
      if (!bh.ok || !bh.blockhash || bh.network !== 'devnet') throw new Error('Devnet blockhash unavailable.');
      const signed = await signDevnetTestTransaction(walletProviderId, wallet.address, bh.blockhash);
      if (!current()) return;
      submitting = true;
      setDevnetTxState('confirming');
      const sent = await submitSignedSolanaTx(signed);
      if (!current()) return;
      if (!sent.ok || !sent.signature) throw new Error(sent.error || 'Submission unverified.');
      setDevnetTxSig(sent.signature);
      const result = await pollTransaction(sent.signature, fetchSolanaTxStatus, 12, current);
      if (!current()) return;
      if (result === 'failed') {
        setDevnetTxState('error');
        setDevnetTxErr('Transaction failed on-chain.');
        return;
      }
      setDevnetTxState(result);
      if (result !== 'unverified') void refreshWalletBalances();
    } catch (err) {
      if (!current()) return;
      setDevnetTxState(submitting ? 'unverified' : 'error');
      setDevnetTxErr(submitting ? 'Submission unverified. Check wallet activity before retrying.' :
        err instanceof Error ? err.message : 'Devnet signing failed.');
    } finally {
      if (current()) busy.current = false;
    }
  };

  const providers = detectInstalledWallets();

  const handleCopy = async () => {
    if (!wallet.address) return;
    try {
      await navigator.clipboard.writeText(wallet.address);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-sm"
          onClick={() => setOpen(false)}
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-labelledby="wallet-modal-title"
            initial={{ opacity: 0, scale: 0.96, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 8 }}
            transition={{ duration: 0.18 }}
            onClick={(e) => e.stopPropagation()}
            className="glass-panel w-full max-w-sm rounded-2xl p-5"
          >
            <div className="mb-4 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Wallet className="h-4 w-4 text-purple-400" />
                <h3 id="wallet-modal-title" className="text-base font-semibold text-white">
                  Solana Wallet
                </h3>
                <span
                  className={`rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold uppercase ${
                    solanaNetwork === 'devnet'
                      ? 'border-amber-400/40 bg-amber-500/10 text-amber-300'
                      : 'border-emerald-400/40 bg-emerald-500/10 text-emerald-300'
                  }`}
                >
                  {solanaNetwork === 'devnet' ? 'Devnet' : 'Mainnet'}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Close wallet modal"
                className="rounded-lg p-1 text-slate-400 transition hover:bg-white/10 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {walletError && (
              <div className="mb-3 flex items-start gap-2 rounded-xl border border-rose-400/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" />
                <span>{walletError}</span>
              </div>
            )}

            {wallet.connected ? (
              <div className="space-y-4">
                <div className="glass-subcard rounded-xl p-3">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-[#14F195]">
                      {wallet.providerName} &middot; Connected
                    </span>
                    <button
                      type="button"
                      onClick={() => void refreshWalletBalances()}
                      disabled={walletBalancesLoading}
                      aria-label="Refresh on-chain balances"
                      className="rounded p-1 text-slate-400 transition hover:bg-white/10 hover:text-white disabled:opacity-50"
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${walletBalancesLoading ? 'animate-spin' : ''}`} />
                    </button>
                  </div>
                  <div className="mt-1 flex items-center justify-between gap-2">
                    <span className="truncate font-mono text-xs text-slate-200">
                      {wallet.address}
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleCopy()}
                      className="rounded-md p-1 text-slate-400 transition hover:bg-white/10 hover:text-white"
                      aria-label="Copy address"
                    >
                      {copied ? (
                        <Check className="h-3.5 w-3.5 text-emerald-400" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                    </button>
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs text-slate-400">
                    <span className="font-medium">On-Chain Balances</span>
                    {walletBalancesFetchedAt && (
                      <span className="font-mono text-[10px]">
                        {new Date(walletBalancesFetchedAt).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                          second: '2-digit',
                          hour12: false,
                        })}
                      </span>
                    )}
                  </div>

                  {!walletBalancesFetchedAt && walletBalancesLoading ? (
                    <div className="space-y-1.5">
                      {[0, 1, 2, 3, 4].map((i) => (
                        <div key={i} className="h-11 animate-pulse rounded-lg bg-white/[0.05]" />
                      ))}
                    </div>
                  ) : (
                    <>
                      {DISPLAY_BALANCES.map((sym) => {
                        const mainnetOnly = solanaNetwork === 'devnet' && sym !== 'SOL' && sym !== 'USDC';
                        const status = mainnetOnly ? 'Unavailable' : balanceStatus(wallet, sym);
                        const bal = wallet.balances[sym];
                        const asset = markets[sym];
                        const isTestnetAsset = solanaNetwork === 'devnet';
                        const hasReliablePrice =
                          sym !== 'PAXG' && status === 'Live' && asset.source === 'live' &&
                          !isTestnetAsset &&
                          bal !== null &&
                          asset?.available &&
                          asset.priceUsd !== null && asset.priceUsd > 0;
                        const usdVal = hasReliablePrice && asset.priceUsd !== null ? bal * asset.priceUsd : null;

                        return (
                          <div
                            key={sym}
                            className="flex min-h-[44px] items-center justify-between rounded-lg border border-white/[0.06] bg-white/[0.03] px-3 py-2 text-xs"
                          >
                            <span className="inline-flex items-center gap-2 font-medium text-slate-100">
                              <TokenBadge symbol={sym} size="sm" />
                              <span>{sym === 'PAXG' && !isTestnetAsset ? 'PAXG (Wormhole)' : sym}</span>
                              {mainnetOnly && (
                                <span className="rounded bg-white/[0.06] px-1.5 py-0.5 text-[9px] text-slate-400">
                                  Mainnet-only
                                </span>
                              )}
                            </span>
                            <div className="text-right font-mono">
                              <div className={bal === null ? 'text-slate-500' : 'text-slate-200'}>
                                {bal === null || status === 'Pending' ? status :
                                  `${bal.toLocaleString(undefined, { maximumFractionDigits: 9 })} · ${status}`}
                              </div>
                              {usdVal !== null && bal !== null && bal > 0 && (
                                <div className="text-[10px] text-slate-400">
                                  ≈ ${usdVal.toLocaleString(undefined, { maximumFractionDigits: 2 })}
                                </div>
                              )}
                            </div>
                          </div>
                        );
                      })}

                      {solanaNetwork === 'mainnet-beta' && (
                        <p className="text-[11px] text-amber-200">Wormhole PAXG differs from the CoinGecko mint. USD valuation unavailable.</p>
                      )}
                      {wallet.holdings
                        .filter((h) => !h.verified && h.symbol !== 'PAXG' && h.balance > 0)
                        .map((h) => (
                          <div
                            key={h.mint}
                            className="flex min-h-[44px] items-center justify-between rounded-lg border border-white/[0.06] bg-white/[0.02] px-3 py-2 text-xs"
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <span className="font-medium text-slate-200">{h.name}</span>
                                <span className="rounded bg-white/[0.06] px-1 py-0.5 font-mono text-[9px] text-slate-400">
                                  {h.program}
                                </span>
                              </div>
                              <div className="truncate font-mono text-[10px] text-slate-500">
                                {h.mint.slice(0, 6)}...{h.mint.slice(-4)} ({h.decimals} dec)
                              </div>
                            </div>
                            <div className="text-right font-mono">
                              <div className="text-slate-200">
                                {h.balance.toLocaleString(undefined, { maximumSignificantDigits: 9 })} · {wallet.sources?.[h.program].status ?? 'Unavailable'}
                              </div>
                              <div className="text-[10px] text-slate-500">Price unavailable</div>
                            </div>
                          </div>
                        ))}
                    </>
                  )}
                </div>

                {solanaNetwork === 'devnet' && (
                  <div className="space-y-2 rounded-xl border border-amber-400/20 bg-amber-500/[0.05] p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold text-amber-200">
                        Devnet Signing Test
                      </span>
                      <span className="font-mono text-[10px] text-slate-400">0.0001 SOL self-tx</span>
                    </div>
                    <button
                      type="button"
                      disabled={devnetTxState === 'signing' || devnetTxState === 'confirming'}
                      onClick={() => void handleDevnetTestTx()}
                      className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-amber-400/35 bg-amber-500/15 py-2 text-xs font-semibold text-amber-200 transition hover:bg-amber-500/25 disabled:opacity-50"
                    >
                      {(devnetTxState === 'signing' || devnetTxState === 'confirming') && (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      )}
                      {devnetTxState === 'signing'
                        ? `Approve in ${wallet.providerName}...`
                        : devnetTxState === 'confirming'
                          ? devnetTxSig ? 'Pending confirmation on Devnet...' : 'Submitting to Devnet...'
                          : 'Sign & Confirm Devnet Test Tx'}
                    </button>
                    {devnetTxErr && (
                      <p className="text-[11px] text-rose-300">{devnetTxErr}</p>
                    )}
                    {devnetTxSig && (
                      <a
                        href={`https://solscan.io/tx/${encodeURIComponent(devnetTxSig)}?cluster=devnet`}
                        target="_blank"
                        rel="noreferrer"
                        className={`inline-flex items-center gap-1 font-mono text-[11px] underline ${devnetTxState === 'confirmed' || devnetTxState === 'finalized' ? 'text-emerald-300' : 'text-slate-300'}`}
                      >
                        {devnetTxState === 'error' ? 'Failed' : devnetTxState === 'confirming' ? 'Pending' : devnetTxState === 'unverified' ? 'Submitted, confirmation unverified' : devnetTxState} on Devnet ({devnetTxSig.slice(0, 8)}...)
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => void disconnectWallet()}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-rose-400/30 bg-rose-500/10 py-2.5 text-xs font-semibold text-rose-200 transition hover:bg-rose-500/20"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  Disconnect Wallet
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                <p className="text-xs leading-relaxed text-slate-300">
                  Connect a Solana browser wallet to view real on-chain balances and sign Jupiter swaps.
                </p>

                <div className="space-y-2">
                  {providers.map((p) => (
                    <div
                      key={p.id}
                      className="flex items-center justify-between rounded-xl border border-white/10 bg-[#10182A]/80 px-3 py-2.5"
                    >
                      <div className="flex items-center gap-2.5">
                        <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-[#9945FF]/20 font-mono text-xs font-bold text-[#19BFFF]">
                          {p.name.slice(0, 1)}
                        </span>
                        <div>
                          <div className="text-xs font-semibold text-white">{p.name}</div>
                          <div className="text-[10px] text-slate-400">
                            {p.installed ? 'Extension detected' : 'Not detected'}
                          </div>
                        </div>
                      </div>

                      {p.installed ? (
                        <button
                          type="button"
                          disabled={walletConnecting}
                          onClick={() => void connectWallet(p.id)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-[#8DC63F]/45 bg-[#8DC63F]/15 px-3 py-1.5 text-xs font-semibold text-[#A8E063] transition hover:bg-[#8DC63F]/25 disabled:opacity-50"
                        >
                          {walletConnecting && <Loader2 className="h-3 w-3 animate-spin" />}
                          Connect
                        </button>
                      ) : (
                        <a
                          href={p.installUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 rounded-lg border border-white/10 px-2.5 py-1.5 text-[11px] font-medium text-slate-300 hover:border-white/25 hover:text-white"
                        >
                          Install
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
