import test from 'node:test';
import assert from 'node:assert/strict';
import { env } from '../config/env.mjs';
import { createApp } from '../app.mjs';
import { MarketBroadcaster } from '../realtime/marketBroadcaster.mjs';
import { TARGET_ASSETS } from '../services/assetDiscovery.mjs';
import { detectMarketAnomalies } from '../services/anomalyEngine.mjs';
import { normalizeRestMarketRow } from '../services/marketNormalizer.mjs';
import { PersistentStore } from '../db/store.mjs';
import { INITIAL_MARKETS, INITIAL_MESSAGES } from '../../../src/data/mockData.ts';
import { mapBackendAssetToPatch } from '../../../src/services/coingecko.ts';

const tick = (time = Date.now(), id = 'solana') => ({
  epochSec: time / 1000, priceUsd: 101, coingeckoId:id, change24h: 4
});
function snapshot(time = Date.now(), targets = TARGET_ASSETS) {
  return {assets:Object.fromEntries(targets.map(cfg => [cfg.symbol, normalizeRestMarketRow(cfg,
    {id:cfg.defaultId, current_price:100, last_updated:new Date(time).toISOString()}, [])]))};
}
function monitor(fetchMarkets = async () => snapshot()) {
  return new MarketBroadcaster({ fetchMarkets, analyze: () => [] });
}
function clock(t) {
  t.mock.timers.enable({apis:['Date','setInterval','setTimeout'], now: Date.now()});
}
test('startup and subscription alone never assert live market data', () => {
  const b = monitor();
  b.handleWsStatus(true);
  assert.equal(b.status, 'OFFLINE');
  assert.equal(b.getSnapshot().coverage.NVDAx, 'PENDING');
  for (const row of Object.values(INITIAL_MARKETS)) {
    assert.equal(row.priceUsd, null);
    assert.equal(row.verification.trustScore, null);
    assert.equal(row.lastUpdated, null);
    assert.deepEqual(row.sparkline, []);
  }
  assert.equal(INITIAL_MESSAGES[0].provider, 'welcome');
});
test('provider outage allows startup, health and retry without browser activity', async t => {
  const {fastify,broadcaster:b} = createApp();
  b.analyze = () => [];
  t.mock.method(b.wsClient,'start',()=>{});
  b.fetchMarkets = async () => { throw Error('provider unavailable'); };
  b.start();
  t.after(async () => { b.stop(); await fastify.close(); });
  await assert.rejects(b.inFlightRest);
  const health = (await fastify.inject('/api/v1/health')).json();
  assert.equal(health.ok,true);
  assert.equal(health.marketReady,false);
  assert.equal(health.coverage.SOL,'FAILED');
  assert.equal(health.diagnostics.lastRestSuccess,null);
  b.lastRestAttempt = new Date(Date.now()-61000).toISOString();
  b.fetchMarkets = async () => snapshot();
  b.maintain();
  await b.inFlightRest;
  assert.equal(b.status,'UPDATED');
  assert.equal(b.getSnapshot().diagnostics.restError,null);
});
test('independent expiry and targeted recovery with a connected socket', async t => {
  clock(t);
  let request;
  const b = monitor(async options => {
    request = options;
    return snapshot(Date.now(),options?.targets);
  });
  await b.refreshFromRest();
  b.handleWsStatus(true);
  t.mock.timers.tick(89000);
  for (const cfg of TARGET_ASSETS.filter(c=>c.symbol!=='NVDAx')) b.handleWsTick(tick(Date.now(),cfg.defaultId));
  t.mock.timers.tick(1000);
  b.maintain();
  assert.equal(b.status,'PARTIAL');
  assert.equal(b.assets.NVDAx.freshness,'STALE');
  assert.equal(b.assets.SOL.freshness,'LIVE');
  assert.equal(b.assets.NVDAx.available,false);
  await b.inFlightRest;
  assert.deepEqual(request.targets.map(a=>a.symbol),['NVDAx']);
  assert.equal(b.assets.NVDAx.freshness,'UPDATED');
  b.handleWsTick(tick(Date.now(),'nvidia-xstock'));
  assert.equal(b.status,'LIVE');
});
test('old provider timestamps and missing times cannot be made fresh by receipt', async () => {
  const old = snapshot(Date.now()-120000);
  old.assets.USDC.lastUpdated = null;
  const b = monitor(async()=>old);
  await b.refreshFromRest();
  assert.equal(b.status,'STALE');
  assert.equal(b.assets.USDC.freshness,'UNVERIFIED');
  assert.equal(b.assets.USDC.priceUsd,null);
  const patch = mapBackendAssetToPatch(old.assets.SOL, INITIAL_MARKETS.SOL);
  assert.equal(patch.priceUsd,null);
  assert.equal(patch.freshness,'STALE');
});
test('out of order REST and WS observations cannot replace newer prices', async () => {
  const now = Date.now();
  const b = monitor(async()=>snapshot(now-20000));
  b.handleWsTick(tick(now));
  await b.refreshFromRest();
  b.handleWsTick({...tick(now-3000),priceUsd:44});
  b.handleWsTick({...tick(now+60000),priceUsd:55});
  assert.equal(b.assets.SOL.priceUsd,101);
  assert.equal(b.assets.SOL.lastUpdated,new Date(now).toISOString());
});
test('refresh requests share one in-flight provider call', async () => {
  let count = 0;
  const b = monitor(async()=>{ count++; return snapshot(); });
  await Promise.all([b.refreshFromRest(),b.refreshFromRest()]);
  assert.equal(count,1);
});
test('automatic anomaly detection, deduplication and expiry without API requests', t => {
  clock(t);
  const history = Object.create(PersistentStore.prototype);
  history.state = {snapshots:{},anomalies:[],alertPreferences:{priceMoveThresholdPct:3,volumeSpikeMultiplier:2}};
  history.scheduleSave = () => {};
  const b = new MarketBroadcaster({analyze: s => detectMarketAnomalies(s,history)});
  b.handleWsTick(tick());
  b.handleWsTick(tick());
  assert.equal(history.state.snapshots.SOL.length,1);
  assert.equal(history.getAnomalies().length,1);
  assert.equal(b.getSnapshot().anomalies[0].asset,'SOL');
  t.mock.timers.tick(90000);
  b.evaluateStaleness();
  assert.equal(b.getSnapshot().anomalies.length,0);
  assert.equal(history.getAnomalies().length,1);
});
for (const heartbeat of [true,false]) test('websocket recovers from '+(heartbeat?'ping-only':'silent')+' stream', t => {
  clock(t);
  const original = { isPro:env.isPro, coingeckoApiKey:env.coingeckoApiKey, ws:globalThis.WebSocket };
  env.isPro=true;
  env.coingeckoApiKey='fixture';
  const sockets=[];
  globalThis.WebSocket=class {
    constructor(){sockets.push(this);}
    send(){}
    close(){this.closed=true;}
    message(msg){this.onmessage({data:JSON.stringify(msg)});}
  };
  const b=monitor();
  t.after(()=>{
    b.stop();
    globalThis.WebSocket=original.ws;
    env.isPro=original.isPro;
    env.coingeckoApiKey=original.coingeckoApiKey;
  });
  const ws=b.wsClient;
  ws.start(['solana']);
  const first=sockets[0];
  first.onopen();
  first.message({type:'confirm_subscription'});
  first.message({c:'C1',i:'solana',p:42});
  assert.equal(b.assets.SOL,undefined);
  for(let n=0;n<(heartbeat?6:3);n++){
    t.mock.timers.tick(15000);
    if(heartbeat)first.message({type:'ping'});
    ws.checkHealth();
  }
  assert.ok(first.closed);
  assert.equal(b.wsConnected,false);
  t.mock.timers.tick(1000);
  assert.equal(sockets.length,2);
  sockets[1].message({type:'confirm_subscription'});
  sockets[1].message({c:'C1',i:'solana',p:42,t:Date.now()/1000});
  assert.equal(b.assets.SOL.freshness,'LIVE');
  b.stop();
  t.mock.timers.tick(60000);
  assert.equal(sockets.length,2);
});

