import test from 'node:test';
import assert from 'node:assert/strict';
import { env } from '../config/env.mjs';
import { USDT, getWalletBalances, getTransactionStatus } from '../services/solanaRpc.mjs';
import { findTargetBySymbol } from '../services/assetDiscovery.mjs';

const address = '11111111111111111111111111111111';
import {PublicKey} from '@solana/web3.js';
let accountIndex=0;
function row(symbol, amount) {
  const { solanaMint: mint, decimals } = symbol==='USDT'?USDT:findTargetBySymbol(symbol);
  return {pubkey:new PublicKey(Buffer.alloc(32,++accountIndex)).toBase58(),account: {owner:symbol==='NVDAx'?'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb':'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',data: {parsed: {info: {mint, state:"initialized", owner: address, tokenAmount: {amount, decimals}}}}}};
}
function run(t, results) {
  const old = env.solanaNetwork;
  env.solanaNetwork = 'mainnet-beta';
  t.after(() => { env.solanaNetwork = old; });
  t.mock.method(globalThis, 'fetch', async (_,opts) => {
    if(JSON.parse(opts.body).method==='getGenesisHash') return Response.json({result:'5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d'});
    const value = results.shift();
    if (value === 'offline') throw new Error('offline');
    return Response.json({result: {value}});
  });
  return getWalletBalances(address);
}
test('genuine zeros', async t => {
  const r = await run(t, [0, [], []]);
  assert.deepEqual(Object.values(r.balances), [0,0,0,0,0,0]);
});
test('missing SOL, valid tokens', async t => {
  const r = await run(t, [undefined, [], [row('NVDAx', '1')]]);
  assert.equal(r.balances.SOL, null);
  assert.equal(r.balances.NVDAx, 1e-8);
  assert.equal(r.sources.native.status, 'Unverified');
});
test('Token-2022 outage preserves SOL and aggregated USDC', async t => {
  const r = await run(t, [1, [row('USDC','1000000'),row('USDC','2000000')], 'offline']);
  assert.equal(r.balances.SOL, 1e-9);
  assert.equal(r.balances.USDC, 3);
  assert.equal(r.balances.NVDAx, null);
  assert.equal(r.balances.TSLAx, null);
  assert.equal(r.sources['token-2022'].observedAt, null);
});
test('SPL outage preserves Token-2022', async t => {
  const r = await run(t, [0, 'offline', []]);
  assert.equal(r.balances.USDC, null);
  assert.equal(r.balances.TSLAx, 0);
});
test('malformed account prevents false zero', async t => {
  const r = await run(t, [0, [{}], []]);
  assert.equal(r.balances.USDC, null);
  assert.equal(r.sources['spl-token'].status, 'Unverified');
});
test('complete outage has no successful timestamp', async t => {
  const r = await run(t, Array(3).fill('offline'));
  assert.equal(r.fetchedAt, null);
  assert.ok(Object.values(r.balances).every(v => v === null));
});
test('missing execution result is not success', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({result: {value: [{confirmationStatus: 'confirmed'}]}}));
  await assert.rejects(getTransactionStatus('1'.repeat(88)), /Invalid/);
});

test('USDT aggregates exact SPL accounts independently of USDC',async t=>{
  const r=await run(t,[0,[row('USDT','250000'),row('USDT','500000')],[]]);
  assert.equal(r.balances.USDT,0.75);
  assert.equal(r.balances.USDC,0);
});
test('wrong program cannot credit USDT',async t=>{
  const r=await run(t,[0,[],[row('USDT','250000')]]);
  assert.equal(r.sources['token-2022'].status,'Unverified');
  assert.equal(r.balances.USDT,0);
});
test('duplicate SPL account invalidates source instead of double counting',async t=>{
  const a=row('USDC','111');
  const r=await run(t,[0,[a,a],[]]);
  assert.equal(r.balances.USDC,null);
  assert.equal(r.sources['spl-token'].status,'Unverified');
});
test('frozen USDC is visible in holdings and excluded from available balance',async t=>{
  const a=row('USDC','100000');
  a.account.data.parsed.info.state='frozen';
  const r=await run(t,[0,[a,row('USDC','200000')],[]]);
  assert.equal(r.balances.USDC,0.2);
  assert.equal(r.holdings.find(h=>h.symbol==='USDC').balance,0.3);
});

