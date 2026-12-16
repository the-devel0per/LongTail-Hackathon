import {ranking,quoteFor,reviewedPair} from '../services/swapAssetDiscovery.mjs';
import { withPool } from '../services/poolMonitor.mjs';
import { findTargetBySymbol } from '../services/assetDiscovery.mjs';
import { env } from '../config/env.mjs';
import { TARGET_ASSETS } from '../services/assetDiscovery.mjs';
import { discoverRwaAssets, fetchRwaAssetDetailAndChart } from '../services/rwaDiscovery.mjs';
import { analyzeRwaMarkets } from '../services/rwaEngine.mjs';
import { buildAssetVerification } from '../services/verificationEngine.mjs';
import {
  simulateDevnetSpend,
  getLatestSolanaBlockhash,
  getTransactionStatus,
  getWalletBalances,
  sendSignedTransaction,
} from '../services/solanaRpc.mjs';
import {
  fetchJupiterQuote,
  prepareJupiterSwapTransaction,
  simulateJupiterSwapTransaction,
} from '../services/jupiterService.mjs';
import { runMacroAgentQuery } from '../services/aiAgent.mjs';
import { store } from '../db/store.mjs';

export function registerV1Routes(fastify, broadcaster) {
  const briefs = broadcaster.briefings;
  fastify.get('/api/v1/briefings', async (_request, reply) => {
    reply.header('Cache-Control', 'no-store');
    return { ...briefs.status(), history: briefs.history.state.briefings.map(b => ({
      id:b.id, generatedAt:b.generatedAt, coverage:b.coverage, regime:b.regime.label,
      reportCount:b.reportCount, truncated:b.truncated, explanation:b.explanation?.state ?? null,
    })) };
  });
  fastify.get('/api/v1/briefings/:id', async (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    const brief = briefs.history.state.briefings.find(b => b.id === request.params.id);
    if (!brief) return reply.code(404).send({ok:false,error:'Briefing unavailable'});
    return { ...brief, evidence: { R:brief.regime, V:brief.comparison,
      ...Object.fromEntries(brief.reports.map((report,i) => ['E' + (i+1), report])) } };
  });
  const pools = () => broadcaster.pools.snapshot();
  const investigations = () => broadcaster.investigations.snapshot(pools());
  fastify.get('/api/v1/investigations', async (_request, reply) => {
    reply.header('Cache-Control', 'no-store');
    return investigations();
  });
  fastify.get('/api/v1/pools', async () => pools());
  fastify.get('/api/v1/health', async () => {
    const snap = broadcaster.getSnapshot();
    return {
      ok: true,
      marketReady: snap.ok,
      briefingStatus: briefs.status(),
      investigationStatus: investigations().status,
      persistence: investigations().persistence,
      poolStatus: pools().state, poolPartial: pools().partial,
      coverage: snap.coverage,
      diagnostics: snap.diagnostics,
      version: 'v1',
      status: snap.status,
      wsConnected: snap.wsConnected,
      solanaNetwork: env.solanaNetwork,
      enableMainnetTx: env.enableMainnetTx,
      jupiterSupportedOnActiveNetwork: env.solanaNetwork === 'mainnet-beta',
      updatedAt: snap.updatedAt,
      serverTime: new Date().toISOString(),
    };
  });

  fastify.get('/api/v1/markets', async (request) => {
    const force = request.query?.force === '1';
    if (force) {
      try {
        await broadcaster.refreshFromRest();
      } catch {
        // Return latest snapshot with error state
      }
    }
    const snap = broadcaster.getSnapshot();
    return snap;
  });

  fastify.get('/api/v1/assets', async () => {
    return {
      assets: TARGET_ASSETS,
      count: TARGET_ASSETS.length,
    };
  });

  fastify.get('/api/v1/rwa', async () => {
    const snap = broadcaster.getSnapshot();
    const result = await analyzeRwaMarkets(snap);
    const current = pools();
    return { ...result, assets: result.assets.map(a => withPool(a, current, findTargetBySymbol(a.symbol)?.defaultId)) };
  });

  fastify.get('/api/v1/rwa/discover', async (request, reply) => {
    try {
      const force = request.query?.force === '1' || request.query?.force === 'true';
      const result = await discoverRwaAssets(force);
      const current = pools();
      return { ...result, assets: result.assets.map(a => withPool(a, current)) };
    } catch (err) {
      const status = typeof err?.status === 'number' ? err.status : 502;
      return reply.code(status).send({
        ok: false,
        errorCode: err?.errorCode || 'PROVIDER_ERROR',
        error: err instanceof Error ? err.message : 'Failed to discover CoinGecko RWA assets',
      });
    }
  });

  fastify.get('/api/v1/rwa/:id/chart', {
    schema: {
      params: {
        type: 'object',
        required: ['id'],
        properties: {
          id: { type: 'string', minLength: 1, maxLength: 100, pattern: '^[a-z0-9-]+$' },
        },
      },
      querystring: {
        type: 'object',
        properties: {
          days: { type: 'string', enum: ['1H', '1h', '1', '7', '30', '90', '365'] },
        },
      },
    },
  }, async (request, reply) => {
    try {
      const { id } = request.params;
      const days = request.query?.days || '7';
      return withPool(await fetchRwaAssetDetailAndChart(id, days), pools());
    } catch (err) {
      return reply.code(502).send({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to fetch RWA chart data',
      });
    }
  });

  fastify.get('/api/v1/analytics', async () => {
    const snap = broadcaster.getSnapshot();
    const anomalies = snap.anomalies ?? [];
    return {
      generatedAt: new Date().toISOString(),
      feedStatus: snap.status,
      anomaliesCount: anomalies.length,
      anomalies,
      poolAlerts: pools().alerts,
      venueComparisons: investigations().comparisons,
      storedAnomalies: store.getAnomalies(15),
    };
  });

  fastify.get('/api/v1/alerts', async () => {
    return {
      poolAlerts: pools().alerts,
      marketReports: investigations().history.slice(0, 25),
      preferences: store.getAlertPreferences(),
      anomalies: store.getAnomalies(25),
    };
  });

  fastify.post('/api/v1/alerts/preferences', {
    schema: {
      body: {
        type: 'object',
        additionalProperties: false,
        properties: {
          priceMoveThresholdPct: { type: 'number', minimum: 0.1, maximum: 100 },
          rwaSpreadThresholdPct: { type: 'number', minimum: 0.1, maximum: 100 },
          volumeSpikeMultiplier: { type: 'number', minimum: 1.1, maximum: 100 },
        },
      },
    },
  }, async (request, reply) => {
    if (env.production) {
      return reply.code(403).send({ ok: false, error: 'Global alert preferences cannot be modified publicly.' });
    }
    const body = request.body || {};
    const patch = {};
    if (typeof body.priceMoveThresholdPct === 'number' && body.priceMoveThresholdPct >= 0.1 && body.priceMoveThresholdPct <= 100) {
      patch.priceMoveThresholdPct = body.priceMoveThresholdPct;
    }
    if (typeof body.rwaSpreadThresholdPct === 'number' && body.rwaSpreadThresholdPct >= 0.1 && body.rwaSpreadThresholdPct <= 100) {
      patch.rwaSpreadThresholdPct = body.rwaSpreadThresholdPct;
    }
    if (typeof body.volumeSpikeMultiplier === 'number' && body.volumeSpikeMultiplier >= 1.1 && body.volumeSpikeMultiplier <= 100) {
      patch.volumeSpikeMultiplier = body.volumeSpikeMultiplier;
    }
    if (Object.keys(patch).length === 0) {
      return reply.code(400).send({ ok: false, error: 'No valid preference fields provided' });
    }
    const preferences = store.updateAlertPreferences(patch);
    if (store.persistence === 'failed') return reply.code(503).send({ok:false,error:'Preferences could not be saved'});
    return { ok: true, preferences };
  });

  // No authenticated owner exists for legacy investigations.
  fastify.get('/api/v1/agent/history', async (_request, reply) =>
    reply.header('Cache-Control', 'no-store').code(403).send({ ok: false, error: 'History is private.' })
  );

  fastify.post('/api/v1/agent', {
    schema: {
      body: {
        type: 'object',
        properties: {
          prompt: { type: 'string' },
          messages: { type: 'array', maxItems: 12 },
          fromToken: { type: 'string', maxLength: 24 },
          toToken: { type: 'string', maxLength: 24 },
          assetKey: { type: 'string', maxLength: 160 },
          inputMint: { type: 'string', maxLength: 64 },
        },
      },
    },
  }, async (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    const prompt = typeof request.body?.prompt === 'string' ? request.body.prompt.trim() : '';
    const messages = Array.isArray(request.body?.messages) ? request.body.messages.slice(-6) : [];
    const fromToken = typeof request.body?.fromToken === 'string' ? request.body.fromToken : undefined;
    const toToken = typeof request.body?.toToken === 'string' ? request.body.toToken : undefined;
    if (prompt.length > 2000) return reply.code(400).send({ok:false,error:'Prompt exceeds 2,000 characters'});
    if (!prompt) {
      return reply.code(400).send({ ok: false, error: 'Prompt is required' });
    }
    const snap = broadcaster.getSnapshot();
    if (/^(?:explain |show |get )?(?:the )?(?:latest |current )?(?:market |rwa )?briefing[.!?]?$/i.test(prompt)) {
      return {ok:true,...await briefs.reply(/^explain /i.test(prompt))};
    }
    const response = await runMacroAgentQuery(prompt, { ...snap, poolSnapshot: pools, investigations }, messages, { fromToken, toToken,
      assetKey:typeof request.body?.assetKey==='string'?request.body.assetKey:undefined,
      inputMint:typeof request.body?.inputMint==='string'?request.body.inputMint:undefined });
    return { ok: true, ...response };
  });

  fastify.get('/api/v1/wallet/blockhash', async (_request, reply) => {
    try {
      const data = await getLatestSolanaBlockhash();
      return { ok: true, ...data };
    } catch (err) {
      return reply.code(400).send({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to fetch latest blockhash',
      });
    }
  });

  fastify.get('/api/v1/wallet/:address', async (request, reply) => {
    try {
      reply.header('Cache-Control','no-store');
      const data = await getWalletBalances(request.params.address,{swap:request.query?.scope==='swap'});
      return { ok: true, ...data };
    } catch (err) {
      return reply.code(400).send({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to fetch wallet balances',
      });
    }
  });

  fastify.get('/api/v1/wallet/tx/:signature', async (request, reply) => {
    try {
      const data = await getTransactionStatus(request.params.signature);
      return { ok: true, ...data };
    } catch (err) {
      return reply.code(400).send({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to fetch transaction status',
      });
    }
  });

  fastify.post('/api/v1/wallet/tx/send', async (request, reply) => {
    try {
      const signedTransaction = request.body?.signedTransaction;
      const data = await sendSignedTransaction(signedTransaction);
      return { ok: true, ...data };
    } catch (err) {
      return reply.code(400).send({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to submit signed transaction',
      });
    }
  });

  fastify.get('/api/v1/swap/assets', async (request,reply)=>{
    try { return await ranking(request.query?.inputMint); }
    catch (error) {
      return reply.code(error.status===400?400:503).send({assets:[],status:'failed',
        error:error.message==='Identity mismatch'?'Identity mismatch':'Verification unavailable'});
    }
  });

  fastify.get('/api/v1/swap/quote', async (request, reply) => {
    try {
      const quote = await quoteFor(request.query || {});
      return { ok: true, quote };
    } catch (err) {
      const status = typeof err?.status === 'number' ? err.status : 400;
      return reply.code(status).send({
        ok: false,
        errorCode: err?.errorCode || 'PROVIDER_ERROR',
        error: err instanceof Error ? err.message : 'Jupiter quote failed',
      });
    }
  });

  fastify.post('/api/v1/swap/prepare', async (request, reply) => {
    try {
      const { quoteResponse, userPublicKey } = request.body || {};
      const prepared = await prepareJupiterSwapTransaction({ quoteResponse, userPublicKey, pair:await reviewedPair(quoteResponse) });
      return { ok: true, ...prepared };
    } catch (err) {
      const status = typeof err?.status === 'number' ? err.status : 400;
      return reply.code(status).send({
        ok: false,
        errorCode: err?.errorCode || 'PROVIDER_ERROR',
        error: err instanceof Error ? err.message : 'Failed to prepare swap transaction',
      });
    }
  });

  fastify.post('/api/v1/wallet/simulate-devnet', async (request,reply)=>{
    reply.header('Cache-Control','no-store');
    try { return {ok:true,...await simulateDevnetSpend(request.body??{})}; }
    catch(error) { return reply.code(400).send({ok:false,error:error.message}); }
  });

  fastify.post('/api/v1/swap/simulate', async (request, reply) => {
    try {
      const { quoteResponse, userPublicKey } = request.body || {};
      const simulated = await simulateJupiterSwapTransaction({ quoteResponse, userPublicKey, pair:await reviewedPair(quoteResponse) });
      return { ok: true, ...simulated };
    } catch (err) {
      const status = typeof err?.status === 'number' ? err.status : 400;
      return reply.code(status).send({
        ok: false,
        errorCode: err?.errorCode || 'PROVIDER_ERROR',
        error: err instanceof Error ? err.message : 'Failed to simulate swap transaction',
      });
    }
  });

  fastify.get('/api/v1/verification/:symbol', {
    schema: {
      params: {
        type: 'object',
        required: ['symbol'],
        properties: {
          symbol: { type: 'string', minLength: 1, maxLength: 24, pattern: '^[A-Za-z0-9._-]+$' },
        },
      },
    },
  }, async (request) => {
    const snap = broadcaster.getSnapshot();
    const verification = await buildAssetVerification(request.params.symbol, snap);
    return withPool(verification, pools(), verification.assetIdentity.coingeckoId);
  });
}
