import {simulationProblem} from '../../../src/services/backendApi.ts';
import {PublicKey,TransactionMessage,VersionedTransaction} from '@solana/web3.js';
import {inspectUnsigned,prepareJupiterSwapTransaction} from '../services/jupiterService.mjs';
import {env} from '../config/env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { simulateJupiterSwapTransaction } from '../services/jupiterService.mjs';

const inputMint = 'So11111111111111111111111111111111111111112';
const outputMint = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const userPublicKey = '11111111111111111111111111111111';
const request = { userPublicKey, quoteResponse: {
  inputMint, outputMint, inAmount: '1', outAmount: '2', routePlan: [{swapInfo:{ammKey:inputMint}}],
} };

const payer=new PublicKey(userPublicKey);
const msg=new TransactionMessage({payerKey:payer,recentBlockhash:userPublicKey,
  instructions:[{programId:new PublicKey('JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4'),
    keys:[],data:Buffer.alloc(0)}]}).compileToV0Message();
const prepared={swapTransaction:Buffer.from(new VersionedTransaction(msg).serialize()).toString('base64'),
  lastValidBlockHeight:100,prioritizationFeeLamports:100};
const genesis={result:'5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d'};
const fee={result:{value:5100}};
const funded={result:{value:[{lamports:10000000,owner:userPublicKey,executable:false,data:['','base64']}]}};
function responsesFor(value) {
  return [prepared,genesis,fee,funded,{result:{context:{slot:1},value}}];
}

for (const [name, value, outcome] of [
  ['valid dry run', {err: null, unitsConsumed: 123, logs: ['ok']}, true],
  ['insufficient fees', {err: 'InsufficientFundsForFee'}, false],
  ['program failure', {err: {InstructionError: [0, 'InvalidArgument']}}, false],
  ['missing value', undefined],
  ['missing err', {}],
  ['invalid result', {err: false}],
]) test(name, async t => {
  const responses=responsesFor(value);
  t.mock.method(globalThis, 'fetch', async () => Response.json(responses.shift()));
  const task = simulateJupiterSwapTransaction(request);
  if (outcome === undefined) return assert.rejects(task, /unverified/);
  const result = await task;
  assert.equal(result.networkFeeLamports,5100);
  assert.equal(result.prioritizationFeeLamports,100);
  assert.equal(result.swapTransaction,undefined);
  assert.equal(result.routeVerified, outcome);
  assert.deepEqual(result.err, value.err);
  if (outcome) assert.equal(result.unitsConsumed, 123);
});

test('preparation failure cannot reach RPC', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({}, {status: 502}));
  await assert.rejects(simulateJupiterSwapTransaction(request));
  assert.equal(fetch.mock.callCount(), 1);
});
test('RPC timeout cannot return success', async t => {
  const responses=responsesFor(null);
  t.mock.method(globalThis,'fetch',async ()=>{
    if (responses.length===1) throw Error('timeout');
    return Response.json(responses.shift());
  });
  await assert.rejects(simulateJupiterSwapTransaction(request), /Simulation RPC unavailable/);
});

test('unsigned payload is bound to payer and rejects unexpected signatures',()=>{
  assert.throws(()=>inspectUnsigned(prepared.swapTransaction,outputMint),/mismatch/);
  const tx=VersionedTransaction.deserialize(Buffer.from(prepared.swapTransaction,'base64'));
  tx.signatures[0][0]=1;
  assert.throws(()=>inspectUnsigned(Buffer.from(tx.serialize()).toString('base64'),userPublicKey),/mismatch/);
  assert.throws(()=>inspectUnsigned('invalid',userPublicKey),/mismatch/);
});
test('prepare checks fee and simulates identical unsigned message without sending',async t=>{
  const old={enableMainnetTx:env.enableMainnetTx,solanaNetwork:env.solanaNetwork};
  t.after(()=>Object.assign(env,old));
  const responses=responsesFor({err:null,unitsConsumed:123});
  const methods=[];
  t.mock.method(globalThis,'fetch',async (_,opts)=>{
    const {method,params}=JSON.parse(opts.body);
    methods.push(method??'build');
    if (method==='getFeeForMessage') assert.equal(params[0],Buffer.from(msg.serialize()).toString('base64'));
    if (method==='simulateTransaction') {
      assert.equal(params[0],prepared.swapTransaction);
      assert.equal(params[1].replaceRecentBlockhash,false);
      assert.equal(params[1].sigVerify,false);
    }
    return Response.json(responses.shift());
  });
  Object.assign(env,{solanaNetwork:'mainnet-beta',enableMainnetTx:false});
  await assert.rejects(prepareJupiterSwapTransaction(request),/disabled/);
  env.enableMainnetTx=true;
  const result=await prepareJupiterSwapTransaction(request);
  assert.equal(result.networkFeeLamports,5100);
  assert.equal(result.simulationSlot,1);
  assert.deepEqual(methods,['build','getGenesisHash','getFeeForMessage','getMultipleAccounts','simulateTransaction']);
  responses.push(...responsesFor({err:'InsufficientFundsForFee'}));
  await assert.rejects(prepareJupiterSwapTransaction(request),/verification failed/);
});
test('wrong RPC network blocks transaction evaluation',async t=>{
  const responses=[prepared,{result:'devnet'}];
  t.mock.method(globalThis,'fetch',async()=>Response.json(responses.shift()));
  await assert.rejects(simulateJupiterSwapTransaction(request),/network mismatch/);
});

test('client distinguishes a stale API contract, missing evidence and a rejected route',()=>{
  const result={ok:true,network:'mainnet-beta',simulated:true,slot:42,err:null,routeVerified:true,networkFeeLamports:5000};
  assert.equal(simulationProblem(result),null);
  assert.equal(simulationProblem({...result,err:'InvalidAccountForFee',routeVerified:false}),null);
  for (const [patch,reason] of [
    [{network:undefined},/Restart/],[{network:'devnet'},/mismatch/],[{simulated:false},/confirmed/],
    [{slot:undefined},/slot/],[{err:undefined},/missing/],[{routeVerified:false},/conflicts/],
    [{networkFeeLamports:-1},/invalid/]
  ]) assert.match(simulationProblem({...result,...patch}),reason);
});

test('missing, unsupported and underfunded fee payers stop before simulation',async t=>{
  const queue=[];
  t.mock.method(globalThis,'fetch',async (_,opts)=>{
    assert.notEqual(JSON.parse(opts.body).method,'simulateTransaction');
    return Response.json(queue.shift());
  });
  for(const [account,code] of [[null,'PAYER_MISSING'],[{...funded.result.value[0],owner:inputMint},'PAYER_UNSUPPORTED'],
    [{...funded.result.value[0],lamports:5100},'INSUFFICIENT_SOL']]){
    queue.push(prepared,genesis,fee,{result:{value:[account]}});
    await assert.rejects(simulateJupiterSwapTransaction(request),{errorCode:code});
  }
});
