# AfterHours demo and deployment

## Local judge demo

Use Node 24 and npm. From a clean checkout run `npm ci`, copy `.env.example` to `.env` and set the server-side credentials. Configure CoinGecko Pro and its API base, the selected AI provider and model, Solana Devnet and ENABLE_MAINNET_TX=false. Keep all credentials out of VITE_ variables. Run `npm run dev` on a trusted machine. Keep the proxy token unset for local development. The Vite proxy expects Fastify on port 8787.

1. Start at least two minutes early. Inspect /api/v1/health, /api/v1/pools and /api/v1/usage. Wait for a ready briefing. A healthy HTTP process alone says nothing about price freshness.
2. Open a tokenized RWA. Point out its exact mint, separate aggregate price, pool reserves, venue and retrieval time. For a current comparison check /api/v1/investigations.
3. Choose **Investigate RWA alerts and venue gaps**. Show which venues were actually compared. A quiet market is a valid result. A gap alone cannot demonstrate profitable execution.
4. Choose **Explain latest market briefing**, then **View briefing evidence**. If AI is unavailable, identify the deterministic briefing as such. Typing **latest market briefing** reads the existing briefing without requesting an explanation.
5. Preview 0.1 SOL to NVDAx if a live route is available. The quote is a mainnet market preview. Keep Devnet selected and end before signing. Do not claim completed execution. PAXG remains a global reference with an unresolved mint conflict.

For a network outage, use a clearly dated recording captured before judging, or show the real unavailable states. Never present a recording as live.

## Staging and production

Run `node --test server/src/tests/*.test.mjs` and `npm run build` before release. Build separately from the running service. Serve only the compiled dist directory as static files. Never serve the repository, environment files, store or logs.

- Use one backend process with a persistent, restricted server/data directory. The file store and quota counters assume one writer. A second worker would duplicate monitors and race saves.
- Set NODE_ENV=production, CORS_ORIGIN to the exact HTTPS site origin and AFTERHOURS_PROXY_TOKEN to a randomly generated secret of at least 32 characters. Inject secrets from the host secret manager. Startup fails without the production token.
- Place a same-origin authenticated HTTPS gateway in front of Fastify on 127.0.0.1. Authenticate users at the gateway, strip any client Authorization header, and inject the server-only Bearer token on all /api/ requests, including SSE. Keep the backend port private. The proxy credential authenticates the gateway only. No user accounts or per-user permissions are implemented here.
- Disable buffering on /api/markets/stream and allow long-lived responses. Configure the upstream agent request timeout above 50 seconds. The development proxy cannot supply production authentication.
- Enforce per-user limits at the gateway. The built-in IP buckets see a shared proxy address by default. Keep wallet submission and shared preference changes restricted. Do not log authorization, chat bodies, transaction payloads, wallet paths or RPC query parameters.
- Verify unauthorized requests return 401 and a signed-in browser receives market snapshots. Confirm pool freshness, a scheduled briefing and persisted history after a restart. Roll back the application build separately from data. This guide does not deploy a live gateway.

## Storage and recovery

The primary file is server/data/afterhours-store.json. A prior parseable version is saved to afterhours-store.json.backup.json at most once per 15 minutes on writes. Both files are private. Arrange encrypted off-host backups separately. Monitoring changes can remain in memory for five seconds before flush.

On storage failure, stop the single writer. Preserve the damaged primary and backup separately. Check disk space and permissions. Validate a copy of the backup in isolation, including the briefing usage counter for the current UTC day. Reconcile any later usage before restoring. Restore the validated file under the primary name while stopped, restart, and verify the next save. Failed loads block overwriting. Recovery is manual to prevent silent rollback.

## Bounded live validation

Run `node server/src/monitor24h.mjs <new-output-directory>` on an always-on host with a new private path outside the repository. This uses real provider credits, starts an isolated market engine with no HTTP listener and writes observations.ndjson plus isolated state. Do not run multiple copies. It snapshots the CoinGecko account balance at startup and every 15 minutes, counts local REST attempts separately, and stops on a failed store or credit guard. Account changes can include other users and WebSocket consumption. The guard is sampled and cannot enforce an exact spending ceiling.

Check the final stop record, gaps over 90 seconds, missing samples, feed and pool states, error counts, memory use, and persisted briefings. A missing stop record means the run is incomplete. A normal elapsed stop alone does not establish uninterrupted service. This run does not exercise AI, wallets, public traffic or hosting uptime.
