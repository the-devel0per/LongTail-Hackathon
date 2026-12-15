import type { BackendRwaAssetSummary } from './backendApi';
import type { TokenSymbol, SwapQuote } from '../types/market';
import { INITIAL_MARKETS } from '../data/mockData.ts';

export const SELL: TokenSymbol[] = ['SOL','USDC','USDT'];
export interface Equity {
  id: string; key: string; network: 'mainnet-beta'; solanaMint: string;
  name: string; symbol: string; issuer: string; issuerId: string; image: string;
  program: 'spl-token' | 'token-2022'; decimals: number;
  priceUsd: number; change24hPct: number; volume24hUsd: number|null; marketCapUsd: number|null;
  updatedAt: number; expiresAt: number;
  pool: {id:string; mint:string; reserveUsd:number; priceUsd:number; retrievedAt:number};
}
export type RankingState = 'pending'|'ready'|'partial'|'stale'|'failed'|'unavailable'|'mismatch';
export interface Selection {
  fromToken: TokenSymbol; toToken: string; equities: Equity[]; ranking: RankingState;
  swapAmount: string; slippageBps: number;
}
export function selected(s:Selection) { return s.equities.find(a=>a.key===s.toToken); }
export function validIdentity(a:Equity) {
  return !!a.id && !!a.issuer && !!a.issuerId && !!a.solanaMint && a.network==='mainnet-beta' &&
    a.key===a.network+':'+a.id+':'+a.solanaMint && a.pool?.id===a.id && a.pool.mint===a.solanaMint &&
    ['spl-token','token-2022'].includes(a.program) && Number.isInteger(a.decimals);
}
export function selectionIssue(s:Selection) {
  const a=selected(s);
  if (!a) return ({pending:'Verification pending',failed:'Verification failed',stale:'Stale',
    unavailable:'No eligible equities available',partial:'Partial coverage · Select an eligible equity',
    mismatch:'Identity mismatch',ready:'Select an equity'})[s.ranking];
  if (!SELL.includes(s.fromToken) || !validIdentity(a)) return 'Identity mismatch';
  const now=Date.now();
  if (!(a.expiresAt>now && a.updatedAt<=now && now-a.updatedAt<90000 &&
    a.pool.retrievedAt<=now && now-a.pool.retrievedAt<180000)) return 'Stale';
  if (!(a.priceUsd>0 && Number.isFinite(a.change24hPct) && a.pool.reserveUsd>=10000 &&
    a.pool.priceUsd>0)) return 'Unavailable';
  return null;
}
export function reviewIssue(s:Selection, q:SwapQuote|null) {
  const issue=selectionIssue(s);
  if (issue) return issue;
  const a=selected(s)!;
  const input=INITIAL_MARKETS[s.fromToken].solanaMint;
  if (!q) return 'Quote unavailable';
  const raw=q.rawQuoteResponse;
  if (q.assetKey!==a.key || q.fromToken!==s.fromToken || q.toToken!==a.symbol ||
      !input || q.inputMint!==input || q.outputMint!==a.solanaMint ||
      raw?.inputMint!==input || raw.outputMint!==a.solanaMint) return 'Identity mismatch';
  const age=Date.now()-Date.parse(q.quotedAt??'');
  if (!(age>=0 && age<30000)) return 'Quote expired';
  if (q.inputAmount!==Number(s.swapAmount) || !(q.inputAmount>0) || !(q.estimatedOutput>0) ||
      !(q.minimumOutput && q.minimumOutput>0) || !Array.isArray(raw.routePlan) || !raw.routePlan.length ||
      raw.slippageBps!==s.slippageBps || q.slippagePct!==s.slippageBps/100 ||
      Number(raw.inAmount)!==Math.round(q.inputAmount*10**(s.fromToken==='SOL'?9:6)) ||
      Number(raw.outAmount)/10**a.decimals!==q.estimatedOutput ||
      Number(raw.otherAmountThreshold)/10**a.decimals!==q.minimumOutput) return 'Invalid quote or changed settings';
  return null;
}

