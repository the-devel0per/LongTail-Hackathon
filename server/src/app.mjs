import { timingSafeEqual } from 'node:crypto';
import { readCreditBalance, restUsage } from './services/coingeckoRest.mjs';
import { BriefingEngine } from './services/briefingEngine.mjs';
import { InvestigationEngine } from './services/investigationEngine.mjs';
import { store } from './db/store.mjs';
import { PoolMonitor } from './services/poolMonitor.mjs';
import Fastify from 'fastify';
import { env } from './config/env.mjs';
import { MarketBroadcaster } from './realtime/marketBroadcaster.mjs';
import { registerHealthRoutes } from './routes/health.mjs';
import { registerMarketRoutes } from './routes/markets.mjs';
import { registerV1Routes } from './routes/v1.mjs';

export function createApp({ history = store } = {}) {
  const secret = env.proxyToken;
  if ((env.production || secret) && secret.length < 32) throw Error('A server-side AFTERHOURS_PROXY_TOKEN of at least 32 characters is required.');
  const expected = Buffer.from('Bearer ' + secret);
  const fastify = Fastify({ logger: false, bodyLimit: 128 * 1024 });
  const broadcaster = new MarketBroadcaster();
  broadcaster.pools = new PoolMonitor();
  const engine = new InvestigationEngine(history);
  broadcaster.investigations = engine;
  broadcaster.briefings = new BriefingEngine(history, broadcaster);
  broadcaster.pools.onScan = snapshot => {
    try { engine.pools(snapshot); }
    catch { engine.status.pools = 'failed'; engine.previous.clear(); }
  };
  broadcaster.onAnalysis = (events, assets) => {
    try { engine.market(events, assets); }
    catch { engine.status.market = 'failed'; }
  };
  fastify.addHook('onClose', async () => {
    broadcaster.briefings.stop();
    broadcaster.pools.onScan = null;
    broadcaster.pools.stop();
    history.flush();
  });
  const rateBuckets = new Map();
  let nextSweep = 0;

  fastify.addHook('onRequest', async (request, reply) => {
    const origin = request.headers.origin;
    const local = !env.production && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin ?? '');
    if (origin && origin !== env.corsOrigin && !local) {
      return reply.code(403).send({ok:false,error:'Origin not allowed'});
    }
    reply.header('Vary','Origin');
    reply.header('Access-Control-Allow-Origin', local ? origin : env.corsOrigin);
    reply.header('X-Content-Type-Options','nosniff');
    reply.header('Cache-Control','no-store');
    reply.header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    reply.header('Access-Control-Allow-Headers', 'Content-Type, Authorization');

    if (request.method === 'OPTIONS') {
      return reply.code(204).send();
    }

    const ip = request.ip || 'local';
    const now = Date.now();
    if (now >= nextSweep) {
      for (const [key, value] of rateBuckets) if (now >= value.resetAt) rateBuckets.delete(key);
      nextSweep = now + 60_000;
    }
    const bucket = rateBuckets.get(ip) || { count: 0, resetAt: now + env.rateLimitWindowMs };
    if (now > bucket.resetAt) {
      bucket.count = 0;
      bucket.resetAt = now + env.rateLimitWindowMs;
    }
    bucket.count += 1;
    rateBuckets.set(ip, bucket);

    if (secret) {
      const supplied = Buffer.from(request.headers.authorization ?? '');
      if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
        return reply.code(401).send({ok:false,error:'Authenticated gateway required'});
      }
    }
    if (request.routeOptions.url === '/api/v1/agent') bucket.agent = (bucket.agent ?? 0) + 1;
    if (bucket.count > env.rateLimitMax || (request.routeOptions.url === '/api/v1/agent' && bucket.agent > 12)) {
      reply.header('Retry-After', String(Math.max(1, Math.ceil((bucket.resetAt - now) / 1000))));
      return reply.code(429).send({ ok: false, error: 'Rate limit exceeded' });
    }
  });

  let balance = null, checked = 0, flight;
  fastify.get('/api/v1/usage', async () => {
    if (Date.now() - checked >= 900_000 || !checked) {
      flight ??= readCreditBalance().then(result => { balance = result; }).catch(() => {
        balance = null;
      }).finally(() => { checked = Date.now(); flight = null; });
      await flight;
    }
    return { rest: restUsage(), account: balance, accountState: balance ? 'observed' : 'unavailable',
      briefing: broadcaster.briefings.status().usage };
  });
  registerHealthRoutes(fastify, broadcaster);
  registerMarketRoutes(fastify, broadcaster);
  registerV1Routes(fastify, broadcaster);

  return { fastify, broadcaster };
}
