import type { TokenSymbol, WalletHolding } from '../types/market';

export interface BackendAgentResponse {
  ok: boolean;
  id?: string;
  content?: string;
  bullets?: string[];
  recommendationText?: string;
  action?: {
    fromToken: TokenSymbol;
    toToken: TokenSymbol;
    allocationPct: 10 | 15 | 25 | 50 | 100;
    title: string;
  } | null;
  provider?: string;
  toolsUsed?: string[];
  briefingId?: string;
  dataTimestamp?: string;
  warning?: string;
  feedStatus?: string;
  timestamp?: string;
  error?: string;
}

export interface BackendVerificationResponse {
  symbol: string;
  verified: boolean;
  assetIdentity: {
    verified: boolean;
    coingeckoId: string | null;
    solanaMint: string | null;
  };
  dataSource: {
    provider: string;
    mode: string;
    verified: boolean;
  };
  freshness: {
    status: string;
    ageSeconds: number | null;
    lastUpdated: string | null;
  };
  metrics: {
    volume24hUsd: number | null;
    marketCapUsd: number | null;
    poolLiquidityUsd: number | null;
    historicalCoveragePoints: number;
    referencePriceUsd?: number | null;
    premiumDiscountPct?: number | null;
    referenceSource?: string | null;
    referenceTimestamp?: string | null;
  };
  priceSourceConsistency: string;
  methodologyNote: string;
}

export interface BackendRwaAssetSummary {
  coingeckoId: string;
  network: string | null;
  issuer: string | null;
  solanaMint: string | null;
  identity: 'registry-match' | 'conflicting' | 'unverified';
  isSolanaVerified: boolean;
  quoteSupported: boolean;
  poolEvidence?: import('./rwaApi').PoolEvidence;
  symbol: string;
  available: boolean;
  timestamp?: string | null;
  marketPriceUsd: number | null;
  onchainPriceUsd: number | null;
  referencePriceUsd: number | null;
  previousCloseUsd?: number | null;
  referenceSource?: string | null;
  referenceTimestamp?: string | null;
  premiumDiscountPct: number | null;
  comparisonStatus: string;
}

export interface BackendRwaResponse {
  generatedAt: string;
  feedStatus: string;
  assets: BackendRwaAssetSummary[];
}

export async function fetchBackendRwaIntelligence(): Promise<BackendRwaResponse | null> {
  try {
    const res = await fetch('/api/v1/rwa', { signal: AbortSignal.timeout(12_000) });
    if (!res.ok) return null;
    return (await res.json()) as BackendRwaResponse;
  } catch {
    return null;
  }
}

export type JupiterErrorCode =
  | 'TOKEN_UNSUPPORTED'
  | 'NO_LIQUIDITY'
  | 'NO_ROUTE_FOUND'
  | 'AUTH_ERROR'
  | 'RATE_LIMITED'
  | 'NETWORK_ERROR'
  | 'QUOTE_EXPIRED'
  | 'PROVIDER_ERROR';

export interface BackendJupiterQuoteResponse {
  ok: boolean;
  quote?: {
    available: boolean;
    assetKey: string;
    minimumOutput: number;
    fromToken: TokenSymbol;
    toToken: string;
    inputMint?: string;
    outputMint?: string;
    inputAmount: number;
    estimatedOutput: number;
    slippagePct: number;
    priceImpactPct: number | null;
    routeLabel: string;
    jupiterUrl: string;
    rawQuoteResponse?: Record<string, unknown>;
    source: string;
    quotedAt: string;
  };
  errorCode?: JupiterErrorCode;
  error?: string;
}

export interface BackendJupiterPrepareResponse {
  ok: boolean;
  swapTransaction?: string;
  lastValidBlockHeight?: number | null;
  networkFeeLamports?: number | null;
  prioritizationFeeLamports?: number | null;
  preparedAt?: string;
  errorCode?: JupiterErrorCode;
  error?: string;
}

