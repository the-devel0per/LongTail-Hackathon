import type { QuoteNotice } from '../services/swapAssets';
import { SELL, type Equity, type RankingState } from '../services/swapAssets';

export interface SelectedBuyAsset {
  id: string;
  symbol: string;
  name: string;
  image: string | null;
  category: string;
  solanaMint: string | null;
  contractAddress: string | null;
  contractNetwork: string | null;
  priceUsd: number | null;
  reason: string;
}
import { create } from 'zustand';
import {
  INITIAL_MARKETS,
  INITIAL_MESSAGES,
  INITIAL_WALLET,
} from '../data/mockData';
import {
  fetchCoinGeckoMarkets,
  mapBackendAssetToPatch,
  pingCoinGeckoProxy,
  type BackendSnapshotPayload,
  type BackendTickPayload,
  type PingResult,
} from '../services/coingecko';
import {
  fetchBackendHealth,
  fetchBackendRwaIntelligence,
  fetchBackendWalletBalances,
  queryBackendAgent,
  type BackendRwaAssetSummary,
} from '../services/backendApi';
import {
  fetchDiscoveredRwas,
  type DiscoveredRwaAsset,
  type RwaCategory,
} from '../services/rwaApi';
import {
  connectSolanaWallet,
  disconnectSolanaWallet,
  shortenAddress,
  subscribeWalletEvents,
  type WalletProviderId,
} from '../services/solanaWallet';

import { MAX_BALANCE_AGE, mergeBalances, spendable } from '../services/walletBalanceState';

let connectionId = 0;
let balanceRequest: AbortController | null = null;
let expiryTimer: ReturnType<typeof setTimeout> | undefined;
function invalidateBalances() {
  balanceRequest?.abort();
  balanceRequest = null;
  clearTimeout(expiryTimer);
}

let unsubscribeWalletListener: (() => void) | null = null;
import type {
  AllocationPercent,
  ChatMessage,
  DataSourceMode,
  FeedStatus,
  MarketAsset,
  SwapQuote,
  TokenSymbol,
  WalletState,
} from '../types/market';

export type TickerLimit = 5 | 10 | 20 | 50;
export type RwaDiscoveryStatus =
  | 'idle'
  | 'loading'
  | 'loaded'
  | 'auth_error'
  | 'plan_restriction'
  | 'rate_limited'
  | 'error';

function readInitialTickerLimit(): TickerLimit {
  try {
    const raw = window.sessionStorage.getItem('ah_ticker_limit');
    if (raw === '5' || raw === '10' || raw === '20' || raw === '50') {
      return Number(raw) as TickerLimit;
    }
  } catch {
    // ignore storage errors
  }
  return 10;
}

function marketSummary(markets: Record<TokenSymbol, MarketAsset>) {
  // USDT is a wallet and routing asset outside the dashboard feed.
  const rows = Object.values(markets).filter(a=>a.symbol!=='USDT');
  const fresh = rows.filter(a => a.available);
  const feedStatus: FeedStatus = fresh.length === 0
    ? rows.some(a => a.freshness === 'STALE') ? 'STALE' : 'OFFLINE'
    : fresh.length < rows.length ? 'PARTIAL'
    : fresh.every(a => a.freshness === 'LIVE') ? 'LIVE' : 'UPDATED';
  const dataSource: DataSourceMode = fresh.length ? 'live' : feedStatus === 'STALE' ? 'stale' : 'unavailable';
  const times = rows.flatMap(a => a.lastUpdated ? [Date.parse(a.lastUpdated)] : []).filter(Number.isFinite);
  return { markets, feedStatus, dataSource, lastSyncedAt: times.length ? new Date(Math.max(...times)).toISOString() : null };
}

interface AfterHoursState {
  expireMarkets: () => void;
  markets: Record<TokenSymbol, MarketAsset>;
  selectedMarketSymbol: TokenSymbol;
  dataSource: DataSourceMode;
  feedStatus: FeedStatus;
  wsConnected: boolean;
  apiEndpointLabel: string;
  apiError: string | null;
  pingStatus: PingResult | null;
  isSyncingMarkets: boolean;
  lastSyncedAt: string | null;

