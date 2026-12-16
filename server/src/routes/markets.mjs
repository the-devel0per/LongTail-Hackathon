import { CoinGeckoHttpError } from '../services/coingeckoRest.mjs';

export function registerMarketRoutes(fastify, broadcaster) {
  fastify.get('/api/coingecko/markets', async (request, reply) => {
    const force = request.query?.force === '1';
    if (force) {
      try {
        return await broadcaster.refreshFromRest();
      } catch (err) {
        const status = err instanceof CoinGeckoHttpError ? err.status : 500;
        const message = err instanceof Error ? err.message : 'Failed to fetch CoinGecko markets';
        const snap = broadcaster.getSnapshot();
        if (Object.keys(snap.assets).length > 0) {
          return { ...snap, error: message };
        }
        return reply.code(status).send({ ok: false, status: 'OFFLINE', error: message });
      }
    }
    return broadcaster.getSnapshot();
  });

  fastify.get('/api/markets/stream', (request, reply) => {
    if (broadcaster.clients.size >= broadcaster.maxClients) {
      return reply.code(503).send({ ok: false, error: 'Too many active stream connections' });
    }
    reply.hijack();
    reply.raw.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });

    const heartbeat = setInterval(() => {
      try {
        reply.raw.write(': heartbeat\n\n');
      } catch {
        clearInterval(heartbeat);
      }
    }, 20_000);

    reply.raw.on('close', () => {
      clearInterval(heartbeat);
    });

    if (!broadcaster.addSseClient(reply)) {
      clearInterval(heartbeat);
      reply.raw.end();
    }
  });
}
