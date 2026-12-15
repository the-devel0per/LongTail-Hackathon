import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { demos, inspect, review, status, submit, type Demo } from '../services/devnetTrading';
import { getInjectedProvider } from '../services/solanaWallet';
import { useAfterHoursStore } from '../store/useAfterHoursStore';

const fmt=(amount:bigint,decimals=9)=> (Number(amount)/10**decimals).toFixed(decimals).replace(/\.?0+$/,'');
const button='rounded-xl border border-white/15 px-3 py-2 text-xs font-medium disabled:opacity-50';
type Receipt={sig:string;height:number};
type Props={address:string;close:()=>void};
export default function DevnetTrading({address,close}:Props){
  const [demo,select]=useState<Demo>(demos[0]);
  const [buy,direction]=useState(true);
  const [amount,edit]=useState('0.001');
  const [busy,setBusy]=useState(false);
  const [message,report]=useState('');
  const [state,show]=useState<Awaited<ReturnType<typeof inspect>>>();
  const [plan,setPlan]=useState<Awaited<ReturnType<typeof review>>>();
  const storage='afterhours.devnet.pending.'+address;
  const [receipt,record]=useState<Receipt|undefined>(()=>JSON.parse(localStorage.getItem(storage)||'null')??undefined);
  const [sig,link]=useState(receipt?.sig);
  const session=useAfterHoursStore(s=>s.walletSession);
  const modal=useRef<HTMLDialogElement>(null);
  const mounted=useRef(false);
  const current=()=>{
    const s=useAfterHoursStore.getState();
    return mounted.current&&s.walletSession===session&&s.wallet.address===address&&s.wallet.connected&&
      s.walletProviderId==='phantom'&&s.solanaNetwork==='devnet';
  };
  useEffect(()=>{
    mounted.current=true;
    const dialog=modal.current!;
    dialog.showModal();
    return ()=>{mounted.current=false;dialog.close();};
  },[]);
  const [reload,refresh]=useState(0);
  useEffect(()=>{
    let active=true;
    show(undefined);
    setPlan(undefined);
    if(receipt) return;
    setBusy(true);
    inspect(address,demo).then(result=>{if(active) show(result);})
      .catch(e=>{if(active) report('Unavailable · '+e.message);})
      .finally(()=>{if(active) setBusy(false);});
    return ()=>{active=false;};
  },[address,demo,reload,receipt]);
  useEffect(()=>{
    if(!receipt) return;
    let active=true;
    let timer:number;
    async function poll(){
      try{
        const result=await status(receipt!.sig,receipt!.height);
        if(!active||!current()) return;
        if(result!=='Pending'){
          localStorage.removeItem(storage);
          report(result+' · Check the Devnet explorer for transaction details.');
          record(undefined);
          void useAfterHoursStore.getState().refreshWalletBalances();
          return;
        }
        report('Pending · Waiting for Devnet confirmation.');
      }catch{if(active) report('Unverified · Checking Devnet again.');}
      if(active) timer=window.setTimeout(poll,3500);
    }
    void poll();
    return ()=>{active=false;window.clearTimeout(timer);};
  },[receipt,storage]);
  useEffect(()=>{
    if(!plan) return;
    const timer=window.setTimeout(()=>{setPlan(undefined);report('Review expired. Refresh the quote.');},plan.expires-Date.now());
    return ()=>window.clearTimeout(timer);
  },[plan]);

  async function act(){
    if(busy||receipt||!state||!current()) return;
    setBusy(true);
    link(undefined);
    report(plan?'Waiting for Phantom approval…':'Simulating on Devnet…');
    let submitted=false;
    try{
      if(!plan){
        const latest=await inspect(address,demo);
        show(latest);
        if(latest.ready!==state.ready) throw Error('Pool changed. Review again.');
        setPlan(await review(latest,buy,amount));
        report('Simulation passed · Review before signing.');
      }else{
        const phantom=getInjectedProvider('phantom');
        if(!phantom) throw Error('Reconnect Phantom.');
        setPlan(undefined);
        await submit(plan,phantom,address,()=>current()&&!localStorage.getItem(storage),signature=>{
          const pending={sig:signature,height:plan.lastValidBlockHeight};
          localStorage.setItem(storage,JSON.stringify(pending));
          submitted=true;
          link(signature);
          record(pending);
          report('Pending · Checking Devnet.');
        });
      }
    }catch(e){
      report(submitted?'Submission unverified · Checking Devnet.':e instanceof Error?e.message:'Devnet request failed.');
    }finally{setBusy(false);}
  }
  const locked=busy||!!receipt;
  const output=buy?demo:'SOL';
  const input=buy?'SOL':demo;
  return createPortal(<dialog ref={modal} onCancel={e=>{e.preventDefault();if(!busy) close();}}
    className="m-auto max-h-[90dvh] w-[min(94vw,480px)] overflow-auto rounded-3xl border border-white/15 bg-[#10182A] p-5 text-sm text-slate-100 backdrop:bg-black/70">
    <div className="flex items-center justify-between gap-3">
      <h2 className="text-lg font-semibold">Devnet trading</h2>
      <button className={button} disabled={busy} onClick={close}>Close</button>
    </div>
    <p className="my-3 text-xs leading-5 text-amber-200">Test tokens only · No stock backing or cash value. Public Raydium pools use their own prices. Other traders can trade against your liquidity.</p>
    <div className="flex gap-2">
      {demos.map(d=><button key={d} className={button+(demo===d?' bg-lime-300/15 text-lime-300':'')} disabled={locked}
        aria-pressed={demo===d} onClick={()=>{select(d);setPlan(undefined);report('');link(undefined);}}>{d}</button>)}
      <button disabled={locked} className={button} onClick={()=>{refresh(x=>x+1);report('');}}>Refresh</button>
    </div>
    {state&&<div className="mt-4 space-y-3 rounded-2xl border border-white/10 bg-black/15 p-4">
      <div className="flex justify-between font-mono text-xs"><span>{fmt(state.sol)} SOL</span><span>{fmt(state.balance,6)} {demo}</span></div>
      {!state.ready?<p className="text-xs leading-5 text-slate-300">Create your wallet’s pool with 0.05 Devnet SOL and all 100 newly minted {demo}. Mint authority is revoked. You receive LP tokens. Pool fee {fmt(state.creationFee)} SOL plus rent and network fee. Liquidity withdrawal is outside this app.</p>:
      <>
        <div className="flex gap-2">{[true,false].map(side=><button key={String(side)} disabled={locked} aria-pressed={buy===side}
          className={button+(buy===side?' text-lime-300 bg-lime-300/10':'')} onClick={()=>{direction(side);setPlan(undefined);edit(side?'0.001':'1');report('');}}>{side?'Buy':'Sell'}</button>)}</div>
        <label className="block text-xs text-slate-400">Sell {input}
          <input value={amount} inputMode="decimal" disabled={locked} maxLength={20} onChange={e=>{edit(e.target.value);setPlan(undefined);report('');}}
            className="mt-1 w-full rounded-lg bg-white/5 p-3 font-mono text-lg text-white" />
        </label>
        {plan&&<div>Estimated {fmt(plan.output,buy?6:9)} {output}
          <p className="text-xs text-slate-400">Minimum {fmt(plan.min,buy?6:9)} {output} · 0.5% tolerance</p></div>}
      </>}
      {plan&&<p className="text-xs text-lime-300">Estimated wallet change {fmt(-plan.cost)} SOL · Includes {fmt(plan.fee)} SOL fee</p>}
      <a className="block break-all font-mono text-[11px] text-cyan-300" target="_blank" rel="noreferrer"
        href={'https://explorer.solana.com/address/'+state.k.mint+'?cluster=devnet'}>{state.ready?'Mint':'Planned mint'} · {String(state.k.mint)}</a>
      <button className="jupiter-cta w-full rounded-xl py-3 font-semibold disabled:opacity-50" disabled={locked} onClick={act}>
        {plan?'Approve in Phantom':state.ready?'Review swap':'Review pool setup'}</button>
    </div>}
    <p role="status" className="mt-3 text-xs text-slate-300">{message||(busy?'Checking Devnet…':'')}</p>
    {sig&&<a className="text-xs text-cyan-300" target="_blank" rel="noreferrer" href={'https://explorer.solana.com/tx/'+sig+'?cluster=devnet'}>View transaction ↗</a>}
  </dialog>,document.body);
}

