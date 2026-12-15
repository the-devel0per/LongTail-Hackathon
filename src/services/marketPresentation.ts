import type { DiscoveredRwaAsset } from './rwaApi';
import { selectionIssue, type Selection } from './swapAssets.ts';

export function freshness(timestamp:string|null,now=Date.now()){
  const at=Date.parse(timestamp??'');
  return !Number.isFinite(at)||at>now?'UNAVAILABLE':now-at>=90000?'STALE':'LIVE';
}

export function coverage(rows:DiscoveredRwaAsset[],stamp:string|null,partial:boolean,now=Date.now()){
  const priced=rows.filter(a=>Number.isFinite(a.priceUsd)&&a.priceUsd!>0);
  const fresh=priced.filter(a=>freshness(a.lastUpdated,now)==='LIVE');
  const stale=priced.filter(a=>freshness(a.lastUpdated,now)==='STALE').length;
  const complete=fresh.every(a=>Number.isFinite(a.change24hPct)&&Number.isFinite(a.volume24hUsd)&&a.volume24hUsd!>=0);
  const delayed=partial||freshness(stamp,now)!=='LIVE';
  const status=!priced.length?'UNAVAILABLE':!fresh.length&&stale>0?'STALE':
    delayed||!complete||fresh.length!==rows.length?'PARTIAL':'LIVE';
  const reason=!priced.length?'No usable prices':fresh.length+' of '+rows.length+' prices under 90s'+
    (delayed?' · Discovery delayed or incomplete':!complete?' · Some 24h metrics missing':'');
  return {status,reason};
}

export function tradeCandidate(row:DiscoveredRwaAsset,state:Selection){
  if(row.identity==='conflicting') return {reason:'Solana mint conflict'};
  const matches=state.equities.filter(a=>a.id===row.id);
  if(matches.length!==1) return {reason:matches.length?'Ambiguous product identity':
    state.ranking==='pending'?'Checking Solana routes':state.ranking==='stale'?'Route data expired':
    state.ranking==='failed'?'Route check failed':'No verified Solana route for '+state.fromToken};
  const asset=matches[0]!;
  const p=asset.pool as typeof asset.pool & {poolAddress?:string;dex?:string;volume24hUsd?:number|null;baseMint?:string;quoteMint?:string};
  if(row.solanaMint&&row.solanaMint!==asset.solanaMint) return {reason:'Solana mint conflict'};
  const issue=selectionIssue({...state,toToken:asset.key});
  if(issue||!p||!p.poolAddress||!p.dex||![p.baseMint,p.quoteMint].includes(asset.solanaMint)||
    !Number.isFinite(p.reserveUsd)||!Number.isFinite(p.priceUsd)) return {reason:issue||'Pool identity unavailable'};
  return {asset,pool:p,reason:null};
}

export function readable(line:string){
  return line.replace(/\[(?:R|V|E\d+)\]\s*/g,'')
    .replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)/g,
      iso=>new Date(iso).toLocaleString(undefined,{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'}))
    .replace(/Evidence confidence (limited|moderate)\.?/gi,'')
    .replace(/AI explanation failed\.?/gi,'')
    .trim();
}
