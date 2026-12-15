import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PersistentStore } from '../db/store.mjs';
import { InvestigationEngine, compareVenues } from '../services/investigationEngine.mjs';
import { createApp } from '../app.mjs';
import { env } from '../config/env.mjs';
import { detectMarketAnomalies } from '../services/anomalyEngine.mjs';

function temporaryStore(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'ah-reports-'));
  const store = new PersistentStore(dir);
  t.after(() => {
    store.flush();
    for (const name of ['afterhours-store.json','afterhours-store.json.tmp']) {
      const file = path.join(dir,name);
      if (fs.existsSync(file)) fs.unlinkSync(file);
    }
    fs.rmdirSync(dir);
  });
  return store;
}
const a = { id:'nvidia-xstock', mint:'nv', symbol:'NVDAx', dex:'one', poolAddress:'a',
  baseMint:'nv', quoteMint:'usd', priceUsd:100, reserveUsd:100000, retrievedAt:1000000, source:'topPools' };
const b = { ...a, dex:'two', poolAddress:'b', priceUsd:103 };
const scan = (...rows) => ({state:'live',rows,checkedAt:rows[0].retrievedAt,expiresAt:rows[0].retrievedAt+180000});
const later = (r, delta, patch={}) => ({...r,retrievedAt:r.retrievedAt+delta,...patch});

test('only compare the same mint and coin across distinct qualified venues',()=>{
  for(const patch of [{id:'other'},{mint:'other'},{dex:a.dex},{poolAddress:a.poolAddress},
    {priceUsd:0},{priceUsd:null},{reserveUsd:9999},{retrievedAt:a.retrievedAt+30001}]) {
    assert.equal(compareVenues([a,{...b,...patch}]).length,0);
  }
  const c=compareVenues([b,a,{...a,poolAddress:'c',reserveUsd:11000,priceUsd:1}]);
  assert.equal(c.length,1);
  assert.equal(c[0].gapPct,3);
  assert.equal(c[0].low.poolAddress,'a');
});

test('dedup survives restart, clears on measured recovery, detects direction reversal',t=>{
  const store=temporaryStore(t);
  const engine=new InvestigationEngine(store);
  engine.pools(scan(a,b));
  engine.pools(scan(a,b));
  store.flush();
  assert.equal(store.persistence,'saved');
  const next=new PersistentStore(store.dataDir);
  const resumed=new InvestigationEngine(next);
  resumed.pools(scan(a,b));
  assert.equal(next.getMarketReports().length,1);
  resumed.pools(scan(a,{...b,priceUsd:101}));
  resumed.pools(scan(a,b));
  resumed.pools(scan(a,{...b,priceUsd:97}));
  next.flush();
  assert.equal(next.getMarketReports().length,3);
  assert.equal(next.getMarketReports()[0].confidence,'moderate');
});

test('stale and failed scans suppress comparisons and break time series without rearming a gap',t=>{
  const history=temporaryStore(t);
  const engine=new InvestigationEngine(history);
  engine.pools({...scan(a,b),partial:true});
  assert.equal(history.getMarketReports()[0].confidence,'limited');
  for(const state of ['stale','failed','unavailable']) {
    engine.pools({state});
    assert.deepEqual(engine.snapshot({state}).comparisons,[]);
  }
  engine.pools(scan(later(a,120000,{reserveUsd:20000}),later(b,120000)));
  assert.equal(history.getMarketReports().length,1);
});

test('reserve and price changes retain both samples and do not bridge a missing baseline',t=>{
  const history=temporaryStore(t);
  const engine=new InvestigationEngine(history);
  engine.pools(scan(a));
  engine.pools(scan(later(a,120000,{reserveUsd:75000,priceUsd:95})));
  const reports=history.getMarketReports();
  assert.deepEqual(reports.map(r=>r.type).sort(),['POOL_PRICE_MOVE','POOL_RESERVE_DROP']);
  assert.equal(reports[0].evidence.length,2);
  engine.pools(scan(later(a,240000,{reserveUsd:null,priceUsd:null})));
  engine.pools(scan(later(a,360000,{reserveUsd:0,priceUsd:60})));
  assert.equal(history.getMarketReports().length,2);
});

test('market reports are generated during ingestion with zero API reads',async t=>{
  const history=temporaryStore(t);
  const {fastify,broadcaster}=createApp({history});
  broadcaster.analyze=s=>detectMarketAnomalies(s,history);
  const tick = change24h => broadcaster.handleWsTick({coingeckoId:'solana',priceUsd:80,
    epochSec:Math.floor(Date.now()/1000),change24h});
  for(const n of [6,7,null,5]) tick(n);
  assert.equal(history.getMarketReports().length,1);
  tick(1); tick(5);
  assert.equal(history.getMarketReports().length,2);
  await fastify.close();
  assert.equal(new PersistentStore(history.dataDir).getMarketReports().length,2);
});

