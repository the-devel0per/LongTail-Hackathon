import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '../../..');

dotenv.config({ path: path.join(rootDir, '.env.local') });
dotenv.config({ path: path.join(rootDir, '.env') });

const rawBaseUrl = (
  process.env.COINGECKO_API_BASE_URL || 'https://api.coingecko.com/api/v3'
).replace(/\/+$/, '');

const rawJupiterUrl = (
  process.env.JUPITER_API_BASE_URL || 'https://lite-api.jup.ag/swap/v1'
).replace(/\/+$/, '');

const solanaNetwork =
  (process.env.SOLANA_NETWORK || 'devnet').trim().toLowerCase() === 'mainnet-beta'
    ? 'mainnet-beta'
    : 'devnet';

const enableMainnetTx =
  solanaNetwork === 'mainnet-beta' &&
  String(process.env.ENABLE_MAINNET_TX || 'false').trim().toLowerCase() === 'true';

const solanaMainnetRpcUrl = (
  process.env.SOLANA_MAINNET_RPC_URL ||
  process.env.SOLANA_RPC_URL ||
  'https://api.mainnet-beta.solana.com'
).trim();

const solanaRpcUrl =
  solanaNetwork === 'devnet'
    ? (process.env.SOLANA_DEVNET_RPC_URL || 'https://api.devnet.solana.com').trim()
    : solanaMainnetRpcUrl;

export const env = {
  rootDir,
  production: process.env.NODE_ENV === 'production',
  proxyToken: (process.env.AFTERHOURS_PROXY_TOKEN || '').trim(),
  port: Number(process.env.PORT || 8787),
  corsOrigin: (process.env.CORS_ORIGIN || 'http://localhost:5173').trim(),
  rateLimitMax: Number(process.env.RATE_LIMIT_MAX || 120),
  rateLimitWindowMs: Number(process.env.RATE_LIMIT_WINDOW_MS || 60_000),
  coingeckoApiKey: (process.env.COINGECKO_API_KEY || '').trim(),
  coingeckoBaseUrl: rawBaseUrl,
  isPro: rawBaseUrl.includes('pro-api.coingecko.com'),
  wsUrl: process.env.COINGECKO_WS_URL || 'wss://stream.coingecko.com/v1',
  solanaNetwork,
  enableMainnetTx,
  solanaRpcUrl,
  solanaMainnetRpcUrl,
  jupiterBaseUrl: rawJupiterUrl,
  jupiterApiKey: (process.env.JUPITER_API_KEY || '').trim(),
  llmProvider: (process.env.LLM_PROVIDER || 'deterministic').trim().toLowerCase(),
  geminiApiKey: (process.env.GEMINI_API_KEY || '').trim(),
  openaiApiKey: (process.env.OPENAI_API_KEY || '').trim(),
  llmModel: (process.env.LLM_MODEL || 'gemini-3.5-flash-lite').trim(),
  finnhubApiKey: (process.env.FINNHUB_API_KEY || '').trim(),
  dataDir: path.join(rootDir, 'server', 'data'),
  staleThresholdMs: 90_000,
  restPollIntervalMs: 60_000,
};
