import type { BackendWalletBalancesResponse } from './backendApi';
import type { BalanceSource, BalanceSources, BalanceStatus, TokenSymbol, WalletState } from '../types/market';

export const MAX_BALANCE_AGE = 90_000;
const sources: BalanceSource[] = ['native', 'spl-token', 'token-2022'];
const program: Record<TokenSymbol, BalanceSource> = {
  SOL: 'native', USDC: 'spl-token', USDT: 'spl-token', PAXG: 'spl-token', NVDAx: 'token-2022', TSLAx: 'token-2022',
};

export function balanceStatus(wallet: WalletState, symbol: TokenSymbol, now = Date.now()): BalanceStatus {
  const source = wallet.sources?.[program[symbol]];
  if (!wallet.connected || !source) return 'Unavailable';
  if (wallet.balances[symbol] == null && source.status === 'Live') return 'Unavailable';
  if (source.status !== 'Live') return source.status;
  const age = now - Date.parse(source.observedAt ?? '');
  if (!Number.isFinite(age) || age < 0) return 'Unverified';
  return age >= MAX_BALANCE_AGE ? 'Stale' : 'Live';
}

export function spendable(wallet: WalletState, symbol: TokenSymbol) {
  return balanceStatus(wallet, symbol) === 'Live' ? wallet.balances[symbol] : null;
}

export function mergeBalances(wallet: WalletState, network: 'devnet' | 'mainnet-beta',
  response: BackendWalletBalancesResponse | null, fallback: BalanceStatus) {
  const valid = response?.ok === true && response.address === wallet.address && response.network === network;
  const next = { ...wallet, balances: { ...wallet.balances }, sources: {} as BalanceSources, holdings: [...wallet.holdings] };
  for (const source of sources) {
    const old = wallet.sources?.[source];
    const incoming = valid ? response.sources?.[source] : undefined;
    const tokens = (Object.keys(program) as TokenSymbol[]).filter(sym =>
      program[sym] === source && (network === 'mainnet-beta' || sym === 'SOL' || sym === 'USDC'));
    if (network === 'devnet') next.balances.USDT = null;
    const time = Date.parse(incoming?.observedAt ?? '');
    const usable = incoming?.status === 'Live' && Number.isFinite(time) && time <= Date.now()
      && Array.isArray(response?.holdings) && tokens.every(sym => {
        const value = response?.balances?.[sym];
        return typeof value === 'number' && Number.isFinite(value) && value >= 0;
      });
    if (usable && response?.balances && response.holdings) {
      next.sources[source] = incoming;
      for (const sym of tokens) next.balances[sym] = response.balances[sym];
      next.holdings = next.holdings.filter(h => h.program !== source)
        .concat(response.holdings.filter(h => h.program === source && h.network === network));
    } else {
      const status = incoming?.status === 'Unavailable' || incoming?.status === 'Failed'
        ? incoming.status : incoming ? 'Unverified' : fallback;
      next.sources[source] = {
        status: old?.observedAt && status !== 'Pending' ? 'Stale' : status,
        observedAt: old?.observedAt ?? null,
      };
    }
  }
  return next;
}

export function swapFundingIssue(response: BackendWalletBalancesResponse|null|undefined,
  address:string, symbol:TokenSymbol, amount:number) {
  if (response===undefined) return 'Checking mainnet balance';
  if (!response?.ok || response.network!=='mainnet-beta' || response.address!==address ||
      !response.balances || !response.sources) return 'Mainnet balance unavailable';
  if (response.payerStatus==='missing') return 'No mainnet account for this address. Devnet SOL cannot cover mainnet fees.';
  if (response.payerStatus==='unsupported') return 'Select a standard mainnet wallet to pay network fees.';
  if (response.payerStatus!=='ready') return 'Mainnet fee payer unverified';
  for (const token of ['SOL',symbol] as const) {
    const source=response.sources[program[token]];
    const age=Date.now()-Date.parse(source?.observedAt??'');
    const value=response.balances[token];
    if (source?.status!=='Live' || value==null || !Number.isFinite(value)) return 'Mainnet '+token+' balance unavailable';
    if (!(age>=0 && age<MAX_BALANCE_AGE)) return 'Mainnet balance stale';
  }
  if (response.balances.SOL!<=0) return 'Mainnet SOL needed for fees';
  if (amount>response.balances[symbol]!) return 'Insufficient mainnet '+symbol;
  if (symbol==='SOL' && amount===response.balances.SOL) return 'Reduce the amount to leave SOL for fees.';
  return null;
}
