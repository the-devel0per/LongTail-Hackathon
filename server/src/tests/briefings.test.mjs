import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { PersistentStore } from '../db/store.mjs';
import { BriefingEngine, buildBriefing } from '../services/briefingEngine.mjs';
import { explainBriefing } from '../services/briefingAI.mjs';
import { env } from '../config/env.mjs';
import { createApp } from '../app.mjs';

const start = Date.parse('2026-12-13T02:00:00Z');
const period = 900000;
function inputs(now = start) {
  const token = (coingeckoId,change24h) => ({ available:true, coingeckoId, priceUsd:10, change24h,
    source:'coingecko-rest', lastUpdated:new Date(now).toISOString() });
  return [{assets:{NVDAx:token('nvidia-xstock',2),TSLAx:token('tesla-xstock',-1)},status:'UPDATED'},
    {state:'live',expiresAt:now+10000,checkedAt:now,partial:false},
    {status:{pools:'live',market:'evaluated'},history:[],comparisons:[]}];
}
function fixture(t,explain) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ah-brief-'));
  const history=new PersistentStore(dir);
  const clock={time:start};
  const now=()=>clock.time;
  const source={getSnapshot:()=>inputs(now())[0],pools:{snapshot:()=>inputs(now())[1]},
    investigations:{snapshot:()=>inputs(now())[2]}};
  const engine=new BriefingEngine(history,source,{now,explain});
  t.after(()=>{
    engine.stop();
    history.flush();
    for(const file of [history.file,history.file+'.tmp']) if(fs.existsSync(file)) fs.unlinkSync(file);
    fs.rmdirSync(dir);
  });
  return {history,clock,engine,source};
}

test('sample excludes wrong IDs, expired and future observations, no stale venue data',()=>{
  for(const patch of [{coingeckoId:'other'},{lastUpdated:new Date(start+1).toISOString()},
    {lastUpdated:new Date(start-env.staleThresholdMs).toISOString()},{change24h:null},{available:false}]) {
    const [m,p,i]=inputs();
    Object.assign(m.assets.NVDAx,patch);
    p.expiresAt=start;
    i.comparisons=[{gapPct:123}];
    const result=buildBriefing(m,p,i,null,start);
    assert.equal(result.coverage,'partial');
    assert.equal(result.regime.label,'unavailable');
    assert.equal(result.comparison,null);
  }
});

test('threshold multiples and confidence rank recent evidence with a three-report limit',()=>{
  const [m,p,i]=inputs();
  i.history=[1,2,3,4,5,6].map(n=>({timestamp:new Date(start-1000).toISOString(),
    thresholdMultiple:n,confidence:n===4?'moderate':'limited',evidence:[{id:n}]}));
  i.history[5].timestamp=new Date(start-period).toISOString();
  i.history[4].timestamp=new Date(start+1).toISOString();
  const b=buildBriefing(m,p,i,null,start);
  assert.deepEqual(b.reports.map(r=>r.thresholdMultiple),[4,3,2]);
  assert.equal(b.reportCount,4);
  assert.equal(b.regime.label,'mixed');
  const next=buildBriefing(...inputs(start+period),b,start+period);
  assert.equal(next.prior.reportCount,4);
  assert.equal(buildBriefing(...inputs(start+period*2),b,start+period*2).prior,null);
});

test('scheduler produces bounded history, avoids duplicate timers and resumes after restart',t=>{
  const {engine,clock,history,source}=fixture(t);
  t.mock.timers.enable({apis:['setInterval','setTimeout']});
  engine.start();engine.start();
  assert.equal(engine.status().state,'pending');
  for(let n=0;n<97;n++){
    clock.time=start+n*period;
    t.mock.timers.tick(30000);
  }
  engine.stop();
  clock.time+=period;
  t.mock.timers.tick(30000);
  assert.equal(engine.status().state,'stale');
  assert.equal(history.state.briefings.length,96);
  history.flush();
  const loaded=new PersistentStore(history.dataDir);
  const resumed=new BriefingEngine(loaded,source,{now:()=>clock.time});
  resumed.tick();resumed.tick();loaded.flush();
  assert.equal(loaded.state.briefings[0].generatedAt,clock.time);
  assert.equal(loaded.state.briefings[1].generatedAt,clock.time-period);
  assert.equal(resumed.status().usage.attempts,0);
});

test('AI single flight, cache, durable cap and UTC reset',async t=>{
  let calls=0;
  const {engine,clock,history}=fixture(t,async()=>{
    calls++;
    return {state:'ready',ref:'R',provider:'test',text:'The monitored pair has limited coverage.'};
  });
  engine.tick();
  const [a,b]=await Promise.all([engine.reply(true),engine.reply(true)]);
  assert.deepEqual(a.bullets,b.bullets);
  assert.equal(a.action,null);
  await engine.reply(true);
  assert.equal(calls,1);
  for(let i=0;i<3;i++){clock.time+=period;engine.tick();await engine.reply(true);}
  assert.equal(new PersistentStore(history.dataDir).state.briefingUsage.attempts,4);
  clock.time+=period;engine.tick();
  assert.match((await engine.reply(true)).warning,/limit-reached/);
  assert.equal(calls,4);
  clock.time+=86400000;engine.tick();await engine.reply(true);
  assert.equal(engine.status().usage.attempts,1);
  assert.equal(calls,5);
});

