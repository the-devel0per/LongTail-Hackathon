import { RefreshCw } from 'lucide-react';
import { useAfterHoursStore } from '../store/useAfterHoursStore';
import { TokenBadge } from './TokenBadge';

export function TopBar() {
  const wallet = useAfterHoursStore((s) => s.wallet);
  const feedStatus = useAfterHoursStore((s) => s.feedStatus);
  const isSyncing = useAfterHoursStore((s) => s.isSyncingMarkets);
  const syncMarkets = useAfterHoursStore((s) => s.syncMarkets);
  const setWalletModalOpen = useAfterHoursStore((s) => s.setWalletModalOpen);
  const setApiModalOpen = useAfterHoursStore((s) => s.setApiModalOpen);

  const badgeStyle =
    feedStatus === 'LIVE'
      ? 'bg-[#8DC63F]/15 text-[#A8E063]'
      : feedStatus === 'UPDATED'
        ? 'bg-[#19BFFF]/15 text-[#19BFFF]'
        : feedStatus === 'STALE' || feedStatus === 'PARTIAL'
          ? 'bg-amber-500/15 text-amber-300'
          : 'bg-[#F16D75]/15 text-[#F16D75]';

  const dotStyle =
    feedStatus === 'LIVE'
      ? 'animate-pulse bg-[#14F195] shadow-[0_0_8px_rgba(20,241,149,0.75)]'
      : feedStatus === 'UPDATED'
        ? 'bg-[#19BFFF]'
        : feedStatus === 'STALE' || feedStatus === 'PARTIAL'
          ? 'bg-amber-400'
          : 'bg-[#F16D75]';

  return (
    <header className="mx-auto flex w-full max-w-[1280px] flex-wrap items-center justify-between gap-3 px-4 py-2.5 sm:px-6 sm:py-3 lg:px-8">
      <div className="flex items-center gap-3">
        <img
          src="/gecko-avatar.svg"
          alt="AfterHours Gecko Mascot"
          className="h-9 w-9 shrink-0 rounded-xl object-cover shadow-md ring-1 ring-[#8DC63F]/45"
        />
        <div className="flex flex-col justify-center">
          <h1 className="text-xl font-bold leading-none tracking-tight text-[#F5F7FB] sm:text-[22px]">
            AfterHours
          </h1>
          <span className="mt-1 hidden text-[11px] font-medium leading-none tracking-wide text-[#A5B2C7] sm:block">
            24/7 Solana RWA &amp; Macro Desk
          </span>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 sm:gap-2.5">
        <div className="inline-flex h-11 items-center rounded-xl border border-[#8DC63F]/30 bg-[#151F32]/90 p-0.5 shadow-[0_0_18px_-6px_rgba(141,198,63,0.28)] sm:h-9">
          <button
            type="button"
            onClick={() => setApiModalOpen(true)}
            className="group inline-flex h-full items-center gap-2 rounded-[10px] px-2.5 text-xs font-medium text-[#F5F7FB] transition hover:bg-[#8DC63F]/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8DC63F]/60 sm:text-[13px]"
          >
            <img
              src="/coingecko-mark.svg"
              alt="CoinGecko"
              className="h-4 w-4 shrink-0 rounded-full"
            />
            <span className="hidden text-[#A5B2C7] sm:inline">
              Powered by{' '}
              <span className="font-semibold text-[#A8E063]">CoinGecko API</span>
            </span>
            <span className="font-semibold text-[#A8E063] sm:hidden">CoinGecko</span>
            <span
              className={`ml-0.5 inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${badgeStyle}`}
            >
              <span className={`h-1.5 w-1.5 rounded-full ${dotStyle}`} />
              {feedStatus}
            </span>
          </button>

          <button
            type="button"
            onClick={() => void syncMarkets(true)}
            disabled={isSyncing}
            title="Refresh CoinGecko market data"
            aria-label="Refresh CoinGecko market data"
            className="mr-0.5 inline-flex h-9 w-9 items-center justify-center rounded-lg text-[#A5B2C7] transition hover:bg-white/10 hover:text-[#A8E063] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8DC63F]/60 disabled:opacity-50 sm:h-7 sm:w-7"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isSyncing ? 'animate-spin text-[#A8E063]' : ''}`} />
          </button>
        </div>

        <button
          type="button"
          onClick={() => setWalletModalOpen(true)}
          className="inline-flex h-11 items-center gap-2 rounded-xl border border-white/10 bg-[#1B263B]/80 px-3 text-xs font-medium text-[#F5F7FB] transition hover:border-[#9945FF]/55 hover:bg-[#1B263B] hover:shadow-[0_0_16px_-6px_rgba(153,69,255,0.45)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#19BFFF]/60 sm:h-9 sm:text-[13px]"
        >
          <TokenBadge symbol="SOL" size="sm" />
          <span className="font-mono tracking-tight">
            {wallet.connected ? wallet.shortAddress : 'Connect Wallet'}
          </span>
        </button>
      </div>
    </header>
  );
}
