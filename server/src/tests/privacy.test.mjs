import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../app.mjs';
import { env } from '../config/env.mjs';
import { store } from '../db/store.mjs';

test('shared history is closed, chat remains usable without storing prompts', async t => {
  const {fastify} = createApp();
  t.after(() => fastify.close());
  const before = structuredClone(store.state.investigations);
  const save = t.mock.method(store, 'save', () => {});
  const history = await fastify.inject('/api/v1/agent/history');
  assert.equal(history.statusCode, 403);
  assert.equal(history.json().investigations, undefined);
  const prev = env.llmProvider;
  env.llmProvider = 'deterministic';
  t.after(() => { env.llmProvider = prev; });
  t.mock.method(globalThis, 'fetch', async () => Response.json([]));
  const reply = await fastify.inject({method:'POST',url:'/api/v1/agent',payload:{prompt:'private-test-123'}});
  assert.equal(reply.statusCode, 200);
  assert.equal(reply.headers['cache-control'],'no-store');
  assert.ok(reply.json().content);
  assert.ok(!reply.body.includes('private-test-123'));
  assert.deepEqual(store.state.investigations, before);
  assert.equal(save.mock.callCount(), 0);
});

test('wallet success and error responses omit RPC endpoint and provider details', async t => {
  const {fastify} = createApp();
  t.after(() => fastify.close());
  const prev = env.solanaRpcUrl;
  env.solanaRpcUrl = 'https://example.invalid/private-test-123';
  t.after(() => { env.solanaRpcUrl = prev; });
  t.mock.method(globalThis, 'fetch', async (_, options) => {
    const {method} = JSON.parse(options.body);
    if(method==='getGenesisHash') return Response.json({result:env.solanaNetwork==='devnet'?'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG':'5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d'});
    return Response.json(method === 'getLatestBlockhash' ? {error:{message:env.solanaRpcUrl}} :
      {result:{value:method === 'getBalance' ? 0 : []}});
  });
  const wallet = await fastify.inject('/api/v1/wallet/11111111111111111111111111111111');
  assert.equal(wallet.statusCode, 200);
  assert.equal(wallet.json().rpcUrl, undefined);
  const error = await fastify.inject('/api/v1/wallet/blockhash');
  assert.equal(error.statusCode, 400);
  assert.ok(!(wallet.body + error.body).includes('private-test-123'));
});
