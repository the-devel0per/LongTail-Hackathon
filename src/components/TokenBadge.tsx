interface TokenBadgeProps {
  symbol: string;
  image?: string;
  size?: 'sm' | 'md';
}

export function TokenBadge({ symbol, image, size = 'md' }: TokenBadgeProps) {
  const dim = size === 'sm' ? 'h-6 w-6 text-[10px]' : 'h-8 w-8 text-xs';

  if (image?.startsWith('https://')) return <img src={image} alt="" referrerPolicy="no-referrer" className={dim+' shrink-0 rounded-full'} />;
  if (symbol==='USDT' || symbol==='USDC') return (
    <svg viewBox="0 0 32 32" aria-hidden="true" className={dim+' shrink-0'}>
      <circle cx="16" cy="16" r="16" fill={symbol==='USDC'?'#2775ca':'#26a17b'}/>
      {symbol==='USDT'?<g fill="white"><path d="M7 7h18v4h-7v15h-4V11H7z"/><ellipse cx="16" cy="15" rx="12" ry="2" stroke="white" fill="none"/></g>:
        <g stroke="white" fill="none" strokeWidth="1.7"><path d="M12 5a11.7 11.7 0 0 0 0 22m8-22a11.7 11.7 0 0 1 0 22M20 12c0-5-8-5-8 0s8 2 8 8-8 5-8 0M16 6v3m0 14v3"/></g>}
    </svg>);
  if (symbol === 'SOL') {
    return (
      <span
        className={`${dim} inline-flex shrink-0 items-center justify-center rounded-full bg-slate-900/90 ring-1 ring-white/15`}
        aria-hidden="true"
      >
        <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none">
          <defs>
            <linearGradient id="solGrad" x1="2" y1="4" x2="22" y2="20" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#00FFA3" />
              <stop offset="50%" stopColor="#38BDF8" />
              <stop offset="100%" stopColor="#A855F7" />
            </linearGradient>
          </defs>
          <path d="M5.5 7.2L7.3 5.4H19.5L17.7 7.2H5.5Z" fill="url(#solGrad)" />
          <path d="M5.5 18.6L7.3 16.8H19.5L17.7 18.6H5.5Z" fill="url(#solGrad)" />
          <path d="M17.7 12.9L19.5 11.1H7.3L5.5 12.9H17.7Z" fill="url(#solGrad)" />
        </svg>
      </span>
    );
  }

  if (symbol === 'PAXG') {
    return (
      <span
        className={`${dim} inline-flex shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-lime-300 via-amber-300 to-yellow-500 font-bold text-slate-950 shadow-sm ring-1 ring-amber-200/40`}
        aria-hidden="true"
      >
        Au
      </span>
    );
  }

  if (symbol === 'NVDAx') {
    return (
      <span
        className={`${dim} inline-flex shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-emerald-400 to-lime-500 font-bold text-slate-950 ring-1 ring-emerald-300/40`}
        aria-hidden="true"
      >
        NV
      </span>
    );
  }

  if (symbol === 'TSLAx') {
    return (
      <span
        className={`${dim} inline-flex shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-rose-500 to-red-600 font-bold text-white ring-1 ring-rose-300/30`}
        aria-hidden="true"
      >
        TS
      </span>
    );
  }

  return (
    <span
      className={`${dim} inline-flex shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-sky-400 to-blue-600 font-bold text-white ring-1 ring-sky-300/40`}
      aria-hidden="true"
    >
      $
    </span>
  );
}
