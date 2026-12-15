import test from 'node:test';
import assert from 'node:assert/strict';
import {VersionedTransaction} from '@solana/web3.js';
import {identity,inspect,review,submit,status,units} from '../../../src/services/devnetTrading.ts';
import {getWalletBalances} from '../services/solanaRpc.mjs';
import {env} from '../config/env.mjs';

const address='11111111111111111111111111111111';
const genesis='EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG';
const k=await identity(address,'DEMO-NVDAx');
const state={k,balance:2000000n,sol:1000000000n,ready:true};
function mockRpc(t,run){
  t.mock.method(globalThis,'fetch',async(_,opts)=>{
    const {method,params}=JSON.parse(opts.body);
    return Response.json({result:run(method,params)});
  });
}
test('exact units reject subunits, signed amounts and exponents',()=>{
  assert.equal(units('0.000000001',9),1n);
  for(const x of ['0','0.0000001','1e3','-2','2.1.1']) assert.throws(()=>units(x,6));
});
test('mint and pool depend on wallet and product',async()=>{
  for(const other of [await identity(address,'DEMO-ORCLx'),await identity(String(k.mint),'DEMO-NVDAx')]){
    assert.ok(!k.mint.equals(other.mint)&&!k.pool.equals(other.pool));
  }
  await assert.rejects(identity(address,'NVDAx'));
});
test('reject mainnet before inspecting or signing',async t=>{
  mockRpc(t,()=> '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d');
  await assert.rejects(inspect(address,'DEMO-NVDAx'),/network mismatch/);
  await assert.rejects(submit({},null,address,()=>true),/network mismatch/);
});
for(const buy of [true,false]) test('exact '+(buy?'buy':'sell')+' simulation enforces minimum output',async t=>{
  const minimums=[];
  mockRpc(t,(method,params)=>{
    if(method==='getMinimumBalanceForRentExemption') return 2039280;
    if(method==='getLatestBlockhash') return {value:{blockhash:address,lastValidBlockHeight:100}};
    if(method==='getGenesisHash') return genesis;
    assert.equal(method,'simulateTransaction');
    const {message}=VersionedTransaction.deserialize(Buffer.from(params[0],'base64'));
    const swap=message.compiledInstructions[3];
    minimums.push(Buffer.from(swap.data).readBigUInt64LE(16));
    const accountIndex=message.staticAccountKeys.findIndex(x=>x.equals(k.account));
    const token=amount=>[{accountIndex,mint:String(k.mint),owner:address,uiTokenAmount:{amount}}];
    return {value:{err:null,fee:5000,preBalances:[1000000000],postBalances:[buy?998995000:1000995000],
      preTokenBalances:token('2000000'),postTokenBalances:token(buy?'3000000':'1000000')}};
  });
  const plan=await review(state,buy,buy?'0.001':'1');
  assert.deepEqual(minimums,[1n,995000n]);
  assert.equal(plan.output,1000000n);
  const wallet={publicKey:address,signTransaction:async()=>{throw Error('cancelled')}};
  await assert.rejects(submit(plan,wallet,address,()=>false),/Wallet changed/);
  await assert.rejects(submit(plan,wallet,address,()=>true),/cancelled/);
  await assert.rejects(submit(plan,{...wallet,signTransaction:async tx=>tx},address,()=>true),/unsigned/);
});
test('portfolio identifies exact demo mint without mainnet valuation',async t=>{
  const old=env.solanaNetwork;
  env.solanaNetwork='devnet';
  t.after(()=>{env.solanaNetwork=old});
  const program='TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
  mockRpc(t,(method,params)=>{
    if(method==='getGenesisHash') return genesis;
    if(method==='getBalance') return {value:100000};
    return {value:params[1].programId===program?[{pubkey:String(k.account),account:{owner:program,
      data:{parsed:{info:{owner:address,mint:String(k.mint),state:'initialized',tokenAmount:{amount:'1234000',decimals:6}}}}}}]:[]};
  });
  const wallet=await getWalletBalances(address);
  const holding=wallet.holdings.find(h=>h.mint===String(k.mint));
  assert.equal(holding.balance,1.234);
  assert.equal(holding.name,'DEMO-NVDAx · Devnet');
  assert.equal(holding.verified,false);
  assert.equal(wallet.balances.NVDAx,null);
});
test('only successful confirmations count',async t=>{
  const rows=[null,{confirmationStatus:'confirmed',err:'failed'},{confirmationStatus:'confirmed',err:null}];
  mockRpc(t,m=>m==='getGenesisHash'?genesis:m==='getBlockHeight'?99:{value:[rows.shift()]});
  for(const expected of ['Pending','Failed','Confirmed']) assert.equal(await status('test',100),expected);
});

