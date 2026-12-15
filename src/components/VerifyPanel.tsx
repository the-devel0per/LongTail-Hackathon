import {useEffect, useState} from 'react';
import {useShallow} from 'zustand/react/shallow';
import {equitySpread, selected, selectionIssue, traderStatus} from '../services/swapAssets';
import {spendable} from '../services/walletBalanceState';
import {useAfterHoursStore} from '../store/useAfterHoursStore';
import {TokenBadge} from './TokenBadge';

function usd(n:number|null,compact=false) {
  if (n==null || !Number.isFinite(n)) return 'Unavailable';
  return n.toLocaleString('en-US',{style:'currency',currency:'USD',notation:compact?'compact':'standard',
    maximumFractionDigits:compact?2:6});
}

function percent(value:number) {
  return (value/100).toLocaleString('en-US',{style:'percent',signDisplay:'exceptZero',maximumFractionDigits:2,
    minimumFractionDigits:2});
}

export function VerifyPanel() {
  const state=useAfterHoursStore(useShallow(s=>({
    equities:s.equities,fromToken:s.fromToken,toToken:s.toToken,ranking:s.ranking,
    swapAmount:s.swapAmount,slippageBps:s.slippageBps,liveQuote:s.liveQuote,quoteNotice:s.quoteNotice,
    wallet:s.wallet,dryRun:s.solanaNetwork!=='mainnet-beta'||!s.enableMainnetTx,
  })));
  const asset=selected(state);
  const reference=useAfterHoursStore(s=>asset?s.rwaComparisonBySymbol[asset.symbol]:undefined);
  const [,tick]=useState(0);
  useEffect(()=>{
    if (!asset) return;
    const timer=window.setInterval(()=>tick(n=>n+1),1000);
    return ()=>window.clearInterval(timer);
  },[asset]);
  const {wallet,fromToken,swapAmount}=state;
  const balance=spendable(wallet,fromToken);
  const sol=spendable(wallet,'SOL');
  const funded=!!wallet.connected && !!wallet.address && balance!==null && balance>=Number(swapAmount)
    && sol!==null && sol>(fromToken==='SOL'?Number(swapAmount):0);
  const status=traderStatus(state,state.dryRun,funded);
  const show=asset && !selectionIssue(state) && status.label!=='Identity mismatch';
  const spread=show?equitySpread(asset,reference):null;
  const warning=[status.warning,asset && state.ranking==='partial'?'Partial market coverage':''].filter(Boolean).join(' · ');

  return (
    <section aria-label="Verify Metrics" className="rounded-2xl border border-white/10 bg-[#101a2d]/90 p-4 shadow-xl">
      <header className="flex items-center gap-2">
        {asset && <TokenBadge symbol={asset.symbol} image={asset.image}/>}
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-sm font-semibold text-white">{asset?.symbol ?? 'Verify'} · Solana</h3>
          <p className="text-xs text-[#A5B2C7]">{asset?.name ?? 'Tokenized equity'}</p>
        </div>
        <span role="status" className={'max-w-[45%] text-right text-xs font-semibold '+(
          status.label==='Tradeable'?'text-[#A8E063]':status.route?'text-[#19BFFF]':
          status.label==='Identity mismatch'?'text-rose-300':'text-amber-200')}>
          {status.label}
        </span>
      </header>
      {show && <>
        <div className="mt-3 text-xs text-[#A5B2C7]">Token market price</div>
        <div className="flex flex-wrap items-baseline gap-x-3">
          <strong className="font-mono text-xl text-white">{usd(asset.priceUsd)}</strong>
          <span className={'font-mono text-sm '+(asset.change24hPct<0?'text-rose-300':'text-lime-300')}>
            {percent(asset.change24hPct)} <span className="text-xs text-[#A5B2C7]">24h</span>
          </span>
        </div>
        <dl className="my-2 grid grid-cols-[1fr_auto] gap-x-2 gap-y-1 border-y border-white/10 py-2 text-xs text-[#A5B2C7]">
          <dt>Global 24h volume</dt><dd className="text-right font-mono text-white">{usd(asset.volume24hUsd,true)}</dd>
          <dt>Solana pool liquidity</dt><dd className="text-right font-mono text-white">{usd(asset.pool.reserveUsd,true)}</dd>
          <dt>Jupiter price impact</dt><dd className="text-right font-mono text-white">
            {status.impact===null?(status.label==='Checking route'?'Pending':'Unavailable'):status.impact+'%'}
          </dd>
          {spread!==null && <><dt>vs. equity reference</dt><dd className="text-right font-mono text-white">{percent(spread)}</dd></>}
        </dl>
      </>}
      {warning && <p className="my-2 text-xs text-amber-200">{warning}</p>}
      {show && <footer className="flex flex-wrap justify-between gap-1 text-[11px] text-[#A5B2C7]">
        <a href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer">Data provided by CoinGecko</a>
        <span>Price updated {Math.floor((Date.now()-asset.updatedAt)/1000)}s ago</span>
      </footer>}
    </section>
  );
}
