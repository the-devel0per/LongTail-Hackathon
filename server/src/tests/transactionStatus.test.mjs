import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyTransaction, pollTransaction } from '../../../src/services/transactionStatus.ts';

const confirmed = { ok: true, signature: 'expected', found: true, err: null, confirmationStatus: 'confirmed' };
for (const [name, patch, expected] of [
  ['success', {}, 'confirmed'],
  ['finalized', { confirmationStatus: 'finalized' }, 'finalized'],
  ['execution error', { err: { InstructionError: [1, 'error'] } }, 'failed'],
  ['pending', { confirmationStatus: 'processed' }, 'pending'],
  ['unseen', { found: false }, 'pending'],
  ['wrong signature', { signature: 'other' }, 'unverified'],
  ['missing err', { err: undefined }, 'unverified'],
  ['malformed error', {err: false}, 'unverified'],
  ['bad response', { ok: false }, 'unverified'],
]) test(name, () => assert.equal(classifyTransaction('expected', { ...confirmed, ...patch }), expected));

for (const attempts of [12, 15]) test('poll limit ' + attempts, async () => {
  let calls = 0;
  const result = await pollTransaction('expected', async () => {
    if (++calls % 2) throw Error('offline');
    return { ...confirmed, found: false };
  }, attempts, () => true, async () => {});
  assert.equal(result, 'unverified');
  assert.equal(calls, attempts);
});

test('cancelled operation stops before reading', async () => {
  let active = true;
  let calls = 0;
  await pollTransaction('expected', async () => { calls++; return confirmed; }, 15,
    () => active, async () => { active = false; });
  assert.equal(calls, 0);
});

test('transient outage followed by confirmation', async () => {
  let tries = 0;
  const result = await pollTransaction('expected', async () => {
    if (++tries === 1) throw Error('offline');
    return confirmed;
  }, 15, () => true, async () => {});
  assert.equal(result, 'confirmed');
  assert.equal(tries, 2);
});