test('reconnecting needs a new tick for each live badge', () => {
  const b = monitor();
  b.handleWsStatus(true);
  b.handleWsTick(tick());
  b.handleWsStatus(false);
  b.handleWsStatus(true);
  assert.equal(b.assets.SOL.freshness, 'UPDATED');
  b.handleWsTick(tick());
  assert.equal(b.assets.SOL.freshness, 'LIVE');
});

test('alerts persist once per threshold crossing and rearm when cleared', t => {
  clock(t);
  const history = Object.create(PersistentStore.prototype);
  history.state = {snapshots:{},anomalies:[],alertPreferences:{priceMoveThresholdPct:3,volumeSpikeMultiplier:2}};
  history.scheduleSave = () => {};
  const b = new MarketBroadcaster({analyze: s => detectMarketAnomalies(s,history)});
  for (const change24h of [4,5,6,1,5]) {
    b.handleWsTick({...tick(),change24h});
    t.mock.timers.tick(1000);
  }
  assert.equal(history.getAnomalies().length,2);
  assert.equal(b.anomalies[0].observedValue,'+5.00% (24h)');
});

test('health, analytics and SSE provide the background result without running analysis again', async t => {
  const {fastify,broadcaster:b} = createApp();
  let count=0;
  b.analyze = () => { count++; return [{asset:'SOL',eventType:'test-fixture'}]; };
  t.after(async () => { b.stop(); await fastify.close(); });
  b.handleWsTick(tick());
  for (const url of ['/api/v1/markets','/api/v1/analytics','/api/v1/health']) {
    const res = await fastify.inject(url);
    assert.equal(res.statusCode,200);
    if(url.endsWith('analytics')) assert.equal(res.json().anomaliesCount,1);
  }
  assert.equal(count,1);
  const url = await fastify.listen({port:0,host:'127.0.0.1'});
  const response = await fetch(url + '/api/markets/stream',{signal:AbortSignal.timeout(5000)});
  const reader = response.body.getReader();
  const read = async () => new TextDecoder().decode((await reader.read()).value);
  assert.match(await read(),/event: snapshot/);
  b.handleWsTick(tick());
  assert.match(await read(),/event: tick/);
  await reader.cancel();
  assert.equal(count,2);
});

test('chart gaps stay unavailable instead of borrowing volume from another time', async t => {
  const {fetchRwaAssetDetailAndChart} = await import('../services/rwaDiscovery.mjs');
  const key = env.coingeckoApiKey;
  env.coingeckoApiKey='fixture';
  t.after(()=>{env.coingeckoApiKey=key;});
  t.mock.method(globalThis,'fetch',async()=>Response.json({prices:[[1,4],[2,7],[3,null]],total_volumes:[[2,0]]}));
  const result = await fetchRwaAssetDetailAndChart('chart-fixture');
  assert.deepEqual(result.points.map(point=>point.volume),[null,0]);
});