export async function queryBackendAgent(
  prompt: string,
  messages: Array<{ role: 'user' | 'agent'; content: string }> = [],
  swapPair?: { fromToken?: TokenSymbol; toToken?: string; assetKey?:string; inputMint?:string }
): Promise<BackendAgentResponse> {
  const res = await fetch('/api/v1/agent', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      prompt,
      messages,
      fromToken: swapPair?.fromToken,
      toToken: swapPair?.toToken, assetKey:swapPair?.assetKey,inputMint:swapPair?.inputMint,
    }),
    signal: AbortSignal.timeout(50_000),
  });
  return (await res.json()) as BackendAgentResponse;
}

export async function fetchBackendVerification(symbol: TokenSymbol): Promise<BackendVerificationResponse | null> {
  try {
    const res = await fetch(`/api/v1/verification/${encodeURIComponent(symbol)}`);
    if (!res.ok) return null;
    return (await res.json()) as BackendVerificationResponse;
  } catch {
    return null;
  }
}

export async function fetchBackendJupiterQuote(
  inputMint: string,
  key: string,
  amount: number,
  slippageBps = 50,
  signal?: AbortSignal
): Promise<BackendJupiterQuoteResponse> {
  const params = new URLSearchParams({
    inputMint,
    key,
    amount: String(amount),
    slippageBps: String(slippageBps),
  });
  const res = await fetch(`/api/v1/swap/quote?${params.toString()}`, { signal });
  return (await res.json()) as BackendJupiterQuoteResponse;
}

export interface BackendWalletBalancesResponse {
  payerStatus?: 'ready'|'missing'|'unsupported'|'unavailable';
  sources?: import('../types/market').BalanceSources;
  ok: boolean;
  network?: 'devnet' | 'mainnet-beta';
  enableMainnetTx?: boolean;
  address?: string;
  balances?: Record<TokenSymbol, number | null>;
  holdings?: WalletHolding[];
  fetchedAt?: string | null;
  error?: string;
}

export interface BackendHealthResponse {
  ok: boolean;
  solanaNetwork?: 'devnet' | 'mainnet-beta';
  enableMainnetTx?: boolean;
  jupiterSupportedOnActiveNetwork?: boolean;
}

export interface BackendBlockhashResponse {
  ok: boolean;
  network?: 'devnet' | 'mainnet-beta';
  blockhash?: string | null;
  lastValidBlockHeight?: number | null;
  error?: string;
}

export async function fetchBackendHealth(): Promise<BackendHealthResponse | null> {
  try {
    const res = await fetch('/api/v1/health', { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) return null;
    return (await res.json()) as BackendHealthResponse;
  } catch {
    return null;
  }
}

export async function fetchSolanaLatestBlockhash(): Promise<BackendBlockhashResponse> {
  const res = await fetch('/api/v1/wallet/blockhash');
  return (await res.json()) as BackendBlockhashResponse;
}

export interface BackendTxSendResponse {
  ok: boolean;
  signature?: string;
  submittedAt?: string;
  error?: string;
}

export interface BackendTxStatusResponse {
  ok: boolean;
  signature?: string;
  found?: boolean;
  confirmationStatus?: 'processed' | 'confirmed' | 'finalized' | null;
  err?: unknown;
  slot?: number | null;
  checkedAt?: string;
  error?: string;
}

export async function fetchBackendWalletBalances(
  address: string, signal?: AbortSignal, scope?: 'swap'
): Promise<BackendWalletBalancesResponse> {
  const res = await fetch(`/api/v1/wallet/${encodeURIComponent(address)}${scope==='swap'?'?scope=swap':''}`, {
    cache:'no-store',
    signal: AbortSignal.any([AbortSignal.timeout(15_000), ...(signal ? [signal] : [])]),
  });
  return (await res.json()) as BackendWalletBalancesResponse;
}

export async function submitSignedSolanaTx(
  signedTransaction: string
): Promise<BackendTxSendResponse> {
  const res = await fetch('/api/v1/wallet/tx/send', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ signedTransaction }),
  });
  return (await res.json()) as BackendTxSendResponse;
}

