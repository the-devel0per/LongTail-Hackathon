import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, unlinkSync, lstatSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseEnv } from 'node:util';
import { fileURLToPath } from 'node:url';

const root = realpathSync(fileURLToPath(new URL('../', import.meta.url)));
const destination = process.argv[2];
if (!destination?.endsWith('.zip')) throw Error('Provide a new .zip destination.');

// Explicit paths only. New files need review before distribution.
const manifest = [
  ".env.example",
  ".gitignore",
  "README.md",
  "scripts/judge.mjs",
  "scripts/verify-swap.mjs",
  "server/src/services/swapAssetDiscovery.mjs",
  "server/src/services/issuerVerification.mjs",
  "server/src/services/ondoIssuer.mjs",
  "server/src/tests/swapAssetDiscovery.test.mjs",
  "src/hooks/useSwapAssetSync.ts",
  "src/services/swapAssets.ts",
  "src/services/marketPresentation.ts",
  "server/src/tests/marketPresentation.test.mjs",
  "src/services/devnetTrading.ts",
  "src/components/DevnetTrading.tsx",
  "server/src/tests/devnetTrading.test.mjs",
  "scripts/judge.test.mjs",
  "hackathon/SUBMISSION.md",
  "hackathon/agent.png",
  "hackathon/chart.png",
  "hackathon/buy.png",
  "hackathon/paxg.png",
  "index.html",
  "package.json",
  "package-lock.json",
  "tsconfig.json",
  "tsconfig.app.json",
  "tsconfig.node.json",
  "vite.config.ts",
  "scripts/package.mjs",
  "public/coingecko-mark.svg",
  "public/favicon.svg",
  "public/gecko-avatar.svg",
  "scripts/dev.mjs",
  "server/src/app.mjs",
  "server/src/monitor24h.mjs",
  "server/src/DEPLOYMENT.md",
  "server/src/tests/readiness.test.mjs",
  "server/src/config/env.mjs",
  "server/src/db/store.mjs",
  "server/src/realtime/marketBroadcaster.mjs",
  "server/src/routes/health.mjs",
  "server/src/routes/markets.mjs",
  "server/src/routes/v1.mjs",
  "server/src/server.mjs",
  "server/src/services/aiAgent.mjs",
  "server/src/services/anomalyEngine.mjs",
  "server/src/services/assetDiscovery.mjs",
  "server/src/services/coingeckoRest.mjs",
  "server/src/services/coingeckoWebSocket.mjs",
  "server/src/services/finnhubReference.mjs",
  "server/src/services/jupiterService.mjs",
  "server/src/services/marketHours.mjs",
  "server/src/services/marketNormalizer.mjs",
  "server/src/services/rwaDiscovery.mjs",
  "server/src/services/rwaEngine.mjs",
  "server/src/services/solanaRpc.mjs",
  "server/src/services/verificationEngine.mjs",
  "server/src/services/briefingEngine.mjs",
  "server/src/services/briefingAI.mjs",
  "server/src/tests/briefings.test.mjs",
  "server/src/services/investigationEngine.mjs",
  "server/src/tests/investigations.test.mjs",
  "server/src/services/poolMonitor.mjs",
  "server/src/tests/pools.test.mjs",
  "server/src/tests/identity.test.mjs",
  "server/src/tests/monitoring.test.mjs",
  "server/src/tests/jupiterSimulation.test.mjs",
  "server/src/tests/privacy.test.mjs",
  "server/src/tests/solanaRpc.test.mjs",
  "server/src/tests/transactionStatus.test.mjs",
  "server/src/tests/walletBalanceState.test.mjs",
  "src/App.tsx",
  "src/components/AgentPanel.tsx",
  "src/components/ApiStatusModal.tsx",
  "src/components/MarketsPanel.tsx",
  "src/components/RwaAssetModal.tsx",
  "src/components/RwaExplorerModal.tsx",
  "src/components/SparklineChart.tsx",
  "src/components/SwapConfirmModal.tsx",
  "src/components/SwapPanel.tsx",
  "src/components/TokenBadge.tsx",
  "src/components/TokenSelector.tsx",
  "src/components/TopBar.tsx",
  "src/components/VerifyPanel.tsx",
  "src/components/WalletModal.tsx",
  "src/data/mockData.ts",
  "src/hooks/useMarketSync.ts",
  "src/index.css",
  "src/main.tsx",
  "src/services/backendApi.ts",
  "src/services/coingecko.ts",
  "src/services/jupiter.ts",
  "src/services/rwaApi.ts",
  "src/services/swapVerification.ts",
  "server/src/tests/swapVerification.test.mjs",
  "src/services/solanaWallet.ts",
  "src/services/transactionSdk.ts",
  "src/services/transactionStatus.ts",
  "src/services/walletBalanceState.ts",
  "src/store/useAfterHoursStore.ts",
  "src/types/market.ts",
  "src/vite-env.d.ts"
];
const credentials = [];
for (const name of ['.env', '.env.local', '.env.example']) {
  const path = resolve(root, name);
  if (!existsSync(path)) continue;
  for (const [key, value] of Object.entries(parseEnv(readFileSync(path, 'utf8')))) {
    if (!value) continue;
    if (/(?:KEY|SECRET|PASSWORD|TOKEN)$/.test(key)) {
      if (name === '.env.example') throw Error('Nonempty credential in template');
      credentials.push(value);
    }
    if (/RPC_URL$/.test(key) && /[?@]|https?:\/\/[^/]+\/.+/.test(value)) credentials.push(value);
  }
}
const files = manifest.map(name => {
  const path = resolve(root, name);
  if (!lstatSync(path).isFile() || path !== realpathSync(path) ||
      /(^|\/)(?:\.\.|node_modules|dist|server\/data|\.git)(\/|$)|\.zip$/i.test(name) ||
      (/(^|\/)\.env/i.test(name) && name !== '.env.example')) throw Error('Unsafe entry: ' + name);
  const data = readFileSync(path);
  if (credentials.some(secret => data.includes(secret))) throw Error('Configured credential found in ' + name);
  return data;
});

// Windows includes bsdtar. Use a seekable temporary ZIP for its directory index.
const tar = args => execFileSync(process.platform === 'win32' ? 'tar.exe' : 'bsdtar', args,
  {cwd: root, windowsHide: true, maxBuffer: 32 * 1024 * 1024});
const temporary = resolve(destination + '.' + randomUUID() + '.zip');
try {
  tar(['--format=zip', '-cf', temporary, ...manifest]);
  const entries = tar(['-tf', temporary]).toString().trim().split(/\r?\n/);
  if (JSON.stringify(entries) !== JSON.stringify(manifest) ||
      !tar(['-xOf', temporary]).equals(Buffer.concat(files))) throw Error('Archive verification failed');
  writeFileSync(destination, readFileSync(temporary), {flag: 'wx'});
} finally {
  if (existsSync(temporary)) unlinkSync(temporary);
}
console.log('Verified', manifest.length, 'files in', destination);
