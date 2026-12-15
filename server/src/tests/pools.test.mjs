import test from 'node:test';
import assert from 'node:assert/strict';
import { PoolMonitor, withPool } from '../services/poolMonitor.mjs';
import { findTargetBySymbol } from '../services/assetDiscovery.mjs';
import { env } from '../config/env.mjs';
import { runMacroAgentQuery } from '../services/aiAgent.mjs';
import { createApp } from '../app.mjs';

const nv = findTargetBySymbol('NVDAx');
const mint = nv.solanaMint;
const id = nv.defaultId;
const pair = findTargetBySymbol('USDC').solanaMint;
const address = '11111111111111111111111111111111';
const link = address => ({data:{type:'token',id:'solana_'+address}});

function fixture() {
  const token = { ...link(mint).data, attributes:{address:mint, coingecko_coin_id:id},
    relationships:{top_pools:{data:[{type:'pool',id:'solana_'+address}]}} };
  const pool = { type:'pool', id:'solana_'+address,
    attributes:{ address, base_token_price_usd:'1', quote_token_price_usd:'100', reserve_in_usd:'1000', volume_usd:{h24:'0'} },
    relationships:{base_token:link(pair), quote_token:link(mint), dex:{data:{id:'fixture'}}} };
  const f = { token, pool, now:1000, calls:[], failed:[],
    list:[{id,symbol:nv.symbol,name:nv.name,platforms:{solana:mint}}] };
  f.monitor = new PoolMonitor({
    now:()=>f.now, discover:async()=>({ok:true,assets:f.list}),
    fetch:async path=>{
      f.calls.push(path);
      if (f.failed.some(k=>path.includes(k))) throw Object.assign(Error(),{status:429});
      if (path.startsWith('/coins')) return f.list;
      return path.includes('megafilter') ? {data:[pool],included:[token]} : {data:[token],included:[pool]};
    }
  });
  f.scan = async()=>{await f.monitor.refresh();return f.monitor.snapshot();};
  return f;
}

test('single flight and cached registry, dedupe sources, use correct price side, retain real zero',async()=>{
  const f=fixture();
  assert.equal(f.monitor.snapshot().state,'pending');
  await Promise.all([f.scan(),f.scan()]);
  assert.equal(f.calls.length,3);
  const s=await f.scan();
  assert.equal(f.calls.length,5);
  assert.equal(s.rows.length,1);
  assert.equal(s.rows[0].priceUsd,100);
  assert.equal(s.rows[0].volume24hUsd,0);
  assert.equal(s.rows[0].family,'xStocks');
  const row=withPool({id,routeAvailable:null,executionEligible:false,priceUsd:54},s);
  assert.equal(row.priceUsd,54);
  assert.equal(row.routeAvailable,null);
  assert.equal(row.executionEligible,false);
  assert.equal(withPool({id:'other'},s).poolEvidence.state,'unverified');
});

test('wrong coin, chain, relation and duplicate or conflicting mappings fail closed',async()=>{
  for (const mutate of [
    f=>f.token.attributes.coingecko_coin_id='other',
    f=>f.pool.relationships.network={data:{id:'eth'}},
    f=>f.pool.id='eth_'+address,
    f=>f.pool.relationships.quote_token=link(pair),
    f=>f.list.push({...f.list[0],id:'unrelated'}),
    f=>f.list[0].platforms.solana=pair,
    f=>f.token.attributes.address=pair,
  ]) {
    const f=fixture(); mutate(f);
    assert.deepEqual((await f.scan()).rows,[]);
  }
});

test('PAXG representations never inherit pool verification',async()=>{
  const gold=findTargetBySymbol('PAXG');
  for (const address of [gold.coinGeckoSolanaMint,gold.walletRepresentation.mint]) {
    const f=fixture();
    f.list.push({id:gold.defaultId, symbol:'PAXG',platforms:{solana:address}});
    const s=await f.scan();
    assert.equal(s.scannedMints,1);
    assert.equal(withPool({id:gold.defaultId},s).poolEvidence.state,'unverified');
  }
});

