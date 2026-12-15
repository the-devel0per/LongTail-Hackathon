import { INITIAL_MARKETS } from '../data/mockData.ts';
import type { MarketAsset, SwapQuote, TokenSymbol } from '../types/market';
import type { BackendRwaAssetSummary } from './backendApi';

interface Pair {
  fromToken: TokenSymbol;
  toToken: TokenSymbol;
  markets: Record<TokenSymbol, MarketAsset>;
  registryState: 'pending' | 'ready' | 'failed';
  rwaComparisonBySymbol: Record<string, BackendRwaAssetSummary>;
  swapAmount: string;
  slippageBps: number;
}

export function identityIssue(state: Pair, symbol: TokenSymbol): string | null {
  const expected = INITIAL_MARKETS[symbol];
  const asset = state.markets[symbol];
  if (!expected || !asset || asset.symbol !== symbol || asset.coingeckoId !== expected.coingeckoId)
    return 'Market identity mismatch';
  if (symbol === 'PAXG') return 'Solana mint conflict';
  if (!expected.solanaMint || asset.solanaMint !== expected.solanaMint) return 'Solana mint mismatch';
  if (asset.freshness === 'UNVERIFIED') return asset.unavailableReason || 'Market identity unverified';
  if (expected.category !== 'Stock') return null;
  if (state.registryState === 'failed') return 'Registry request failed';
  if (state.registryState === 'pending') return 'Verification pending';
  const row = state.rwaComparisonBySymbol[symbol];
  if (!row?.coingeckoId) return 'Missing CoinGecko ID';
  if (row.symbol !== symbol || row.coingeckoId !== expected.coingeckoId) return 'CoinGecko identity mismatch';
  if (row.network !== 'mainnet-beta') return 'Solana Mainnet unverified';
  if (row.issuer !== 'Backed Assets (JE) Limited') return 'xStock issuer mismatch';
  if (row.solanaMint !== expected.solanaMint) return 'Solana mint mismatch';
  if (row.identity !== 'registry-match' || !row.isSolanaVerified || !row.quoteSupported)
    return row.identity === 'conflicting' ? 'Conflicting registry records' : 'Token identity unverified';
  const pool = row.poolEvidence?.pool;
  if (pool && (pool.id !== expected.coingeckoId || pool.mint !== expected.solanaMint))
    return 'Pool identity mismatch';
  return null;
}

export function pairIssue(state: Pair): string | null {
  if (state.fromToken === state.toToken) return 'Select two different tokens';
  for (const token of [state.toToken, state.fromToken]) {
    const issue = identityIssue(state, token);
    if (issue) return token + ' · ' + issue;
  }
  return null;
}

export function quoteIssue(state: Pair, quote: SwapQuote | null): string | null {
  const issue = pairIssue(state);
  if (issue) return issue;
  if (!quote) return 'Quote unavailable';
  const from = INITIAL_MARKETS[state.fromToken].solanaMint;
  const to = INITIAL_MARKETS[state.toToken].solanaMint;
  const raw = quote.rawQuoteResponse;
  if (quote.fromToken !== state.fromToken || quote.toToken !== state.toToken ||
      !from || !to || quote.inputMint !== from || quote.outputMint !== to ||
      raw?.inputMint !== from || raw?.outputMint !== to) return 'Jupiter quote mint mismatch';
  if (quote.inputAmount !== Number(state.swapAmount) || quote.inputAmount <= 0 ||
      quote.slippagePct !== state.slippageBps / 100) return 'Quote settings changed';
  return null;
}
