export type TokenSymbol = 'SOL' | 'PAXG' | 'NVDAx' | 'TSLAx' | 'USDC' | 'USDT';

export type DataSourceMode = 'live' | 'unavailable' | 'stale' | 'unverified';

export type FeedStatus = 'LIVE' | 'UPDATED' | 'STALE' | 'OFFLINE' | 'PARTIAL';
export type AssetFreshness = 'LIVE' | 'UPDATED' | 'STALE' | 'UNAVAILABLE' | 'UNVERIFIED' | 'PENDING' | 'FAILED';

export interface MarketSession {
  tokenVenueStatus: string;
  underlyingMarketStatus: string;
  label: string;
}

export type AllocationPercent = 10 | 15 | 25 | 50 | 100;

export interface SparklinePoint {
  ts?: number;
  time: string;
  price: number;
}

export interface VerificationMetrics {
  trustScore: number | null;
  poolLiquidityUsd: number | null;
  volume24hUsd: number | null;
  source: DataSourceMode;
}

export interface MarketAsset {
  symbol: TokenSymbol;
  name: string;
  shortLabel: string;
  category: 'Gold' | 'Stock' | 'Crypto' | 'Stablecoin';
  coingeckoId: string;
  solanaMint: string | null;
  available?: boolean;
  unavailableReason?: string;
  freshness: AssetFreshness;
  priceUsd: number | null;
  change24h: number | null;
  marketCapUsd?: number | null;
  high24hUsd?: number | null;
  low24hUsd?: number | null;
  marketSession?: MarketSession;
  priceDirection?: 'up' | 'down' | null;
  cexSpreadPct: number | null;
  sparkline: SparklinePoint[];
  verification: VerificationMetrics;
  source: DataSourceMode;
  lastUpdated: string | null;
}

export interface RecommendedAction {
  fromToken: TokenSymbol;
  toToken: TokenSymbol;
  allocationPct: AllocationPercent;
  title: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'agent';
  timestamp: string;
  content: string;
  bullets?: string[];
  recommendationText?: string;
  action?: RecommendedAction;
  dataSource: DataSourceMode;
  provider?: string;
  toolsUsed?: string[];
  briefingId?: string;
  dataTimestamp?: string;
  warning?: string;
  retryPrompt?: string;
}

export interface SwapQuote {
  assetKey?: string;
  minimumOutput?: number;
  fromToken: TokenSymbol;
  toToken: string;
  inputMint?: string;
  outputMint?: string;
  inputAmount: number;
  estimatedOutput: number;
  slippagePct: number;
  routeLabel: string;
  jupiterUrl: string;
  priceImpactPct: number | null;
  source: DataSourceMode | 'jupiter-live';
  quotedAt?: string;
  rawQuoteResponse?: Record<string, unknown>;
}

export interface WalletHolding {
  mint: string;
  program: 'native' | 'spl-token' | 'token-2022';
  symbol: string | null;
  name: string;
  decimals: number;
  balance: number;
  verified: boolean;
  isTestnetToken: boolean;
  network: 'devnet' | 'mainnet-beta';
}

export type BalanceSource = WalletHolding['program'];
export type BalanceStatus = 'Live' | 'Stale' | 'Unavailable' | 'Pending' | 'Unverified' | 'Failed';
export type BalanceSources = Record<BalanceSource, {
  status: BalanceStatus;
  observedAt: string | null;
}>;

export interface WalletState {
  sources?: BalanceSources;
  connected: boolean;
  address: string;
  shortAddress: string;
  providerName: string;
  providerId?: 'phantom' | 'solflare' | null;
  balances: Record<TokenSymbol, number | null>;
  holdings: WalletHolding[];
}
