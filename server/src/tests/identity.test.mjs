import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeRwaRow, fetchRwaAssetDetailAndChart } from '../services/rwaDiscovery.mjs';
import { marketEvidence, findTargetBySymbol } from '../services/assetDiscovery.mjs';
import { getWalletBalances, isValidSolanaAddress } from '../services/solanaRpc.mjs';
import { fetchJupiterQuote, simulateJupiterSwapTransaction } from '../services/jupiterService.mjs';
import { analyzeRwaMarkets } from '../services/rwaEngine.mjs';
import { buildAssetVerification } from '../services/verificationEngine.mjs';
import { buildStructuredContext, runMacroAgentQuery } from '../services/aiAgent.mjs';
import { fetchAllMarketsRest } from '../services/coingeckoRest.mjs';
import { store } from '../db/store.mjs';
import { env } from '../config/env.mjs';

const owner = '11111111111111111111111111111111';
const sol = findTargetBySymbol('SOL').solanaMint;
const usdc = findTargetBySymbol('USDC').solanaMint;
const gold = findTargetBySymbol('PAXG');
const snapshot = { assets: {PAXG: {symbol:'PAXG', coingeckoId:'pax-gold', priceUsd:100, available:true, source:'coingecko-rest'}}};
function isolate(t) {
  const before = {...env};
  t.after(() => Object.assign(env, before));
  Object.assign(env, { coingeckoApiKey:'fixture', llmProvider:'deterministic', finnhubApiKey:'' });
  t.mock.method(store, 'save', () => {});
}
test('base58 length alone cannot establish identity', () => {
  assert.ok(isValidSolanaAddress(usdc));
  for (const bad of [null, 'A'.repeat(32), '0'.repeat(44), ' '+sol]) assert.equal(isValidSolanaAddress(bad), false);
});
test('same ticker with a different ID never inherits the registered mint', () => {
  const row = normalizeRwaRow({id:'unrelated',symbol:'nvdax',current_price:42});
  assert.equal(row.solanaMint, null);
  assert.equal(row.isSolanaVerified, false);
  assert.equal(row.quoteSupported, false);
  assert.equal(row.listed, true);
});
test('matching registry ID is separate from pool and route checks', () => {
  const row = normalizeRwaRow({id:'nvidia-xstock',symbol:'nvdax',current_price:42});
  assert.equal(row.identity, 'registry-match');
  assert.equal(row.routeAvailable, null);
  assert.equal(row.onchainMarket, 'unverified');
  assert.equal(row.executionEligible, null);
  assert.equal(marketEvidence(row.id,'other',42).solanaMint, null);
});
test('missing ID does not trigger ticker substitution', async t => {
  isolate(t);
  const calls = t.mock.method(globalThis,'fetch',async () => Response.json([{id:'wrong', symbol:'nvdax', current_price:42}]));
  const snapshot = await fetchAllMarketsRest();
  assert.equal(snapshot.assets.NVDAx.available, false);
  assert.equal(calls.mock.callCount(), 1);
});
test('global gold is priced but has no verified Solana valuation', async t => {
  isolate(t);
  const summary = (await analyzeRwaMarkets(snapshot)).assets.find(a=>a.symbol==='PAXG');
  assert.equal(summary.identity,'conflicting');
  assert.equal(summary.marketPriceUsd,100);
  assert.equal(summary.onchainPriceUsd,null);
  assert.equal(summary.executionEligible,false);
  const verification = await buildAssetVerification('PAXG',snapshot);
  assert.equal(verification.assetIdentity.verified,false);
  assert.equal(verification.verified,false);
});
test('gold questions suppress unrelated swap actions and include conflict notice', async t => {
  isolate(t);
  t.mock.method(globalThis,'fetch',async () => Response.json([]));
  const pair = {fromToken:'SOL',toToken:'NVDAx'};
  const ctx = await buildStructuredContext('rotate SOL into gold',snapshot,pair);
  assert.equal(ctx.coreAssets.PAXG.identity,'conflicting');
  assert.equal(ctx.jupiterQuoteSummary,null);
  const answer = await runMacroAgentQuery('rotate SOL into gold',snapshot,[],pair);
  assert.match(answer.warning,/Wormhole/);
  assert.equal(answer.action,null);
});
test('Wormhole balance stays visible and the other mint stays distinct', async t => {
  isolate(t);
  env.solanaNetwork = 'mainnet-beta';
  const row = mint => ({pubkey:mint,account:{owner:'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',data:{parsed:{info:{mint,owner,state:'initialized',tokenAmount:{amount:'100000000',decimals:8}}}}}});
  const values = [0,[row(gold.walletRepresentation.mint),row(gold.coinGeckoSolanaMint)],[]];
  t.mock.method(globalThis,'fetch',async (_,opts) => Response.json({result:JSON.parse(opts.body).method==='getGenesisHash'?'5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d':{value:values.shift()}}));
  const result = await getWalletBalances(owner);
  assert.equal(result.balances.PAXG,1);
  assert.equal(result.holdings.find(h=>h.symbol==='PAXG').verified,false);
  assert.equal(result.holdings.find(h=>h.mint===gold.coinGeckoSolanaMint).symbol,null);
});
test('ticker turnover does not establish pool liquidity', async t => {
  isolate(t);
  t.mock.method(globalThis,'fetch',async () => Response.json({prices:[],tickers:[{converted_volume:{usd:100}}]}));
  const data = await fetchRwaAssetDetailAndChart('pax-gold');
  assert.equal(data.liquidityUsd,null);
  assert.match(data.priceNote,/Global/);
});
test('unknown, case-changed and gold mints are blocked before simulation', async t => {
  const calls = t.mock.method(globalThis,'fetch',async () => Response.json({}));
  for (const outputMint of [usdc.toLowerCase(),owner,gold.walletRepresentation.mint,gold.coinGeckoSolanaMint]) {
    await assert.rejects(simulateJupiterSwapTransaction({userPublicKey:owner,quoteResponse:{inputMint:sol,outputMint}}), /mint pair/);
  }
  assert.equal(calls.mock.callCount(),0);
});
test('a provider response must match the requested mints and have a route', async t => {
  const quote = {inputMint:sol, outputMint:usdc, inAmount:'1000000000',outAmount:'1',routePlan:[]};
  t.mock.method(globalThis,'fetch',async () => Response.json(quote));
  const get = () => fetchJupiterQuote({fromSymbol:'SOL',toSymbol:'USDC',amountUi:1});
  await assert.rejects(get(),/route/);
  quote.outputMint = owner;
  await assert.rejects(get(),/does not match/);
});
