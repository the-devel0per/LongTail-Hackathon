import { CoinGeckoHttpError, pingCoinGecko } from '../services/coingeckoRest.mjs';

export function registerHealthRoutes(fastify, broadcaster) {
  fastify.get('/api/health', async () => {
    const snap = broadcaster.getSnapshot();
    return {
      ok: true,
      marketReady: snap.ok,
      coverage: snap.coverage,
      diagnostics: snap.diagnostics,
      status: snap.status,
      wsConnected: snap.wsConnected,
      updatedAt: snap.updatedAt,
    };
  });

  fastify.get('/api/coingecko/ping', async (_request, reply) => {
    try {
      return await pingCoinGecko();
    } catch (err) {
      const status = err instanceof CoinGeckoHttpError ? err.status : 500;
      const message = err instanceof Error ? err.message : 'CoinGecko ping failed';
      return reply.code(status).send({ ok: false, error: message });
    }
  });
}