test('swap funding reads the mainnet address independently of devnet wallet settings',async t=>{
  const original=env.solanaNetwork;
  t.after(()=>{env.solanaNetwork=original});
  env.solanaNetwork='devnet';
  let account=null;
  t.mock.method(globalThis,'fetch',async(url,opts)=>{
    assert.equal(url,env.solanaMainnetRpcUrl);
    const {method}=JSON.parse(opts.body);
    if(method==='getGenesisHash') return Response.json({result:'5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d'});
    return Response.json({result:{value:method==='getMultipleAccounts'?[account]:[]}});
  });
  const missing=await getWalletBalances(address,{swap:true});
  assert.equal(missing.payerStatus,'missing');
  account={owner:address,lamports:1000000000,data:['','base64'],executable:false};
  const result=await getWalletBalances(address,{swap:true});
  assert.equal(result.network,'mainnet-beta');
  assert.equal(result.payerStatus,'ready');
  assert.equal(result.balances.SOL,1);
  assert.equal(env.solanaNetwork,'devnet');
});
import {simulateDevnetSpend} from '../services/solanaRpc.mjs';
import {VersionedTransaction} from '@solana/web3.js';

test('Devnet SOL and USDC checks use unsigned self-transfers only',async t=>{
  const network=env.solanaNetwork;
  t.after(()=>{env.solanaNetwork=network});
  env.solanaNetwork='devnet';
  const userPublicKey=new PublicKey(Buffer.alloc(32,8)).toBase58();
  const tokenAccount=new PublicKey(Buffer.alloc(32,9)).toBase58();
  const rpcCalls=[];
  const params={userPublicKey,token:'SOL',atomicAmount:'1000000'};
  let genesis='EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG';
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    assert.equal(url,env.solanaRpcUrl);
    const body=JSON.parse(options.body);
    rpcCalls.push(body.method);
    const reply=value=>Response.json({result:{value,context:{slot:100}}});
    switch(body.method){
      case 'getGenesisHash': return Response.json({result:genesis});
      case 'getLatestBlockhash':return reply({blockhash:address});
      case 'getBalance':return reply(1005000);
      case 'getFeeForMessage':return reply(5000);
      case 'getTokenAccountsByOwner':return reply([{pubkey:tokenAccount,account:{
        owner:'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',data:{parsed:{info:{
          state:'initialized',mint:'4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU',owner:userPublicKey,
          tokenAmount:{amount:'1000000',decimals:6}}}}}}]);
      case 'simulateTransaction':{
        const tx=VersionedTransaction.deserialize(Buffer.from(body.params[0],'base64'));
        assert.equal(tx.signatures[0].some(Boolean),false);
        assert.equal(tx.message.staticAccountKeys[0].toBase58(),userPublicKey);
        const [ix]=tx.message.compiledInstructions;
        assert.equal(ix.accountKeyIndexes[0],ix.accountKeyIndexes[params.token==='SOL'?1:2]);
        assert.equal(body.params[1].sigVerify,false);
        return reply({err:null,unitsConsumed:150});
      }
      default: throw Error('Unexpected RPC method');
    }
  });
  for(const token of ['SOL','USDC']){
    params.token=token;
    const result=await simulateDevnetSpend(params);
    assert.equal(result.network,'devnet');
    assert.equal(result.routeVerified,false);
    assert.equal(result.networkFeeLamports,5000);
    assert.equal(result.kind,'self-transfer');
    assert.equal(result.err,null);
  }
  await assert.rejects(simulateDevnetSpend({...params,token:'SOL',atomicAmount:'1005000'}),/fee/);
  await assert.rejects(simulateDevnetSpend({...params,token:'USDT'}),/Invalid/);
  genesis='other';
  await assert.rejects(simulateDevnetSpend(params),/network mismatch/);
  env.solanaNetwork='mainnet-beta';
  await assert.rejects(simulateDevnetSpend(params),/disabled/);
  assert.equal(rpcCalls.filter(x=>x==='simulateTransaction').length,2);
  assert.ok(!rpcCalls.includes('sendTransaction'));
});
