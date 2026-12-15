import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { swapFundingIssue, balanceStatus, mergeBalances, spendable } from '../../../src/services/walletBalanceState.ts';

// Match Vite's extensionless TS imports in Node 24 without generating files.
const hooks = registerHooks({
  resolve(path, context, next) {
    if (context.parentURL?.endsWith('.ts') && path.startsWith('.') && !path.endsWith('.ts')) path += '.ts';
    return next(path, context);
  },
});
const { useAfterHoursStore: store } = await import('../../../src/store/useAfterHoursStore.ts');
hooks.deregister();

const A = '11111111111111111111111111111111';
const B = 'So11111111111111111111111111111111111111112';
const wallet = { connected: true, address: A, balances: { SOL: null, USDC: null, TSLAx: null, NVDAx: null, PAXG: null }, holdings: [] };
function sample(address, SOL = 1, observedAt = new Date().toISOString()) {
  return { ok: true, address, network: 'devnet', balances: { SOL, USDC: 0 }, holdings: [],
    sources: Object.fromEntries(['native','spl-token','token-2022'].map(k => [k, {status: 'Live', observedAt}])) };
}
test('zero, unavailable, stale and failed are distinct', () => {
  const live = mergeBalances(wallet, 'devnet', sample(A), 'Unverified');
  assert.equal(spendable(live, 'USDC'), 0);
  assert.equal(balanceStatus(live, 'NVDAx'), 'Unavailable');
  assert.equal(balanceStatus(live, 'SOL', Date.now() + 90000), 'Stale');
  const stale = mergeBalances(live, 'devnet', null, 'Failed');
  assert.equal(stale.balances.SOL, 1);
  assert.equal(stale.sources.native.observedAt, live.sources.native.observedAt);
  assert.equal(spendable(stale, 'SOL'), null);
  assert.equal(balanceStatus(mergeBalances(wallet, 'devnet', null, 'Failed'), 'SOL'), 'Failed');
});
test('reject a different address, wrong cluster or malformed amount', () => {
  for (const r of [sample(B), {...sample(A), network: 'mainnet-beta'}, sample(A, -1)]) {
    const next = mergeBalances(wallet, 'devnet', r, 'Unverified');
    assert.equal(balanceStatus(next, 'SOL'), 'Unverified');
    assert.equal(next.balances.SOL, null);
  }
});
for (const mode of ['switch', 'switch back', 'disconnect', 'refresh', 'late error']) {
  test('ignores obsolete request on ' + mode, async t => {
    const listeners = {};
    globalThis.window = { phantom: { solana: {
      isPhantom: true, connect: async () => ({publicKey: A}), disconnect: async () => {},
      on: (name, handler) => { listeners[name] = handler; },
    }}};
    t.after(async () => { await store.getState().disconnectWallet(); delete globalThis.window; });
    let finish;
    t.mock.method(globalThis, 'fetch', async url => {
      if (!finish) return new Promise(resolve => { finish = resolve; });
      return Response.json(sample(url.split('/').pop(), 2));
    });
    const first = store.getState().connectWallet('phantom');
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(balanceStatus(store.getState().wallet, 'SOL'), 'Pending');
    if (mode === 'disconnect') await store.getState().disconnectWallet();
    else if (mode === 'refresh') await store.getState().refreshWalletBalances();
    else {
      listeners.accountChanged(B);
      if (mode === 'switch back') listeners.accountChanged(A);
    }
    await new Promise(resolve => setImmediate(resolve));
    finish(Response.json(mode === 'late error' ? {ok: false} : sample(A)));
    await first;
    const state = store.getState();
    assert.equal(state.wallet.balances.SOL, mode === 'disconnect' ? null : 2);
    assert.equal(state.walletError, null);
    assert.equal(state.walletBalancesLoading, false);
  });
}

test('partial refresh leaves only the failed program stale', () => {
  const r = sample(A, 2, new Date(Date.now() - 5000).toISOString());
  r.network = 'mainnet-beta';
  Object.assign(r.balances, { PAXG: 0, NVDAx: 0.5, TSLAx: 1 });
  const previous = mergeBalances(wallet, r.network, r, 'Unverified');
  const refresh = structuredClone(r);
  refresh.sources['token-2022'] = { status: 'Unavailable', observedAt: null };
  refresh.balances.NVDAx = null;
  refresh.balances.SOL = 3;
  const next = mergeBalances(previous, r.network, refresh, 'Unverified');
  assert.equal(spendable(next, 'SOL'), 3);
  assert.equal(next.balances.NVDAx, 0.5);
  assert.equal(spendable(next, 'NVDAx'), null);
  assert.equal(balanceStatus(next, 'TSLAx'), 'Stale');
  assert.equal(next.sources['token-2022'].observedAt, r.sources['token-2022'].observedAt);
});

test('mainnet preview rejects devnet funds, wrong addresses, stale balances and spending the fee reserve',()=>{
  const response={ok:true,network:'mainnet-beta',address:A,payerStatus:'ready',
    balances:{SOL:1,USDC:2},sources:{native:{status:'Live',observedAt:new Date().toISOString()},
      'spl-token':{status:'Live',observedAt:new Date().toISOString()}}};
  const issue=(patch,amount=0.5,symbol='SOL')=>swapFundingIssue({...response,...patch},A,symbol,amount);
  assert.equal(issue({}),null);
  assert.match(issue({network:'devnet'}),/unavailable/);
  assert.match(issue({address:B}),/unavailable/);
  assert.match(issue({payerStatus:'missing'}),/No mainnet account/);
  assert.match(issue({payerStatus:'unsupported'}),/standard mainnet/);
  assert.match(issue({sources:{native:{status:'Live',observedAt:new Date(0).toISOString()}}}),/stale/);
  assert.match(issue({},1),/fees/);
  assert.match(issue({},2.79994),/Insufficient/);
  assert.match(issue({balances:{SOL:0,USDC:200}},1,'USDC'),/fees/);
  assert.equal(issue({},2,'USDC'),null);
});