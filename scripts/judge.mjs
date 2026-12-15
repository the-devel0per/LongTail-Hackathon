// Local, read-only judge gateway. The regular dev and production entry points are unchanged.
import { createServer } from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { resolve, sep, extname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { env } from '../server/src/config/env.mjs';

const reads = new Set([
  '/api/health','/api/coingecko/ping','/api/coingecko/markets','/api/markets/stream',
  ...['health','markets','assets','rwa','rwa/discover','pools','analytics','alerts',
    'investigations','briefings','swap/assets','swap/quote'].map(name => '/api/v1/' + name),
]);
const mime = { '.html':'text/html; charset=utf-8', '.js':'text/javascript', '.css':'text/css', '.svg':'image/svg+xml' };

export function judgeServer({ password, dist, routing, origin, token }) {
  if (!password || password.length < 16 || !token || token.length < 32) throw Error('Set a strong judge password and gateway secret');
  const root = realpathSync(dist);
  if (!statSync(resolve(root, 'index.html')).isFile()) throw Error('Build the dashboard first');
  const expected = Buffer.from('Basic ' + Buffer.from('judge:' + password).toString('base64'));
  return createServer((req,res) => {
    const deny = code => { res.writeHead(code); res.end(); };
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('X-Frame-Options','DENY');
    res.setHeader('Referrer-Policy','no-referrer');
    if (req.headers.origin && req.headers.origin !== origin) return deny(403);
    const credentials = Buffer.from(req.headers.authorization || '');
    if (credentials.length !== expected.length || !timingSafeEqual(credentials,expected)) {
      res.setHeader('WWW-Authenticate','Basic realm="AfterHours judge"');
      return deny(401);
    }
    const pathname = req.url.split('?')[0];
    if (pathname.startsWith('/api/')) {
      const read = req.method === 'GET' && (reads.has(pathname) ||
        /^\/api\/v1\/(briefings\/\d+|rwa\/[a-z0-9_-]+\/chart|verification\/[A-Za-z0-9]+)$/.test(pathname));
      const ask = req.method === 'POST' && pathname === '/api/v1/agent' &&
        req.headers.origin === origin && req.headers['content-type']?.split(';')[0] === 'application/json';
      if (!read && !ask) return deny(403);
      req.headers.authorization = 'Bearer ' + token;
      return routing(req,res);
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') return deny(405);
    if (!/^\/(?:index\.html|(?:coingecko-mark|favicon|gecko-avatar)\.svg|assets\/[a-zA-Z0-9_.-]+\.(?:js|css|svg))?$/.test(pathname)) return deny(404);
    try {
      const file = realpathSync(resolve(root, pathname === '/' ? 'index.html' : pathname.slice(1)));
      if (!file.startsWith(root + sep)) return deny(404);
      const data = readFileSync(file);
      res.setHeader('Content-Type',mime[extname(file)]);
      res.end(req.method === 'GET' ? data : undefined);
    } catch { return deny(404); }
  });
}

export async function startJudge({ dist = resolve(env.rootDir,'dist'), port = Number(process.env.JUDGE_PORT || 8080),
  dataDir = resolve(env.rootDir,'judge.local'), password = process.env.JUDGE_PASSWORD } = {}) {
  const origin = process.env.JUDGE_ORIGIN || 'http://127.0.0.1:' + port;
  if (origin !== 'http://127.0.0.1:' + port &&
      (!origin.startsWith('https://') || new URL(origin).origin !== origin)) throw Error('Invalid judge origin');
  // Set runtime policy before loading the store. Keep demo state separate from regular sessions.
  Object.assign(env,{production:true, corsOrigin:origin, proxyToken:randomBytes(32).toString('hex'),
    solanaNetwork:'devnet',enableMainnetTx:false,
    dataDir});
  const {createApp}=await import('../server/src/app.mjs');
  const {fastify,broadcaster}=createApp();
  await fastify.ready();
  const server=judgeServer({dist,password,origin,token:env.proxyToken,routing:fastify.routing});
  await new Promise((ok,fail)=>server.once('error',fail).listen(port,'127.0.0.1',ok));
  broadcaster.start();
  broadcaster.pools.start();
  broadcaster.briefings.start();
  async function stop() {
    broadcaster.stop();
    server.close();
    server.closeAllConnections();
    await fastify.close();
  }
  return {server,stop,origin};
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const {origin,stop}=await startJudge();
  console.log('Judge preview ready at ' + origin);
  for (const signal of ['SIGINT','SIGTERM']) process.once(signal,async()=>{await stop();process.exit(0);});
}
