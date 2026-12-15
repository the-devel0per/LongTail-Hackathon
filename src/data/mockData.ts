import type {
  ChatMessage,
  MarketAsset,
  TokenSymbol,
  WalletState,
} from '../types/market';

export const FEATURED_MARKET_SYMBOLS: TokenSymbol[] = ['PAXG', 'NVDAx', 'TSLAx'];

export const SUGGESTED_PROMPTS: string[] = [
  'Investigate RWA alerts and venue gaps',
  'Explain latest market briefing',
  'Scan Top RWA movers after-hours',
  'Any unusual RWA volume spikes?',
];

const emptyObservation = () => ({
  available: false, freshness: 'PENDING' as const, priceUsd: null, change24h: null,
  marketCapUsd: null, high24hUsd: null, low24hUsd: null, cexSpreadPct: null,
  sparkline: [], source: 'unavailable' as const, lastUpdated: null,
  verification: { trustScore: null, poolLiquidityUsd: null, volume24hUsd: null, source: 'unavailable' as const },
});

export const INITIAL_MARKETS: Record<TokenSymbol, MarketAsset> = {
  SOL: {
    symbol: 'SOL',
    name: 'Solana',
    shortLabel: 'SOL',
    category: 'Crypto',
    coingeckoId: 'solana',
    solanaMint: 'So11111111111111111111111111111111111111112',
    ...emptyObservation(),
  },
  PAXG: {
    symbol: 'PAXG',
    name: 'PAX Gold (global reference)',
    shortLabel: 'PAXG',
    category: 'Gold',
    coingeckoId: 'pax-gold',
    solanaMint: null,
    ...emptyObservation(),
  },
  NVDAx: {
    symbol: 'NVDAx',
    name: 'NVIDIA xStock',
    shortLabel: 'NVDAx',
    category: 'Stock',
    coingeckoId: 'nvidia-xstock',
    solanaMint: 'Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh',
    ...emptyObservation(),
  },
  TSLAx: {
    symbol: 'TSLAx',
    name: 'Tesla xStock',
    shortLabel: 'TSLAx',
    category: 'Stock',
    coingeckoId: 'tesla-xstock',
    solanaMint: 'XsDoVfqeBukxuZHWhdvWHBhgEHjGNst4MLodqsJHzoB',
    ...emptyObservation(),
  },
  USDT: {
    symbol: 'USDT', name: 'Tether USD', shortLabel: 'USDT', category: 'Stablecoin',
    coingeckoId: 'tether', solanaMint: 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB',
    ...emptyObservation(),
  },
  USDC: {
    symbol: 'USDC',
    name: 'USD Coin',
    shortLabel: 'USDC',
    category: 'Stablecoin',
    coingeckoId: 'usd-coin',
    solanaMint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
    ...emptyObservation(),
  },
};

export const INITIAL_MESSAGES: ChatMessage[] = [
  {
    id: 'msg-welcome',
    role: 'agent',
    timestamp: new Date().toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }),
    content: 'Ask about tokenized markets, unusual price moves or a Jupiter route.',
    bullets: [
      'Compare xStocks with available equity references.',
      'Check the feed status and timestamps before acting on a briefing.',
    ],
    dataSource: 'unavailable',
    provider: 'welcome',
  },
];

export const INITIAL_WALLET: WalletState = {
  connected: false,
  address: '',
  shortAddress: '',
  providerName: '',
  balances: {
    SOL: null,
    PAXG: null,
    NVDAx: null,
    TSLAx: null,
    USDC: null, USDT: null,
  },
  holdings: [],
};
