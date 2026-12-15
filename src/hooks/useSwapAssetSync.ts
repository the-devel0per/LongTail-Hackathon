import {useEffect} from 'react';
import {INITIAL_MARKETS} from '../data/mockData';
import {useAfterHoursStore as store} from '../store/useAfterHoursStore';
import {validIdentity,type Equity,type RankingState} from '../services/swapAssets';

export function useSwapAssetSync() {
  const from=store(s=>s.fromToken);
  useEffect(()=>{
    const inputMint=INITIAL_MARKETS[from].solanaMint!;
    const controller=new AbortController();
    let timer:number;
    async function load() {
      let ranking:RankingState='failed', equities:Equity[]=[];
      try {
        const response=await fetch('/api/v1/swap/assets?inputMint='+encodeURIComponent(inputMint),
          {signal:controller.signal,cache:'no-store'});
        const data=await response.json();
        if (data.error==='Identity mismatch') ranking='mismatch';
        else if (response.ok && data.inputMint===inputMint && Array.isArray(data.assets) &&
          ['ready','partial','unavailable','stale'].includes(data.status)) {
          ranking=data.status;
          if (data.assets.length>5 || !data.assets.every(validIdentity)) ranking='mismatch';
          else {
            equities=data.assets.filter((a:Equity)=>a.expiresAt>Date.now());
            if (data.assets.length && !equities.length) ranking='stale';
          }
        }
      } catch { ranking='failed'; }
      if (controller.signal.aborted || store.getState().fromToken!==from) return;
      store.setState(s=>{
        const promoted=s.selectedBuyAsset?equities.find(a=>a.id===s.selectedBuyAsset!.id &&
          (!s.selectedBuyAsset!.solanaMint||a.solanaMint===s.selectedBuyAsset!.solanaMint)):undefined;
        const key=promoted?promoted.key:s.initialSelection && !s.selectedBuyAsset && equities.length ? equities[0]!.key : s.toToken;
        const toToken=equities.some(a=>a.key===key)?key:'';
        return {equities,ranking,toToken,selectedBuyAsset:promoted?null:s.selectedBuyAsset,
          initialSelection:s.initialSelection && !toToken && !s.selectedBuyAsset,
          liveQuote:s.isSwapModalOpen || (toToken && s.liveQuote?.assetKey===toToken) ? s.liveQuote:null};
      });
      timer=window.setTimeout(load,equities.length?15000:10000);
    }
    void load();
    return ()=>{controller.abort(); window.clearTimeout(timer);};
  },[from]);
  useEffect(()=>{
    const clock=window.setInterval(()=>{
      const s=store.getState(), now=Date.now();
      const equities=s.equities.filter(a=>a.expiresAt>now);
      if (equities.length!==s.equities.length) {
        const keep=equities.some(a=>a.key===s.toToken);
        store.setState({equities,ranking:equities.length?'partial':'stale',
          toToken:keep?s.toToken:'', liveQuote:keep||s.isSwapModalOpen?s.liveQuote:null});
      } else if (s.liveQuote && now-Date.parse(s.liveQuote.quotedAt??'')>=30000 && !s.isSwapModalOpen)
        store.setState({liveQuote:null});
    },500);
    return ()=>window.clearInterval(clock);
  },[]);
}
