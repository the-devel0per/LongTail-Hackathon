import { AnimatePresence, motion } from 'framer-motion';
import { Activity, RefreshCw, X } from 'lucide-react';
import { useAfterHoursStore } from '../store/useAfterHoursStore';

export function ApiStatusModal() {
  const isOpen = useAfterHoursStore((s) => s.isApiModalOpen);
  const setOpen = useAfterHoursStore((s) => s.setApiModalOpen);
  const markets = useAfterHoursStore((s) => s.markets);
  const feedStatus = useAfterHoursStore((s) => s.feedStatus);
  const wsConnected = useAfterHoursStore((s) => s.wsConnected);
  const apiEndpointLabel = useAfterHoursStore((s) => s.apiEndpointLabel);
  const apiError = useAfterHoursStore((s) => s.apiError);
  const lastSyncedAt = useAfterHoursStore((s) => s.lastSyncedAt);
  const pingStatus = useAfterHoursStore((s) => s.pingStatus);
  const isSyncing = useAfterHoursStore((s) => s.isSyncingMarkets);
  const syncMarkets = useAfterHoursStore((s) => s.syncMarkets);
  const pingApi = useAfterHoursStore((s) => s.pingApi);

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
            initial={{ opacity: 0, scale: 0.96, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 8 }}
            transition={{ duration: 0.18 }}
            onClick={(e) => e.stopPropagation()}
            className="glass-panel max-h-[90dvh] overflow-y-auto w-full max-w-md rounded-2xl p-5"
          >
            <div className="mb-4 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <img src="/coingecko-mark.svg" alt="CoinGecko" className="h-5 w-5" />
                <h3 className="text-base font-semibold text-[#F5F7FB]">CoinGecko API Status</h3>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Close API status modal"
                className="rounded-lg p-1 text-[#A5B2C7] transition hover:bg-white/10 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="glass-subcard mb-4 space-y-2 rounded-xl p-3.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-[#A5B2C7]">Connection Status</span>
                <span
                  className={`font-semibold ${
                    feedStatus === 'LIVE'
                      ? 'text-[#A8E063]'
                      : feedStatus === 'UPDATED'
                        ? 'text-[#19BFFF]'
                        : feedStatus === 'STALE'
                          ? 'text-amber-300'
                          : 'text-[#F16D75]'
                  }`}
                >
                  {feedStatus} ({wsConnected ? 'Socket connected' : 'Socket offline'})
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#A5B2C7]">Upstream</span>
                <span className="truncate font-mono text-[#F5F7FB]">{apiEndpointLabel}</span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#A5B2C7]">Last Updated</span>
                <span className="font-mono text-[#F5F7FB]">
                  {lastSyncedAt ? new Date(lastSyncedAt).toLocaleTimeString() : 'Never'}
                </span>
              </div>
              {Object.values(markets).map(asset => (
                <div key={asset.symbol} className="flex justify-between gap-2 font-mono text-[11px]">
                  <span>{asset.symbol}</span>
                  <span className={asset.available ? 'text-slate-200' : 'text-amber-300'}>
                    {asset.freshness} {asset.lastUpdated && new Date(asset.lastUpdated).toLocaleTimeString()}
                  </span>
                </div>
              ))}
              {pingStatus && (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#A5B2C7]">/ping Check</span>
                  <span className={pingStatus.ok ? 'text-[#A8E063]' : 'text-[#F16D75]'}>
                    {pingStatus.ok
                      ? `${pingStatus.plan?.toUpperCase()} · ${pingStatus.geckoSays}`
                      : pingStatus.error}
                  </span>
                </div>
              )}
              {apiError && (
                <div className="rounded-lg border border-amber-400/25 bg-amber-500/10 p-2 text-[11px] text-amber-200">
                  {apiError}
                </div>
              )}
            </div>

            <div className="flex gap-2.5">
              <button
                type="button"
                onClick={() => void pingApi()}
                className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl border border-white/10 bg-[#1B263B] py-2.5 text-xs font-semibold text-[#F5F7FB] transition hover:border-[#8DC63F]/45"
              >
                <Activity className="h-3.5 w-3.5 text-[#A8E063]" />
                Test /ping
              </button>
              <button
                type="button"
                onClick={() => void syncMarkets(true)}
                disabled={isSyncing}
                className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl border border-[#8DC63F]/35 bg-[#8DC63F]/20 py-2.5 text-xs font-semibold text-[#A8E063] transition hover:bg-[#8DC63F]/30 disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
                {isSyncing ? 'Syncing...' : 'Refresh Markets'}
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
