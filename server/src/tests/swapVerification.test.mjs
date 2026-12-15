import test from 'node:test';
import assert from 'node:assert/strict';
import { INITIAL_MARKETS } from '../../../src/data/mockData.ts';
import { identityIssue, pairIssue, quoteIssue } from '../../../src/services/swapVerification.ts';
import { mapBackendAssetToPatch } from '../../../src/services/coingecko.ts';
import { analyzeRwaMarkets } from '../services/rwaEngine.mjs';
import { env } from '../config/env.mjs';

const nv = INITIAL_MARKETS.NVDAx;
const sol = INITIAL_MARKETS.SOL;
const row = {symbol:'NVDAx', coingeckoId:nv.coingeckoId, solanaMint:nv.solanaMint,
  issuer:'Backed Assets (JE) Limited', network:'mainnet-beta', identity:'registry-match',
  isSolanaVerified:true, quoteSupported:true};
const pair = {fromToken:'SOL',toToken:'NVDAx',markets:INITIAL_MARKETS, registryState:'ready',
  rwaComparisonBySymbol:{NVDAx:row}, swapAmount:'0.1',slippageBps:50};
const raw = {inputMint:sol.solanaMint,outputMint:nv.solanaMint};
const quote = {...raw,rawQuoteResponse:raw,fromToken:'SOL',toToken:'NVDAx',inputAmount:0.1,slippagePct:0.5};

test('RWA registry binds exact product, network and mint independently of price and reference availability',async t=>{
  const key=env.finnhubApiKey;
  t.after(()=>{env.finnhubApiKey=key;});
  env.finnhubApiKey='';
  const result=await analyzeRwaMarkets({assets:{}});
  for(const s of ['NVDAx','TSLAx']) {
    const item=result.assets.find(a=>a.symbol===s);
    assert.equal(item.coingeckoId,INITIAL_MARKETS[s].coingeckoId);
    assert.equal(item.solanaMint,INITIAL_MARKETS[s].solanaMint);
    assert.equal(item.network,'mainnet-beta');
    assert.equal(item.issuer,'Backed Assets (JE) Limited');
    assert.equal(item.referencePriceUsd,null);
    assert.equal(item.onchainPriceUsd,null);
  }
  const gold=result.assets.find(a=>a.symbol==='PAXG');
  assert.equal(gold.solanaMint,null);
  assert.equal(gold.quoteSupported,false);
  assert.equal(gold.priceScope,'global-reference');
  const conflict=await analyzeRwaMarkets({assets:{NVDAx:{...nv,coingeckoId:'other',available:true,priceUsd:200}}});
  const bad=conflict.assets.find(a=>a.symbol==='NVDAx');
  assert.equal(bad.identity,'conflicting');
  assert.equal(bad.quoteSupported,false);
  assert.equal(bad.marketPriceUsd,null);
});

test('identity fails closed on missing, conflicting or wrong issuer evidence',()=>{
  assert.equal(identityIssue(pair,'NVDAx'),null);
  for(const [patch,reason] of [
    [{coingeckoId:null},/Missing/],[{coingeckoId:'other'},/identity/],
    [{issuer:'NVIDIA Corporation'},/issuer/],[{network:'devnet'},/Mainnet/],
    [{solanaMint:nv.solanaMint.toLowerCase()},/mint/],[{identity:'conflicting'},/Conflicting/],
    [{poolEvidence:{pool:{id:'pax-gold',mint:nv.solanaMint}}},/Pool/],
    [{poolEvidence:{pool:{id:nv.coingeckoId,mint:sol.solanaMint}}},/Pool/],
  ]) assert.match(pairIssue({...pair,rwaComparisonBySymbol:{NVDAx:{...row,...patch}}}),reason);
  assert.match(pairIssue({...pair,registryState:'failed'}),/failed/);
  assert.match(pairIssue({...pair,registryState:'pending'}),/pending/);
  assert.match(pairIssue({...pair,fromToken:'PAXG'}),/conflict/);
  assert.match(pairIssue({...pair,toToken:'PAXG'}),/conflict/);
  assert.equal(pairIssue({...pair,rwaComparisonBySymbol:{NVDAx:{...row,poolEvidence:{state:'unavailable',pool:null}}}}),null);
});

test('review requires matching selected pair, both outer and raw quote mints, amount and slippage',()=>{
  assert.equal(quoteIssue(pair,quote),null);
  for(const patch of [{fromToken:'USDC'},{toToken:'TSLAx'},{inputMint:null},{outputMint:sol.solanaMint},
    {rawQuoteResponse:{...raw,outputMint:sol.solanaMint}},{rawQuoteResponse:null},{inputAmount:1},{slippagePct:2}])
    assert.ok(quoteIssue(pair,{...quote,...patch}));
  assert.ok(quoteIssue({...pair,registryState:'failed'},quote));
});

test('a wrong or absent ID clears prior observations, cached prices cannot become live',()=>{
  const payload={...nv,available:true,freshness:'LIVE',priceUsd:12,volume24hUsd:125,marketCapUsd:345,
    lastUpdated:new Date().toISOString(),source:'coingecko-rest'};
  const current=mapBackendAssetToPatch(payload,nv);
  assert.equal(current.freshness,'UPDATED');
  const unavailable=mapBackendAssetToPatch({...payload,available:false,source:'coingecko-ws'},nv);
  assert.equal(unavailable.freshness,'UNAVAILABLE');
  assert.equal(unavailable.priceUsd,null);
  assert.equal(current.verification.volume24hUsd,125);
  for(const patch of [{coingeckoId:null},{coingeckoId:'another-issuer'},{symbol:'PAXG'}]){
    const bad=mapBackendAssetToPatch({...payload,...patch},{...nv,...current});
    assert.equal(bad.freshness,'UNVERIFIED');
    assert.equal(bad.marketCapUsd,null);
    assert.equal(bad.verification.volume24hUsd,null);
    assert.ok(identityIssue({...pair,markets:{...INITIAL_MARKETS,NVDAx:{...nv,...bad}}},'NVDAx'));
  }
  const stale=mapBackendAssetToPatch({...payload,lastUpdated:new Date(Date.now()-92000).toISOString()},nv);
  assert.equal(stale.freshness,'STALE');
  assert.equal(stale.priceUsd,null);
  assert.deepEqual(mapBackendAssetToPatch({...payload,lastUpdated:new Date(Date.now()-1000).toISOString()},{...nv,...current}),{});
});
