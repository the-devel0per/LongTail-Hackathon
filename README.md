# AfterHours

**Which token moved, on which Solana venue, and is there enough evidence to investigate?**

AfterHours follows tokenized real-world assets around the clock while the service runs. It checks Solana pools in the background, records unusual changes, and gives the agent a trail of observations to explain. A user can inspect the evidence before requesting a Jupiter quote.

[Data provided by CoinGecko](https://www.coingecko.com/en/api) · [Long Tail AI Agents](https://superteam.fun/earn/listing/long-tail-ai-agents-with-coingecko-data/)

![Investigation with pool observations, thresholds and confidence limits](hackathon/agent.png)

## What we built from 1 December 2026 onwards

AfterHours began as an RWA dashboard with charts, chat and wallet tools. Our Long Tail entry is the new **Solana investigation and briefing agent**. It runs independently of chat and can report a quiet market without inventing an alert.

1. [Pool monitoring](server/src/services/poolMonitor.mjs) checks Solana venues every two minutes. It matches token mints and checks reserve and sample quality before comparing prices.
2. [Investigations](server/src/services/investigationEngine.mjs) collect market and pool events, deduplicate reports and save the observations behind them. A sampled price difference is a lead for research. Reserves alone cannot establish executable depth.
3. [Briefings](server/src/services/briefingEngine.mjs) periodically summarize coverage, selected events and the largest eligible venue gap. The first check runs after about 30 seconds, then briefs are spaced 15 minutes apart. The direction sample covers NVDAx and TSLAx only.
4. [AI interpretation](server/src/services/briefingAI.mjs) adds an optional explanation. The user can inspect the underlying briefing even without model access. The service limits AI briefing interpretations to four per UTC day.

## Run locally

Use Node.js 24 and npm from the repository root. Start with a clean checkout.

```sh
npm ci
node -e "require('node:fs').copyFileSync('.env.example','.env',1)"
```

The copy refuses to overwrite an existing file. Configure the backend in [.env.example](.env.example)'s local copy. Never put provider credentials in client variables.

| Setting | Purpose |
| --- | --- |
| `COINGECKO_API_KEY`, `COINGECKO_API_BASE_URL` | Match the key to the plan. For Pro use `https://pro-api.coingecko.com/api/v3`. Reproducing the demo needs access to the on-chain endpoints and streaming. Coverage varies by plan. |
| `LLM_PROVIDER`, `LLM_MODEL` | Default deterministic mode works without an LLM. For AI explanations choose `gemini` with `GEMINI_API_KEY` or `openai` with `OPENAI_API_KEY` and an available model for that provider. |
| `JUPITER_API_BASE_URL`, `JUPITER_API_KEY` | Configure a compatible Swap API endpoint and its key for quotes. Routes can be unavailable. |
| `FINNHUB_API_KEY` | Optional equity context, independent of the token market. |
| `SOLANA_NETWORK`, `ENABLE_MAINNET_TX` | Keep `devnet` and `false` for rehearsal. |

```sh
npm run dev
```

Open http://localhost:5173 with Fastify on port 8787. For a protected rehearsal stop development servers and run the following in PowerShell.

```powershell
npm run build
$env:JUDGE_PASSWORD = node -p "require('node:crypto').randomBytes(24).toString('hex')"
$env:JUDGE_PASSWORD
node scripts/judge.mjs
```

Open http://127.0.0.1:8080 with username **judge** and the generated password. Keep the terminal private. Stop with Ctrl+C and clear the variable with `Remove-Item Env:JUDGE_PASSWORD`. The preview binds to loopback, serves the compiled UI, allows market reads, questions and quotes, and blocks wallet, preparation, simulation and sending routes. It uses a separate ignored `judge.local/` directory. Keep Phantom disconnected. Use a fresh browser profile for each demonstration.

## Reproduce the demo

- Wait for market observations and the first briefing. Choose **Investigate RWA alerts and venue gaps**. Check the sample and thresholds. Zero crossings is a valid result.
- Choose **Explain latest market briefing**, then **View briefing evidence**. Compare the direction sample (R), venue comparison (V) and any event references (E1–E3) with the answer.
- Search for NVIDIA in the explorer. Compare available issuers with the selected Buy product. The ranked set changes over time.
- Pick a currently eligible Buy asset. Enter 0.01 SOL for a Jupiter quote, change the selected product and check that the output and route refresh. Stop before connecting a wallet. PAXG is a research reference outside the equity selector.

The selector ranks up to five eligible equities by global token 24-hour performance for the chosen Sell mint. It checks issuer deployments through xStocks or Ondo, Solana mint metadata, at least $10,000 in a matching pool and a Jupiter route probe. Actual quotes depend on size and slippage. The list may be empty during upstream delays. The Ondo adapter requires structured data from the issuer's product page and excludes ambiguous deployments.

## Phantom Devnet trading

Use the regular local app with SOLANA_NETWORK=devnet and ENABLE_MAINNET_TX=false. Enable Devnet in Phantom, connect, and open **Devnet trading** in the swap panel. This separate mode talks directly to the public Solana Devnet RPC. It does not use Jupiter prices. The protected judge preview stays read-only.

1. Choose DEMO-NVDAx or DEMO-ORCLx. Each wallet has a separate deterministic SPL mint and public Raydium pool per demo. These have no backing or affiliation with the real assets.
2. Review setup and approve in Phantom only after checking the Devnet cost. One transaction issues 100 tokens, revokes mint authority and deposits the entire supply with 0.05 Devnet SOL. The wallet receives LP tokens. Pool creation fees, account rent and network fees are extra. Other people may trade against these reserves. LP withdrawal is outside the app.
3. After confirmation, review a small buy such as 0.001 SOL. Approve only if the amounts match. The minimum is based on a fresh simulation with 0.5% tolerance. Wait for confirmation, then open Wallet to check the exact mint. Sell from the same panel. The tokens have no on-chain name metadata and Phantom may hide them or display an unknown token.
4. If confirmation is interrupted, reopen Devnet trading with the same wallet in this browser. Check the linked Devnet explorer record before retrying. Never infer settlement from a simulation.

## Unsigned rehearsal

Run `node scripts/verify-swap.mjs PUBLIC_ADDRESS` in a private terminal with a public Solana mainnet address. It checks mainnet balances, obtains a 0.01 SOL quote for the first eligible asset, builds an unsigned message, estimates its network fee and asks RPC to simulate that message. The total fee already includes any priority component. Address and quote information go to the configured providers. Never enter secrets. Omitting the address uses a new, unfunded test account and normally produces a fee-payer error.

In Devnet mode the Market tab pairs a mainnet price preview with a separate unsigned Devnet self-transfer check. The Devnet trading button opens the real test pools. The protected judge preview keeps wallet and simulation endpoints closed. After upgrading a local checkout, restart Fastify along with Vite so the client receives the current response fields. An unsigned simulation cannot establish that a wallet signed or a transaction settled.

### Recorded examples

[Data provided by CoinGecko](https://www.coingecko.com/en/api). These screenshots document an earlier session before the dynamic selector shipped. Prices, routes, coverage and agent answers change.

![Coinbase NVIDIA token history in the explorer](hackathon/chart.png)

![Briefing with evidence link and a separate NVDAx Jupiter quote](hackathon/buy.png)

![PAXG global reference with a conflicting Solana mint and disabled swaps](hackathon/paxg.png)

## How CoinGecko API is used

The server resolves product IDs through `/coins/list`, ranks RWA listings through `/coins/markets` and requests per-ID history through `/coins/{id}/market_chart`. WebSocket updates and REST refreshes feed the dashboard through server-sent events. Check freshness per asset. A connected stream cannot guarantee a fresh observation for every product.

## How Solana is used

The monitor queries CoinGecko Onchain's `/onchain/pools/megafilter` and `/onchain/networks/solana/tokens/multi/{addresses}` for mainnet observations. It compares venues for the same mint. Global prices, token-wide prices, pool prices and Jupiter route outputs have different scopes. The judge path requires no signing. The regular application also supports Phantom and RPC balance reads for SOL, SPL and Token-2022.

## Architecture

```mermaid
flowchart LR
  CG[CoinGecko REST and WebSocket] --> M[Market broadcaster]
  S[CoinGecko Onchain Solana] --> P[Pool monitor]
  M --> I[Investigation engine]
  P --> I
  I --> H[(Local JSON history)]
  H --> B[Scheduled briefings]
  B --> A[Agent and evidence]
  L[Optional model] --> A
  A --> F[Fastify]
  M --> F
  J[Jupiter quotes] --> F
  F -->|HTTP and SSE| U[React dashboard]
```

Inspect `/api/v1/health` for market readiness, pool coverage and persistence. Use `/api/v1/pools`, `/api/v1/investigations` and `/api/v1/briefings` for observations. A successful health request alone does not establish data availability. The local store needs one writer and persistent storage. Shared agent history is disabled.

## Checks and distribution

```sh
npm run typecheck
npm run build
node --test server/src/tests/*.test.mjs scripts/judge.test.mjs
node scripts/package.mjs ../AfterHours-source.zip
```

Packaging requires Windows tar or bsdtar and a new destination. Review the manifest and share only the verified source archive. Keep local credentials, logs, stores, backups and older archives private. For deployment see [backend notes](server/src/DEPLOYMENT.md) and [judge checklist](hackathon/SUBMISSION.md).