test('missing values cannot trigger reserve alerts, real drop can, expiry suppresses alerts',async()=>{
  const f=fixture();
  await f.scan();
  f.now+=120000;
  f.pool.attributes.reserve_in_usd='750';
  assert.equal((await f.scan()).alerts[0].dropPct,25);
  f.now+=180000;
  assert.equal(f.monitor.snapshot().state,'stale');
  assert.deepEqual(f.monitor.snapshot().alerts,[]);
  f.pool.attributes.reserve_in_usd='';
  f.pool.attributes.volume_usd.h24=-1;
  const s=await f.scan();
  assert.equal(s.rows[0].reserveUsd,null);
  assert.equal(s.rows[0].volume24hUsd,null);
  assert.deepEqual(s.alerts,[]);
});

test('partial rate limit, outage, bounded stale and recovery',async()=>{
  const f=fixture();
  f.failed=['multi'];
  const s=await f.scan();
  assert.equal(s.partial,true);
  assert.equal(s.failures[0].status,429);
  assert.equal(s.rows[0].source,'megafilter');
  f.failed.push('megafilter');
  const stale=await f.scan();
  assert.equal(stale.state,'stale');
  assert.equal(withPool({id},stale).onchainPriceUsd,null);
  f.now+=300000;
  assert.equal(f.monitor.snapshot().state,'failed');
  assert.deepEqual(f.monitor.snapshot().rows,[]);
  f.failed=[];
  assert.equal((await f.scan()).state,'live');
});

test('read-only pool API and alert endpoint use the monitor cache',async t=>{
  const {fastify,broadcaster}=createApp();
  t.after(()=>fastify.close());
  const f=fixture();
  broadcaster.pools=f.monitor;
  await f.scan();
  f.now+=120000;
  f.pool.attributes.reserve_in_usd='0';
  await f.scan();
  const count=f.calls.length;
  for (const path of ['pools','alerts','analytics']) {
    const res=await fastify.inject({url:'/api/v1/'+path});
    assert.equal(res.statusCode,200);
    assert.equal((res.json().alerts ?? res.json().poolAlerts)[0].dropPct,100);
  }
  assert.equal(f.calls.length,count);
});

test('agent fallback gives attributable pool evidence without default Jupiter action',async t=>{
  const before={...env};
  t.after(()=>Object.assign(env,before));
  Object.assign(env,{coingeckoApiKey:'',llmProvider:'deterministic',finnhubApiKey:''});
  const f=fixture();
  await f.scan();
  const ask=()=>runMacroAgentQuery('NVDAx liquidity?',{assets:{},poolSnapshot:()=>f.monitor.snapshot()},[],{fromToken:'SOL',toToken:'NVDAx'});
  const reply=await ask();
  assert.equal(reply.action,null);
  assert.match(reply.bullets[0],/nvidia-xstock.*1,000/);
  assert.ok(!reply.toolsUsed.includes('Jupiter Swap Quote'));
  f.now+=180000;
  assert.doesNotMatch((await ask()).bullets[0],/1,000/);
});

test('conflicting discovery identity never receives a live price',async()=>{
  const snapshot=await fixture().scan();
  const row=withPool({id,identity:'conflicting'},snapshot);
  assert.equal(row.poolEvidence.state,'unverified');
  assert.equal(row.onchainPriceUsd,null);
});

test('switching pool address suppresses reserve comparison, base price is independent',async()=>{
  const f=fixture();
  await f.scan();
  f.now+=120000;
  const other=findTargetBySymbol('TSLAx').solanaMint;
  f.pool.attributes.address=other;
  f.pool.id='solana_'+other;
  f.token.relationships.top_pools.data[0].id=f.pool.id;
  f.pool.attributes.reserve_in_usd='20';
  f.pool.relationships.base_token=link(mint);
  f.pool.relationships.quote_token=link(pair);
  const s=await f.scan();
  assert.equal(s.rows[0].priceUsd,1);
  assert.deepEqual(s.alerts,[]);
});

test('incomplete discovery remains partial on subsequent cached scans',async()=>{
  const f=fixture();
  f.monitor.discover=async()=>({ok:true,partial:true,assets:f.list});
  assert.equal((await f.scan()).partial,true);
  assert.equal((await f.scan()).partial,true);
});