export async function fetchSolanaTxStatus(
  signature: string
): Promise<BackendTxStatusResponse> {
  const res = await fetch(`/api/v1/wallet/tx/${encodeURIComponent(signature)}`, { signal: AbortSignal.timeout(12_000) });
  return (await res.json()) as BackendTxStatusResponse;
}

export interface BackendJupiterSimulateResponse {
  ok: boolean;
  network?: string;
  networkFeeLamports?: number | null;
  prioritizationFeeLamports?: number | null;
  simulated?: boolean;
  err?: unknown;
  unitsConsumed?: number | null;
  logs?: string[];
  slot?: number | null;
  routeVerified?: boolean;
  simulatedAt?: string;
  errorCode?: JupiterErrorCode;
  error?: string;
}

// A previous server build can keep running while Vite replaces the client.
export function simulationProblem(res: BackendJupiterSimulateResponse): string | null {
  if (!res?.ok) return res?.error || 'Simulation endpoint unavailable.';
  if (!res.network)
    return 'Simulation network missing. Restart the AfterHours backend and refresh the quote.';
  if (res.network !== 'mainnet-beta') return 'Simulation network mismatch. Mainnet required.';
  if (res.simulated !== true) return 'Simulation was not confirmed by the server.';
  if (!Number.isSafeInteger(res.slot) || !(res.slot! > 0)) return 'Simulation slot unavailable.';
  const err = res.err;
  if (err !== null && !(typeof err === 'string' && err.trim()) &&
      !(err && typeof err === 'object' && !Array.isArray(err) && Object.keys(err).length))
    return 'RPC execution result missing or malformed.';
  if (res.routeVerified !== (err === null)) return 'Route status conflicts with the RPC result.';
  if (res.networkFeeLamports != null && (!Number.isSafeInteger(res.networkFeeLamports) || res.networkFeeLamports <= 0))
    return 'Network fee invalid. Refresh the quote.';
  return null;
}

export async function simulateDevnetSpend(userPublicKey:string, token:string, atomicAmount:string) {
  const res=await fetch('/api/v1/wallet/simulate-devnet',{
    method:'POST',headers:{'Content-Type':'application/json'},signal:AbortSignal.timeout(20000),
    body:JSON.stringify({userPublicKey,token,atomicAmount}),
  });
  const data=await res.json().catch(()=>null);
  if (!res.ok || !data?.ok) throw new Error(data?.error??'Devnet test unavailable. Restart the backend.');
  if (data.network!=='devnet' || data.kind!=='self-transfer' || data.userPublicKey!==userPublicKey ||
      data.token!==token || data.atomicAmount!==atomicAmount || data.routeVerified!==false ||
      data.simulated!==true || !Number.isSafeInteger(data.slot) || data.slot<=0 ||
      !Number.isSafeInteger(data.networkFeeLamports) || data.networkFeeLamports<=0 || data.err===undefined)
    throw new Error('Devnet result unverified. Refresh and try again.');
  return data as BackendJupiterSimulateResponse;
}

export async function simulateBackendJupiterSwap(
  quoteResponse: Record<string, unknown>,
  userPublicKey: string
): Promise<BackendJupiterSimulateResponse> {
  const res = await fetch('/api/v1/swap/simulate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ quoteResponse, userPublicKey }),
  });
  const body = await res.json().catch(()=>null);
  if (!res.ok || !body || typeof body!=='object') return {ok:false,
    error:typeof body?.error==='string' ? body.error : 'Simulation service unavailable (HTTP '+res.status+').'};
  return body as BackendJupiterSimulateResponse;
}

export async function prepareBackendJupiterSwap(
  quoteResponse: Record<string, unknown>,
  userPublicKey: string
): Promise<BackendJupiterPrepareResponse> {
  const res = await fetch('/api/v1/swap/prepare', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ quoteResponse, userPublicKey }),
  });
  return (await res.json()) as BackendJupiterPrepareResponse;
}