test('history is bounded and cannot overwrite an unreadable file',t=>{
  const store=temporaryStore(t);
  for(let i=0;i<110;i++)store.recordReports('market',[{key:String(i)}],new Set([String(i-1)]));
  store.flush();
  assert.equal(store.getMarketReports(200).length,100);
  fs.writeFileSync(store.file,'invalid');
  const failed=new PersistentStore(store.dataDir);
  failed.save();
  assert.equal(failed.persistence,'failed');
  assert.equal(fs.readFileSync(store.file,'utf8'),'invalid');
});

test('public API omits private conversations, agent uses observations with no quote or action',async t=>{
  const history=temporaryStore(t);
  history.state.investigations.push({prompt:'PRIVATE'});
  const before={...env};
  Object.assign(env,{coingeckoApiKey:'',llmProvider:'deterministic',finnhubApiKey:''});
  const calls=t.mock.method(globalThis,'fetch',async()=>{throw Error('unexpected network');});
  const {fastify,broadcaster}=createApp({history});
  try {
    const snapshot={...scan(a,b),alerts:[]};
    broadcaster.pools.snapshot=()=>snapshot;
    broadcaster.pools.onScan(snapshot);
    const res=await fastify.inject('/api/v1/investigations');
    assert.equal(res.statusCode,200);
    assert.equal(res.json().comparisons.length,1);
    assert.equal(res.json().history.length,1);
    assert.doesNotMatch(res.body,/PRIVATE/);
    const ask=async prompt=>(await fastify.inject({method:'POST',url:'/api/v1/agent',
      payload:{prompt,fromToken:'SOL',toToken:'NVDAx'}})).json();
    const answer=await ask('Investigate NVDAx alerts');
    assert.equal(answer.action,null);
    assert.match(answer.bullets[0],/3.00%/);
    assert.match(answer.bullets[1],/Historical/);
    assert.doesNotMatch(JSON.stringify(await ask('TSLAx alerts')), /NVDAx/);
    assert.equal(calls.mock.callCount(),0);
  } finally {
    await fastify.close();
    Object.assign(env,before);
  }
});

test('automatic scans recover after provider errors and isolate analysis failures',async t=>{
  const history=temporaryStore(t);
  const {fastify,broadcaster}=createApp({history});
  const monitor=broadcaster.pools;
  let n=0;
  monitor.scan=async()=>{
    if (++n===1) throw Error('outage');
    monitor.last={...scan(a,b),alerts:[],failures:[],checkedAt:a.retrievedAt};
  };
  monitor.now=()=>a.retrievedAt;
  try {
    await monitor.refresh();
    assert.equal(broadcaster.investigations.status.pools,'failed');
    const record=history.recordReports;
    history.recordReports=()=>{throw Error('analysis error');};
    await monitor.refresh();
    assert.equal(monitor.snapshot().state,'live');
    assert.equal(broadcaster.investigations.status.pools,'failed');
    history.recordReports=record;
    await monitor.refresh();
    assert.equal(broadcaster.investigations.status.pools,'live');
    assert.equal(history.getMarketReports().length,1);
  } finally {await fastify.close();}
});

test('24 hours of simulated two-minute scheduling survives outages and stops cleanly',async t=>{
  t.mock.timers.enable({apis:['Date','setInterval','setTimeout'],now:1000000});
  const history=temporaryStore(t);
  const {fastify,broadcaster}=createApp({history});
  const monitor=broadcaster.pools;
  let scans=0, failures=0;
  monitor.scan=async()=>{
    if (++scans % 60 === 0) throw Error('simulated timeout');
    const rows=[a,b].map(r=>({...r,retrievedAt:Date.now()}));
    monitor.last={...scan(...rows),alerts:[],failures:[]};
  };
  try {
    monitor.start();
    monitor.start();
    await monitor.flight;
    for (let i=0;i<720;i++) {
      t.mock.timers.tick(120000);
      await monitor.flight;
      const result=broadcaster.investigations.snapshot(monitor.snapshot());
      if (scans%60===0) {
        failures++;
        assert.equal(result.status.pools,'stale');
        assert.equal(result.comparisons.length,0);
      } else assert.equal(result.comparisons.length,1);
    }
    monitor.stop();
    t.mock.timers.tick(120000);
    assert.equal(scans,721);
    assert.equal(failures,12);
    assert.equal(history.getMarketReports().length,1);
  } finally {await fastify.close();}
});

test('failed writes leave reports visible in memory and recover on the next save',t=>{
  const history=temporaryStore(t);
  const original=history.file;
  history.file=path.join(history.dataDir,'missing','data.json');
  new InvestigationEngine(history).pools(scan(a,b));
  history.flush();
  assert.equal(history.persistence,'failed');
  assert.equal(history.getMarketReports().length,1);
  history.file=original;
  history.save();
  assert.equal(history.persistence,'saved');
  assert.equal(new PersistentStore(history.dataDir).getMarketReports().length,1);
});