export type QuoteNotice = {
  key: string;
  state: 'pending' | 'blocked' | 'no-route' | 'low-depth' | 'failed' | 'mismatch';
  message?: string;
};

export function requestKey(s: Pick<Selection,'fromToken'|'toToken'|'swapAmount'|'slippageBps'>) {
  return JSON.stringify([s.fromToken,s.toToken,s.swapAmount,s.slippageBps]);
}

// Only compare the exact observation used to produce the displayed token price.
// Finnhub can fall back to previous close. Suppress ambiguous comparisons.
export function equitySpread(asset: Equity, row?: BackendRwaAssetSummary) {
  if (!row?.available || !row.isSolanaVerified || row.identity!=='registry-match' ||
      row.coingeckoId!==asset.id || row.solanaMint!==asset.solanaMint ||
      row.issuer!==asset.issuer || row.network!==asset.network ||
      row.comparisonStatus!=='verified_spread' || row.marketPriceUsd!==asset.priceUsd ||
      Date.parse(row.timestamp??'')!==asset.updatedAt || !row.referenceSource ||
      !row.referencePriceUsd || row.referencePriceUsd<=0 || !Number.isFinite(row.referencePriceUsd) ||
      row.previousCloseUsd==null || row.previousCloseUsd===row.referencePriceUsd) return null;
  const t=Date.parse(row.referenceTimestamp??'');
  const age=Date.now()-t;
  if (!(age>=0 && age<90000 && Math.abs(t-asset.updatedAt)<=30000)) return null;
  return (asset.priceUsd/row.referencePriceUsd-1)*100;
}

interface TraderState extends Selection {
  quoteNotice: QuoteNotice|null;
  liveQuote: SwapQuote|null;
}
export function traderStatus(s: TraderState, dryRun: boolean, funded: boolean) {
  const asset=selected(s);
  const notice=s.quoteNotice?.key===requestKey(s)?s.quoteNotice:null;
  const issue=selectionIssue(s);
  const result=(label:string,warning='',impact:number|null=null,route=false)=>({label,warning,impact,route});
  if (issue==='Identity mismatch' || s.ranking==='mismatch' || notice?.state==='mismatch')
    return result('Identity mismatch','Swap blocked. Check the selected asset.');
  if (notice?.state==='blocked') return result('Mint unverified','Check the pasted address.');
  if (!asset || issue==='Stale') return result(issue || 'Unavailable');
  if (!Number.isFinite(asset.pool.reserveUsd)) return result('Unavailable','Pool liquidity unverified.');
  if (asset.pool.reserveUsd<10000) return result('Low liquidity','Pool reserves below $10,000.');
  if (issue) return result(issue);
  if (!(Number(s.swapAmount)>0)) return result('Enter amount');
  if (notice?.state==='no-route') return result('No route','No Jupiter route for this amount.');
  if (notice?.state==='low-depth') return result('Low liquidity','Insufficient depth for this amount.');
  if (notice?.state==='failed') return result('Quote failed','Refresh the quote.');
  if (notice?.state==='pending') return result('Checking route');
  const q=s.liveQuote;
  const problem=reviewIssue(s,q);
  if (!q || problem) return result(problem || 'Quote unavailable');
  if (q.source!=='jupiter-live') return result('Quote unverified');
  const impact=Number.isFinite(q.priceImpactPct)?q.priceImpactPct:null;
  const risks=[];
  if (impact===null) risks.push('Impact unavailable');
  else if (impact>=3) risks.push('High price impact');
  else if (impact>=1) risks.push('Elevated price impact');
  if (dryRun) risks.push('Dry run only');
  else if (!funded) risks.push('Check wallet and balance');
  return result(!dryRun && funded && impact!==null?'Tradeable':'Route available',risks.join(' · '),impact,true);
}
