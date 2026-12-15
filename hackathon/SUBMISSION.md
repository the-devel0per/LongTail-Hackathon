# AfterHours · Long Tail

Recommended single entry for [AI Agents with CoinGecko Data](https://superteam.fun/earn/listing/long-tail-ai-agents-with-coingecko-data/). Local release prepared 14 December 2026. Publishing and submission pending.

## Submission copy

**AfterHours investigates tokenized assets on Solana while you’re away.**

Search for NVIDIA and you can find multiple tokenized products. A chart for one issuer says little about the price available for another issuer’s mint on a particular Solana venue.

AfterHours uses CoinGecko market data and Onchain pool observations to follow the exact mint across venues. Its background agent checks sample quality, records unusual moves, and prepares a briefing every 15 minutes. Ask what changed and you can follow the explanation back to the saved observations. When the evidence is thin, the agent explains the limitation.

In the earlier recorded session the largest sampled venue gap was 0.54%, below the 2% alert threshold. The agent reported zero crossings. We then requested a Jupiter quote for NVDAx and switched to PAXG. A mint conflict kept PAXG visible for research and disabled swaps. No wallet connection or trade was needed. The current version ranks up to five eligible equities dynamically and keeps gold references outside the swap selector.

We built the autonomous investigation and briefing workflow on top of an existing RWA dashboard during Long Tail.

## Before submitting

- [ ] Confirm the team meets regional and account requirements and verify the 1 December feature boundary against dated development records. Keep one project in one track.
- [ ] Publish the reviewed source to public GitHub. Confirm the README renders the diagram, four images and [CoinGecko attribution](https://www.coingecko.com/en/api). Exclude local data and private configuration.
- [ ] Provide a working HTTPS demo URL. For a protected deployment, terminate TLS at the proxy, set JUDGE_ORIGIN to the exact HTTPS origin without a trailing slash, forward authorization and disable SSE buffering. Keep the app bound to loopback. Rate-limit at the edge and cap provider spend. Keep secrets out of URLs, recordings, the repo and logs. See [HTTP authentication](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/Authentication).
- [ ] Confirm judges can access the demo from a fresh browser. Arrange private access through an accepted channel if required. Never submit an inaccessible login screen.
- [ ] Upload the captioned MP4 to YouTube, Loom or X. Include “Data provided by CoinGecko” with https://www.coingecko.com/en/api in the description. Verify anonymous playback under three minutes.
- [ ] Enter all three links in Superteam Earn and check the [listing](https://superteam.fun/earn/listing/long-tail-ai-agents-with-coingecko-data/) before submitting. Target 15 December IST. The listed cutoff converts to 16 December 2026 at 05:29:59 IST.

## Live rehearsal

Start the [protected preview](../README.md) two minutes early. Check the health response, latest market timestamp, pool status and briefing coverage. With a disconnected wallet, investigate venue gaps, inspect a second issuer’s chart, ask for the latest briefing, open its evidence and check the selected product before requesting a quote. Change the Buy asset and check that the quote updates. Keep wallet features disabled in the judge preview.

If an upstream service is unavailable, show the actual state. Explain any deterministic fallback. If a route disappears, leave it unavailable. If the network fails, introduce the recorded demo explicitly as a previous session. Avoid claims of continuous uptime, executable arbitrage or completed trades.