  messages: ChatMessage[];
  isAgentThinking: boolean;

  fromToken: TokenSymbol;
  toToken: string;
  selectedBuyAsset: SelectedBuyAsset | null;
  equities: Equity[];
  ranking: RankingState;
  initialSelection: boolean;
  allocationPct: AllocationPercent;
  tradeRevision: number;
  swapAmount: string;
  slippageBps: number;
  quoteNotice: QuoteNotice|null;
  liveQuote: SwapQuote | null;
  recommendationTitle: string;

  walletSession: number;
  wallet: WalletState;
  solanaNetwork: 'devnet' | 'mainnet-beta';
  enableMainnetTx: boolean;
  walletProviderId: WalletProviderId | null;
  walletConnecting: boolean;
  walletBalancesLoading: boolean;
  walletError: string | null;
  walletBalancesFetchedAt: string | null;

  isSwapModalOpen: boolean;
  isWalletModalOpen: boolean;
  isApiModalOpen: boolean;
  isRwaExplorerOpen: boolean;
  rwaModalReturnToExplorer: boolean;
  rwaExplorerFilter: {
    search: string;
    category: 'All RWA' | RwaCategory;
    sortBy: 'volume' | 'price' | 'change';
    sortDir: 'asc' | 'desc';
    scrollTop: number;
  };
  discoveredRwas: DiscoveredRwaAsset[];
  rwaDiscoveryUpdatedAt: string | null;
  discoveryPartial: boolean;
  rwaDiscoveryStatus: RwaDiscoveryStatus;
  rwaDiscoveryError: string | null;
  rwaComparisonBySymbol: Record<string, BackendRwaAssetSummary>;
  registryState: 'pending' | 'ready' | 'failed';
  tickerLimit: TickerLimit;
  activeRwaAsset: DiscoveredRwaAsset | null;

  selectMarket: (symbol: TokenSymbol) => void;
  setFromToken: (symbol: TokenSymbol) => void;
  setToToken: (key: string) => void;
  setAllocationPct: (pct: AllocationPercent) => void;
  setSwapAmount: (amount: string) => void;
  setSlippageBps: (bps: number) => void;
  setLiveQuote: (quote: SwapQuote | null, notice?: QuoteNotice|null) => void;
  sendPrompt: (prompt: string) => void;
  clearChat: () => void;
  syncMarkets: (force?: boolean) => Promise<void>;
  applyStreamSnapshot: (snap: BackendSnapshotPayload) => void;
  applyStreamTick: (tick: BackendTickPayload) => void;
  markStreamDisconnected: () => void;
  pingApi: () => Promise<void>;
  connectWallet: (providerId: WalletProviderId) => Promise<void>;
  disconnectWallet: () => Promise<void>;
  refreshWalletBalances: () => Promise<void>;
  setSwapModalOpen: (open: boolean) => void;
  setWalletModalOpen: (open: boolean) => void;
  setApiModalOpen: (open: boolean) => void;
  setDiscoveredRwas: (assets: DiscoveredRwaAsset[], updatedAt?: string) => void;
  loadRwaDiscovery: (force?: boolean) => Promise<void>;
  setTickerLimit: (limit: TickerLimit) => void;
  openRwaExplorer: () => void;
  closeRwaExplorer: () => void;
  setRwaExplorerFilter: (
    patch: Partial<AfterHoursState['rwaExplorerFilter']>
  ) => void;
  openRwaModal: (asset: DiscoveredRwaAsset, fromExplorer?: boolean) => void;
  closeRwaModal: () => void;
}

