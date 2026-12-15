// Bounded live validation. No HTTP listener, wallets, AI or application history.
import fs from 'node:fs';
import path from 'node:path';
import { env } from './config/env.mjs';
import { readCreditBalance, restUsage } from './services/coingeckoRest.mjs';

if (!process.argv[2]) throw Error('Provide a new output directory');
if (env.wsUrl !== 'wss://stream.coingecko.com/v1' ||
    env.coingeckoBaseUrl !== 'https://pro-api.coingecko.com/api/v3') throw Error('Expected CoinGecko Pro endpoints');
const dir = path.resolve(process.argv[2]);
fs.mkdirSync(dir, { mode: 0o700 });
env.dataDir = dir;
const { createApp } = await import('./app.mjs');
const { store } = await import('./db/store.mjs');
const { fastify, broadcaster: b } = createApp();
const start = Date.now();
const deadline = start + 86400000;
const log = path.join(dir,'observations.ndjson');
const record = data => fs.appendFileSync(log, JSON.stringify({ time:new Date().toISOString(), ...data }) + '\n');
const baseline = await readCreditBalance().catch(()=>null);
let balance = baseline;
let lastCheck = start, lastSample = start, samples = 0, gaps = 0, stopped = false;
record({event:'start',pid:process.pid,deadline:new Date(deadline).toISOString(),baseline});
let timer;
async function finish(reason) {
  if (stopped) return;
  stopped = true;
  clearInterval(timer);
  b.stop();
  await fastify.close();
  const final = await readCreditBalance().catch(()=>null);
  record({event:'stop',reason,samples,gaps,final,rest:restUsage(),persistence:store.persistence,errorCode:store.persistenceCode});
  process.exit(reason === 'elapsed' ? 0 : 1);
}
async function sample() {
  if (stopped) return;
  const now = Date.now();
  if (now-lastSample > 90000) gaps++;
  lastSample=now;
  if (now >= deadline) return finish('elapsed');
  const s=b.getSnapshot(), p=b.pools.snapshot();
  record({ event:'sample', sample:++samples, market:s.status, coverage:s.coverage, ws:s.wsConnected,
    pools:p.state, partial:p.partial, matched:p.rows.length, investigations:b.investigations.status,
    briefing:b.briefings.status().state, retained:store.state.briefings.length, persistence:store.persistence,
    rest:restUsage(), balance, gaps, rss:process.memoryUsage().rss });
  if (store.persistence === 'failed' || restUsage().attempts >= 12000) return finish('safety-stop');
  if (now-lastCheck >= 900000) {
    lastCheck=now;
    balance=await readCreditBalance().catch(()=>null);
    if (!balance || balance.remaining < 15000 || baseline.remaining-balance.remaining >= 12000) return finish('credit-guard');
  }
}
if (!baseline || baseline.remaining < 15000) await finish('no-credit-baseline');
process.on('SIGINT',()=>finish('interrupted'));
process.on('SIGTERM',()=>finish('interrupted'));
b.start();
b.pools.start();
b.briefings.start();
timer=setInterval(()=>sample().catch(()=>finish('failed')),60000);
setTimeout(()=>sample().catch(()=>finish('failed')),35000);