test('provider failures count once and interrupted requests cannot be retried on restart',async t=>{
  const {engine,history}=fixture(t,async()=>{throw Error('secret');});
  engine.tick();
  const response=await engine.reply(true);
  assert.match(response.warning,/failed/);
  assert.doesNotMatch(JSON.stringify(response),/secret/);
  await engine.reply(true);
  assert.equal(engine.status().usage.attempts,1);
  history.state.briefings[0].explanation={state:'pending'};
  history.save();
  assert.equal(new PersistentStore(history.dataDir).state.briefings[0].explanation.state,'failed');
});

test('storage failure or stale briefing blocks provider calls',async t=>{
  let calls=0;
  const {engine,history,clock}=fixture(t,async()=>{calls++;});
  engine.tick();
  t.mock.method(history,'save',()=>{history.persistence='failed';});
  assert.match((await engine.reply(true)).warning,/storage-failed/);
  assert.equal(engine.status().usage.attempts,0);
  clock.time+=period;
  assert.equal((await engine.reply(true)).feedStatus,'STALE');
  assert.equal(calls,0);
});

test('both provider formats accept only known evidence references and constrained text',async t=>{
  const before={...env};
  t.after(()=>Object.assign(env,before));
  const brief=buildBriefing(...inputs(),null,start);
  brief.private='PRIVATE';
  let answer;
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    assert.doesNotMatch(options.body,/PRIVATE/);
    const text=JSON.stringify(answer);
    return Response.json(url.includes('googleapis')?{candidates:[{content:{parts:[{text}]}}]}:
      {choices:[{message:{content:text}}]});
  });
  for(const llmProvider of ['gemini','openai']){
    Object.assign(env,{llmProvider,geminiApiKey:'fixture',openaiApiKey:'fixture'});
    answer={ref:'R',text:'The sample only covers two tokens.'};
    assert.equal((await explainBriefing(brief)).ref,'R');
    answer={ref:'R',text:'The sample cannot establish trade volume.'};
    assert.equal((await explainBriefing(brief)).ref,'R');
    for(const invalid of [{ref:'R',text:'Trade immediately.'},{ref:'V',text:answer.text},{ref:'R',text:'Buy this now.'},{ref:'R',text:'The market rose 50%.'}]){
      answer=invalid;await assert.rejects(explainBriefing(brief));
    }
  }
});

test('briefing history and agent are read-only, scoped to public evidence, with no auto quote',async t=>{
  const {history}=fixture(t);
  history.state.investigations.push({prompt:'PRIVATE'});
  const {fastify,broadcaster}=createApp({history});
  const calls=t.mock.method(globalThis,'fetch',async()=>{throw Error('unexpected');});
  try{
    const query=()=>fastify.inject({method:'POST',url:'/api/v1/agent',payload:{
      prompt:'Latest market briefing',messages:[{content:'PRIVATE'}],fromToken:'SOL',toToken:'NVDAx'}});
    assert.match((await query()).json().content,/pending/);
    const [m,p,i]=inputs(Date.now());
    broadcaster.getSnapshot=()=>m;
    broadcaster.pools.snapshot=()=>p;
    broadcaster.investigations.snapshot=()=>i;
    broadcaster.briefings.tick();
    const res=(await query()).json();
    assert.equal(res.action,null);
    assert.equal(calls.mock.callCount(),0);
    const list=await fastify.inject('/api/v1/briefings');
    assert.equal(list.json().history.length,1);
    const detail=await fastify.inject('/api/v1/briefings/'+res.briefingId);
    assert.equal(detail.json().evidence.R.label,'mixed');
    assert.equal(detail.headers['cache-control'],'no-store');
    assert.doesNotMatch(list.body+detail.body,/PRIVATE/);
    assert.equal((await fastify.inject('/api/v1/briefings/unknown')).statusCode,404);
  }finally{await fastify.close();}
});

test('partial coverage cannot be upgraded by two fresh equity prices alone',()=>{
  const [market,pools,analysis]=inputs();
  market.status='PARTIAL';
  assert.equal(buildBriefing(market,pools,analysis,null,start).coverage,'partial');
  market.status='LIVE';
  pools.partial=true;
  assert.equal(buildBriefing(market,pools,analysis,null,start).coverage,'partial');
  pools.partial=false;
  assert.equal(buildBriefing(market,pools,analysis,null,start).coverage,'complete');
});