export const useAfterHoursStore = create<AfterHoursState>((set, get) => ({
  markets: INITIAL_MARKETS,
  selectedMarketSymbol: 'PAXG',
  dataSource: 'unavailable',
  feedStatus: 'OFFLINE',
  wsConnected: false,
  apiEndpointLabel: 'Connecting to CoinGecko...',
  apiError: null,
  pingStatus: null,
  isSyncingMarkets: false,
  lastSyncedAt: null,

  messages: INITIAL_MESSAGES,
  isAgentThinking: false,

  fromToken: 'SOL',
  toToken: '', selectedBuyAsset: null, equities: [], ranking: 'pending', initialSelection:true,
  allocationPct: 15,
  tradeRevision: 0,
  swapAmount: '',
  slippageBps: 50,
  quoteNotice: null,
  liveQuote: null,
  recommendationTitle: 'Safety Rotate',

  walletSession: 0,
  wallet: INITIAL_WALLET,
  solanaNetwork: 'devnet',
  enableMainnetTx: false,
  walletProviderId: null,
  walletConnecting: false,
  walletBalancesLoading: false,
  walletError: null,
  walletBalancesFetchedAt: null,

  isSwapModalOpen: false,
  isWalletModalOpen: false,
  isApiModalOpen: false,
  isRwaExplorerOpen: false,
  rwaModalReturnToExplorer: false,
  rwaExplorerFilter: {
    search: '',
    category: 'All RWA',
    sortBy: 'volume',
    sortDir: 'desc',
    scrollTop: 0,
  },
  discoveredRwas: [],
  rwaDiscoveryUpdatedAt: null,
  discoveryPartial: false,
  rwaDiscoveryStatus: 'idle',
  rwaDiscoveryError: null,
  rwaComparisonBySymbol: {},
  registryState: 'pending',
  tickerLimit: readInitialTickerLimit(),
  activeRwaAsset: null,

  // Browsing an asset does not change the user's swap intent.
  selectMarket: (symbol) => set({ selectedMarketSymbol: symbol }),

  setFromToken: (symbol) => set(state => {
    if (!SELL.includes(symbol) || symbol===state.fromToken || state.isSwapModalOpen) return state;
    return {fromToken:symbol, equities:[], ranking:'pending', liveQuote:null, swapAmount:'', selectedBuyAsset:null};
  }),
  setToToken: key => set(state=>{
    if (state.isSwapModalOpen || !state.equities.some(a=>a.key===key && a.expiresAt>Date.now())) return state;
    return {toToken:key,initialSelection:false,liveQuote:null,selectedBuyAsset:null};
  }),

  setAllocationPct: (pct) =>
    set((state) => {
      const balance = spendable(state.wallet, state.fromToken);
      const computed =
        balance !== null && balance > 0 ? String(Number(((balance * pct) / 100).toFixed(6))) : state.swapAmount;
      return {
        allocationPct: pct,
        swapAmount: computed,
      };
    }),

  setSwapAmount: (amount) => set(s => s.swapAmount === amount ? s : { swapAmount: amount, liveQuote: null }),
  setSlippageBps: (bps) => set(s => s.slippageBps === bps ? s : { slippageBps: bps, liveQuote: null }),
  setLiveQuote: (quote,notice=null) => set({ liveQuote: quote, quoteNotice:notice }),

  sendPrompt: (rawPrompt) => {
    const prompt = rawPrompt.trim();
    if (!prompt || get().isAgentThinking) return;

    const now = new Date();
    const timestamp = `${String(now.getUTCHours()).padStart(2, '0')}:${String(now.getUTCMinutes()).padStart(2, '0')} UTC`;
    const recentHistory = get()
      .messages.slice(-6)
      .map((m) => ({ role: m.role, content: m.content }));

    const userMsg: ChatMessage = {
      id: `msg-user-${Date.now()}`,
      role: 'user',
      timestamp,
      content: prompt,
      dataSource: get().dataSource,
    };

    set((state) => ({
      messages: [...state.messages, userMsg],
      isAgentThinking: true,
    }));

    void (async () => {
      try {
        const { fromToken, toToken } = get();
        const buy=get().equities.find(a=>a.key===toToken);
        const fixed=Object.values(INITIAL_MARKETS).find(a=>a.solanaMint===buy?.solanaMint && a.coingeckoId===buy?.id);
        const res = await queryBackendAgent(prompt, recentHistory, buy ? {fromToken,toToken:buy.symbol,assetKey:buy.key,
          inputMint:INITIAL_MARKETS[fromToken].solanaMint??undefined} : undefined);
        if (!res.ok || !res.content) {
          throw new Error(res.error || 'Agent backend returned an empty response.');
        }

        // A symbol-only suggestion cannot switch product or override a newer selection.
        const action = res.action && fixed && res.action.fromToken===fromToken &&
          res.action.toToken===fixed.symbol && get().toToken===toToken && get().fromToken===fromToken &&
          !get().isSwapModalOpen && buy && buy.expiresAt>Date.now() ? res.action : undefined;

        const reply: ChatMessage = {
          id: res.id || `msg-agent-${Date.now()}`,
          role: 'agent',
          timestamp: res.timestamp
            ? new Date(res.timestamp).toLocaleTimeString([], {
                hour: '2-digit',
                minute: '2-digit',
                hour12: false,
              })
            : timestamp,
          content: res.content,
          bullets: res.bullets,
          recommendationText: res.recommendationText,
          action,
          dataSource: res.feedStatus === 'LIVE' || res.feedStatus === 'UPDATED' ? 'live' :
            res.feedStatus === 'STALE' ? 'stale' : 'unverified',
          provider: res.provider,
          toolsUsed: res.toolsUsed,
          briefingId: res.briefingId,
          dataTimestamp: res.dataTimestamp,
          warning: res.warning,
        };

        set((state) => {
          const nextFrom = action ? action.fromToken : state.fromToken;
          const nextTo = state.toToken;
          const nextAlloc = action ? action.allocationPct : state.allocationPct;
          const bal = spendable(state.wallet, nextFrom);
          const nextSwapAmount =
            action && bal !== null && bal > 0
              ? String(Number(((bal * nextAlloc) / 100).toFixed(6)))
              : action ? '' : state.swapAmount;

          return {
            messages: [...state.messages, reply],
            isAgentThinking: false,
            fromToken: nextFrom,
            toToken: nextTo,
            allocationPct: nextAlloc,
            swapAmount: nextSwapAmount,
            liveQuote: action ? null : state.liveQuote,
            recommendationTitle: action ? action.title : state.recommendationTitle,
          };
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to reach AI Macro Agent backend.';
        const errReply: ChatMessage = {
          id: `msg-agent-err-${Date.now()}`,
          role: 'agent',
          timestamp,
          content: `Macro Agent request failed: ${msg}`,
          dataSource: get().dataSource,
          provider: 'error',
          retryPrompt: prompt,
        };
        set((state) => ({
          messages: [...state.messages, errReply],
          isAgentThinking: false,
        }));
      }
    })();
  },

  clearChat: () =>
    set(state => ({
      messages: INITIAL_MESSAGES,
      isAgentThinking: false,
      liveQuote: state.liveQuote,
      allocationPct: 15,
      recommendationTitle: 'Safety Rotate',
    })),

  syncMarkets: async (force = false) => {
    if (get().isSyncingMarkets) return;
    set({ isSyncingMarkets: true, apiError: null });

    try {
      const [snap, health, rwaIntel] = await Promise.all([
        fetchCoinGeckoMarkets(force),
        fetchBackendHealth(),
        fetchBackendRwaIntelligence(),
      ]);
      if (health?.solanaNetwork && health.solanaNetwork !== get().solanaNetwork) {
        invalidateBalances();
        set((state) => ({
          walletSession: state.walletSession + 1,
          wallet: { ...state.wallet, balances: { ...INITIAL_WALLET.balances }, holdings: [], sources: undefined },
          solanaNetwork: health.solanaNetwork!,
          enableMainnetTx: Boolean(health.enableMainnetTx),
          walletBalancesFetchedAt: null,
          walletBalancesLoading: false,
          walletError: null,
          liveQuote: null,
          swapAmount: '',
        }));
        void get().refreshWalletBalances();
      } else if (health?.solanaNetwork) {
        set({
          solanaNetwork: health.solanaNetwork,
          enableMainnetTx: Boolean(health.enableMainnetTx),
        });
      }
      if (Array.isArray(rwaIntel?.assets)) {
        const bySymbol: Record<string, BackendRwaAssetSummary> = {};
        for (const item of rwaIntel.assets) {
          const expected = INITIAL_MARKETS[item.symbol as TokenSymbol];
          if (!expected || expected.symbol !== item.symbol) continue;
          // Reject ambiguous records regardless of response order.
          bySymbol[item.symbol] = bySymbol[item.symbol] || item.coingeckoId !== expected.coingeckoId
            ? { ...item, identity: 'conflicting', isSolanaVerified: false, quoteSupported: false,
                poolEvidence: undefined, premiumDiscountPct: null, referencePriceUsd: null }
            : item;
        }
        set({ rwaComparisonBySymbol: bySymbol, registryState: 'ready' });
      } else {
        set({ rwaComparisonBySymbol: {}, registryState: 'failed' });
      }
      get().applyStreamSnapshot(snap);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to reach CoinGecko proxy';
      get().markStreamDisconnected();
      set({ apiError: message, rwaComparisonBySymbol: {}, registryState: 'failed' });
    } finally {
      set({ isSyncingMarkets: false });
    }
  },

  expireMarkets: () => set(state => {
    const markets = { ...state.markets };
    let changed = false;
    for (const asset of Object.values(markets)) {
      if (asset.available && asset.lastUpdated && Date.now() - Date.parse(asset.lastUpdated) >= 90_000) {
        markets[asset.symbol] = { ...asset, ...INITIAL_MARKETS[asset.symbol],
          lastUpdated: asset.lastUpdated, source: 'stale', freshness: 'STALE' };
        changed = true;
      }
    }
    return changed ? marketSummary(markets) : state;
  }),

  applyStreamSnapshot: (snap) =>
    set((state) => {
      const merged: Record<TokenSymbol, MarketAsset> = { ...state.markets };
      if (snap.assets) {
        (Object.keys(snap.assets) as TokenSymbol[]).forEach((sym) => {
          const entry = snap.assets[sym];
          if (entry && merged[sym]) {
            merged[sym] = {
              ...merged[sym],
              ...mapBackendAssetToPatch(entry, merged[sym]),
            };
          }
        });
      }

      for (const asset of Object.values(merged)) {
        const status = snap.coverage?.[asset.symbol];
        if (!asset.lastUpdated && status && !snap.assets?.[asset.symbol]) {
          merged[asset.symbol] = { ...asset, freshness: status };
        }
      }
      return {
        ...marketSummary(merged),
        wsConnected: snap.wsConnected,
        apiEndpointLabel: snap.endpoint || state.apiEndpointLabel,
        apiError: snap.error ?? null,
      };
    }),

  applyStreamTick: (tick) =>
    set((state) => {
      const sym = tick.asset?.symbol;
      if (!sym || !state.markets[sym]) return state;
      const markets = {
        ...state.markets,
        [sym]: {
          ...state.markets[sym],
          ...mapBackendAssetToPatch(tick.asset, state.markets[sym]),
        },
      };
      return { ...marketSummary(markets), wsConnected: tick.wsConnected };
    }),

  markStreamDisconnected: () =>
    set((state) => {
      const markets = { ...state.markets };
      for (const asset of Object.values(markets)) {
        if (asset.freshness === 'LIVE') markets[asset.symbol] = { ...asset, freshness: 'UPDATED' };
        if (asset.freshness === 'PENDING') markets[asset.symbol] = { ...asset, freshness: 'FAILED' };
      }
      return { ...marketSummary(markets), wsConnected: false, apiError: 'Market stream disconnected. Reconnecting.' };
    }),

  pingApi: async () => {
    const pingStatus = await pingCoinGeckoProxy();
    set({ pingStatus });
  },

  connectWallet: async (providerId) => {
    if (get().walletConnecting) return;
    const id = ++connectionId;
    set({ walletConnecting: true, walletError: null });
    try {
      const conn = await connectSolanaWallet(providerId);
      if (id !== connectionId) return;
      invalidateBalances();
      if (unsubscribeWalletListener) {
        unsubscribeWalletListener();
        unsubscribeWalletListener = null;
      }
      unsubscribeWalletListener = subscribeWalletEvents(conn.providerId, {
        onAccountChanged: (nextAddr) => {
          if (id !== connectionId) return;
          if (!nextAddr) {
            void get().disconnectWallet();
            return;
          }
          invalidateBalances();
          set((state) => ({
            swapAmount: '',
            liveQuote: null,
            walletSession: state.walletSession + 1,
            wallet: {
              ...state.wallet,
              sources: undefined,
              address: nextAddr,
              shortAddress: shortenAddress(nextAddr),
              balances: { ...INITIAL_WALLET.balances },
              holdings: [],
            },
            walletBalancesFetchedAt: null,
          }));
          void get().refreshWalletBalances();
        },
        onDisconnect: () => {
          if (id === connectionId) void get().disconnectWallet();
        },
      });
      set({
        walletBalancesFetchedAt: null,
        walletSession: get().walletSession + 1,
        wallet: {
          connected: true,
          address: conn.address,
          shortAddress: conn.shortAddress,
          providerName: conn.providerName,
          providerId: conn.providerId,
          balances: { ...INITIAL_WALLET.balances },
          holdings: [],
        },
        walletProviderId: conn.providerId,
        walletConnecting: false,
        walletError: null,
      });
      await get().refreshWalletBalances();
    } catch (err) {
      if (id !== connectionId) return;
      set({
        walletConnecting: false,
        walletError: err instanceof Error ? err.message : 'Failed to connect Solana wallet.',
      });
    }
  },

  disconnectWallet: async () => {
    connectionId++;
    if (unsubscribeWalletListener) {
      unsubscribeWalletListener();
      unsubscribeWalletListener = null;
    }
    const providerId = get().walletProviderId;
    invalidateBalances();
    set({
      walletSession: get().walletSession + 1,
      wallet: { ...INITIAL_WALLET, balances: { ...INITIAL_WALLET.balances }, holdings: [] },
      walletProviderId: null,
      walletConnecting: false,
      walletBalancesLoading: false,
      walletError: null,
      walletBalancesFetchedAt: null,
      swapAmount: '',
      liveQuote: null,
    });
    await disconnectSolanaWallet(providerId);
  },

  refreshWalletBalances: async () => {
    const { wallet, walletSession, walletProviderId, solanaNetwork } = get();
    if (!wallet.connected || !wallet.address) return;
    invalidateBalances();
    const request = new AbortController();
    balanceRequest = request;
    const current = () => {
      const state = get();
      return request === balanceRequest && state.walletSession === walletSession &&
        state.wallet.address === wallet.address && state.walletProviderId === walletProviderId &&
        state.solanaNetwork === solanaNetwork;
    };
    set({ wallet: mergeBalances(wallet, solanaNetwork, null, 'Pending'), walletBalancesLoading: true, walletError: null });
    let response = null;
    try {
      response = await fetchBackendWalletBalances(wallet.address, request.signal);
    } catch {
      // Preserve successful observations from this session only.
    }
    if (!current()) return;
    const next = mergeBalances(wallet, solanaNetwork, response, response?.ok ? 'Unverified' : 'Failed');
    const observations = Object.values(next.sources);
    const times = observations.flatMap(o => o.observedAt ? [Date.parse(o.observedAt)] : []);
    const complete = observations.every(o => o.status === 'Live');
    set({
      wallet: next,
      walletBalancesLoading: false,
      walletBalancesFetchedAt: times.length ? new Date(Math.max(...times)).toISOString() : null,
      walletError: complete ? null : response?.ok
        ? 'Incomplete wallet data. Check individual balances and refresh.'
        : 'Balance refresh failed. Check the connection and retry.',
    });

    // One-shot expiry, without polling the provider.
    const expire = () => {
      if (!current()) return;
      const now = Date.now();
      const sources = { ...get().wallet.sources! };
      let remaining = Infinity;
      let changed = false;
      for (const key of Object.keys(sources) as Array<keyof typeof sources>) {
        const source = sources[key];
        if (source.status !== 'Live' || !source.observedAt) continue;
        const delay = Date.parse(source.observedAt) + MAX_BALANCE_AGE - now;
        if (delay <= 0) {
          sources[key] = { ...source, status: 'Stale' };
          changed = true;
        } else remaining = Math.min(remaining, delay);
      }
      if (changed) set((state) => ({ wallet: { ...state.wallet, sources } }));
      if (Number.isFinite(remaining)) expiryTimer = setTimeout(expire, remaining);
    };
    expire();
  },

  setSwapModalOpen: (open) => set({ isSwapModalOpen: open }),
  setWalletModalOpen: (open) => set({ isWalletModalOpen: open }),
  setApiModalOpen: (open) => set({ isApiModalOpen: open }),
  setDiscoveredRwas: (assets, updatedAt) =>
    set((state) => ({
      discoveredRwas: assets,
      rwaDiscoveryUpdatedAt: updatedAt ?? state.rwaDiscoveryUpdatedAt,
      rwaDiscoveryStatus: 'loaded',
      rwaDiscoveryError: null,
    })),
  loadRwaDiscovery: async (force = false) => {
    const state = get();
    if (state.rwaDiscoveryStatus === 'loading') return;
    set({
      rwaDiscoveryStatus: 'loading',
    });
    try {
      const res = await fetchDiscoveredRwas(force);
      if (res.ok && Array.isArray(res.assets) && res.assets.length) {
        set({
          discoveredRwas: res.assets,
          rwaDiscoveryUpdatedAt: res.updatedAt ?? null,
          discoveryPartial: !!(res.stale||res.partial||res.warning||res.count!==res.assets.length),
          rwaDiscoveryStatus: 'loaded',
          rwaDiscoveryError: res.warning ?? null,
        });
        return;
      }
      const statusMap: Record<string, RwaDiscoveryStatus> = {
        AUTH_ERROR: 'auth_error',
        PLAN_RESTRICTION: 'plan_restriction',
        RATE_LIMITED: 'rate_limited',
        PROVIDER_ERROR: 'error',
      };
      set({
        discoveryPartial:true,
        rwaDiscoveryStatus: statusMap[res.errorCode || 'PROVIDER_ERROR'] || 'error',
        rwaDiscoveryError: res.error || 'CoinGecko RWA discovery failed.',
      });
    } catch (err) {
      set({
        discoveryPartial:true,
        rwaDiscoveryStatus: 'error',
        rwaDiscoveryError: err instanceof Error ? err.message : 'Unable to reach RWA discovery service.',
      });
    }
  },
  setTickerLimit: (limit) => {
    try {
      window.sessionStorage.setItem('ah_ticker_limit', String(limit));
    } catch {
      // ignore storage errors
    }
    set({ tickerLimit: limit });
  },
  openRwaExplorer: () =>
    set({ isRwaExplorerOpen: true, activeRwaAsset: null, rwaModalReturnToExplorer: false }),
  closeRwaExplorer: () => set({ isRwaExplorerOpen: false }),
  setRwaExplorerFilter: (patch) =>
    set((state) => ({
      rwaExplorerFilter: { ...state.rwaExplorerFilter, ...patch },
    })),
  openRwaModal: (asset, fromExplorer = false) =>
    set({
      activeRwaAsset: asset,
      isRwaExplorerOpen: false,
      rwaModalReturnToExplorer: fromExplorer,
    }),
  closeRwaModal: () =>
    set((state) => ({
      activeRwaAsset: null,
      isRwaExplorerOpen: state.rwaModalReturnToExplorer,
      rwaModalReturnToExplorer: false,
    })),
}));
