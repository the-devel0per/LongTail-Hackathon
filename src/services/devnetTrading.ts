import { PublicKey, SystemProgram, TransactionMessage, VersionedTransaction, TransactionInstruction } from '@solana/web3.js';

export const demos = ['DEMO-NVDAx','DEMO-ORCLx'] as const;
export type Demo = typeof demos[number];
const program = new PublicKey('DRaycpLY18LhpbydsBWbVJtxpNv9oXPgjRSfpF2bWpYb');
const feeAccount = new PublicKey('3oE58BKVt8KuYkGxx8zBojugnymWmBiyafWgMrnb6eYy');
const token = new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA');
const associated = new PublicKey('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL');
const native = new PublicKey('So11111111111111111111111111111111111111112');
const rent = new PublicKey('SysvarRent111111111111111111111111111111111');
const liquidity = 50_000_000n;
const supply = 100_000_000n; // 100 test tokens, 6 decimals
const bytes = (s:string)=>new TextEncoder().encode(s);
const b64 = (a:Uint8Array)=>btoa(String.fromCharCode(...a));
const decode = (s:string)=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
const u64 = (n:bigint)=>{
  const a=new Uint8Array(8);
  new DataView(a.buffer).setBigUint64(0,n,true);
  return [...a];
};
const read64=(a:Uint8Array,i:number)=>new DataView(a.buffer,a.byteOffset,a.length).getBigUint64(i,true);
const key=(pubkey:PublicKey,isWritable=false,isSigner=false)=>({pubkey,isWritable,isSigner});
const ix=(programId:PublicKey,keys:ReturnType<typeof key>[],data:number[])=>
  new TransactionInstruction({programId,keys,data:Uint8Array.from(data)});
const pda=async(seed:string,...keys:PublicKey[])=>
  (await PublicKey.findProgramAddress([bytes(seed),...keys.map(k=>k.toBytes())],program))[0];
const ata=async(owner:PublicKey,mint:PublicKey)=>
  (await PublicKey.findProgramAddress([owner.toBytes(),token.toBytes(),mint.toBytes()],associated))[0];

async function rpc(method:string,params:unknown[]=[]){
  const r=await fetch('https://api.devnet.solana.com',{method:'POST',redirect:'error',
    headers:{'Content-Type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method,params}),
    signal:AbortSignal.timeout(18000)});
  if(!r.ok) throw Error('Devnet RPC unavailable ('+r.status+').');
  const data=await r.json();
  if(data.error || data.result==null) throw Error(data.error?.message || 'Incomplete Devnet response.');
  return data.result;
}
async function guard(){
  if(await rpc('getGenesisHash')!=='EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG')
    throw Error('Devnet network mismatch.');
}
export function units(text:string,decimals:number){
  const [whole,part='']=text.split('.');
  if(!/^\d{1,10}(\.\d+)?$/.test(text)||part.length>decimals) throw Error('Invalid amount or precision.');
  const n=BigInt(whole!+part.padEnd(decimals,'0'));
  if(n<=0n||n>BigInt(Number.MAX_SAFE_INTEGER)) throw Error('Amount out of range.');
  return n;
}
export async function identity(address:string,demo:Demo){
  if(!demos.includes(demo)) throw Error('Unsupported demo.');
  const owner=new PublicKey(address);
  const seed='afterhours-v1-'+demo;
  const mint=await PublicKey.createWithSeed(owner,seed,token);
  const config=(await PublicKey.findProgramAddress([bytes('amm_config'),new Uint8Array(2)],program))[0];
  const [a,b]=[mint,native].sort((x,y)=>{
    const right=y.toBytes();
    for(const [i,n] of x.toBytes().entries()) if(n!==right[i]) return n-right[i]!;
    return 0;
  }) as [PublicKey,PublicKey];
  const pool=await pda('pool',config,a,b);
  const lp=await pda('pool_lp_mint',pool);
  return {owner,seed,mint,config,pool,a,b,lp,lpAccount:await ata(owner,lp),
    account:await ata(owner,mint),wrapped:await ata(owner,native),
    authority:await pda('vault_and_lp_mint_auth_seed'),observation:await pda('observation',pool),
    solVault:await pda('pool_vault',pool,native),demoVault:await pda('pool_vault',pool,mint)};
}
type Keys=Awaited<ReturnType<typeof identity>>;
const opts={commitment:'confirmed',encoding:'base64'};
export async function inspect(address:string,demo:Demo){
  await guard();
  const k=await identity(address,demo);
  const {value}=await rpc('getMultipleAccounts',[[k.owner,k.mint,k.pool,k.config,k.account].map(String),opts]);
  if(!Array.isArray(value)||value.length!==5) throw Error('Incomplete Devnet state.');
  const [wallet,mint,pool,config,account]=value;
  if(!wallet||wallet.owner!==String(SystemProgram.programId)||!Number.isSafeInteger(wallet.lamports))
    throw Error('Fund this address on Devnet first.');
  if(config?.owner!==String(program)) throw Error('Raydium Devnet config unavailable.');
  const settings=decode(config.data[0]);
  const creationFee=read64(settings,36);
  if(!pool && (settings[9]!==0||creationFee>200_000_000n)) throw Error('Pool creation unavailable or fee above 0.2 SOL.');
  if((pool===null)!==(mint===null)) throw Error('Incomplete demo pool. Trading disabled.');
  let balance=0n;
  if(pool){
    const m=decode(mint.data[0]),p=decode(pool.data[0]);
    if(pool.owner!==String(program)||mint.owner!==String(token)||m.length!==82||m[44]!==6||m[45]!==1||
      m[0]!==0||m[46]!==0||![k.config,k.owner,...(k.a.equals(native)?[k.solVault,k.demoVault]:[k.demoVault,k.solVault]),
        k.lp,k.a,k.b,token,token,k.observation].every((v,i)=>v.equals(new PublicKey(p.slice(8+i*32,40+i*32)))))
      throw Error('Demo mint or pool identity conflict.');
    if(account){
      const data=decode(account.data[0]);
      if(account.owner!==String(token)||!new PublicKey(data.slice(0,32)).equals(k.mint)||
         !new PublicKey(data.slice(32,64)).equals(k.owner)||data[108]!==1) throw Error('Demo token account conflict.');
      balance=read64(data,64);
    }
  }
  return {k,ready:!!pool,creationFee,balance,sol:BigInt(wallet.lamports)};
}
type State=Awaited<ReturnType<typeof inspect>>;

// Raydium CP-Swap initialize and swap_base_input, Devnet config index 0.
function createAta(k:Keys,mint:PublicKey,address:PublicKey){
  return ix(associated,[key(k.owner,true,true),key(address,true),key(k.owner),key(mint),key(SystemProgram.programId),key(token)],[1]);
}
function setup(k:Keys,lamports:number){
  const {owner,seed,mint,account,wrapped}=k;
  const payer=key(owner,true,true);
  const first=k.a.equals(native);
  return [
    SystemProgram.createAccountWithSeed({fromPubkey:owner,basePubkey:owner,newAccountPubkey:mint,
      seed,space:82,lamports,programId:token}),
    ix(token,[key(mint,true)],[20,6,...owner.toBytes(),0]),
    createAta(k,mint,account),
    ix(token,[key(mint,true),key(account,true),payer],[7,...u64(supply)]),
    ix(token,[key(mint,true),payer],[6,0,0]),
    createAta(k,native,wrapped),
    SystemProgram.transfer({fromPubkey:owner,toPubkey:wrapped,lamports:Number(liquidity)}),
    ix(token,[key(wrapped,true)],[17]),
    ix(program,[payer,key(k.config),key(k.authority),key(k.pool,true),key(k.a),key(k.b),key(k.lp,true),
      key(first?wrapped:account,true),key(first?account:wrapped,true),key(k.lpAccount,true),
      key(first?k.solVault:k.demoVault,true),key(first?k.demoVault:k.solVault,true),key(feeAccount,true),
      key(k.observation,true),key(token),key(token),key(token),key(associated),key(SystemProgram.programId),key(rent)],
      [175,175,109,31,13,152,155,237,...u64(first?liquidity:supply),...u64(first?supply:liquidity),...u64(0n)])
  ];
}
async function swap(k:Keys,buy:boolean,amount:bigint,min:bigint,lamports:number){
  const {owner,account,mint,solVault,demoVault}=k;
  const payer=key(owner,true,true);
  const seed='ah-wrap-v1';
  const temp=await PublicKey.createWithSeed(owner,seed,token);
  return [
    createAta(k,mint,account),
    SystemProgram.createAccountWithSeed({fromPubkey:owner,basePubkey:owner,newAccountPubkey:temp,
      seed,space:165,lamports:BigInt(lamports)+(buy?amount:0n),programId:token}),
    ix(token,[key(temp,true),key(native)],[18,...owner.toBytes()]),
    ix(program,[payer,key(k.authority),key(k.config),key(k.pool,true),
      key(buy?temp:account,true),key(buy?account:temp,true),key(buy?solVault:demoVault,true),
      key(buy?demoVault:solVault,true),key(token),key(token),key(buy?native:mint),key(buy?mint:native),key(k.observation,true)],
      [143,190,90,218,196,30,51,222,...u64(amount),...u64(min)]),
    ix(token,[key(temp,true),payer,payer],[9])
  ];
}

async function build(state:State,buy=true,amount=0n,min=1n){
  const {ready,k}=state;
  const rentCost=await rpc('getMinimumBalanceForRentExemption',[ready?165:82]);
  if(!Number.isSafeInteger(rentCost)||rentCost<=0) throw Error('Account rent unavailable.');
  const instructions=ready?await swap(k,buy,amount,min,rentCost):setup(k,rentCost);
  const {value:{blockhash,lastValidBlockHeight}}=await rpc('getLatestBlockhash',[{commitment:'confirmed'}]);
  const message=new TransactionMessage({payerKey:k.owner,recentBlockhash:blockhash,instructions}).compileToV0Message();
  const tx=new VersionedTransaction(message);
  const encoded=b64(tx.serialize());
  if(tx.serialize().length>1232) throw Error('Transaction too large: '+tx.serialize().length);
  const {value}=await rpc('simulateTransaction',[encoded,{...opts,sigVerify:false,
    accounts:{encoding:'base64',addresses:[String(k.owner),String(k.account)]}}]);
  if(value?.err!==null) throw Error('Devnet simulation failed. Check SOL for rent and fees, pool opening time and liquidity. '+JSON.stringify(value?.err));
  const before=value.preBalances?.[0], after=value.postBalances?.[0], fee=value.fee;
  if(![before,after,fee].every(Number.isSafeInteger)||fee<=0||fee>100000)
    throw Error('Unverified fee or balance changes.');
  const cost=BigInt(before)-BigInt(after);
  const index=message.staticAccountKeys.findIndex(key=>key.equals(k.account));
  const tokens=(rows:{accountIndex:number;mint:string;owner:string;uiTokenAmount:{amount:string}}[])=>{
    const entry=rows?.find(row=>row.accountIndex===index);
    if(!entry||entry.mint!==String(k.mint)||entry.owner!==String(k.owner)) throw Error('Unverified token changes.');
    return BigInt(entry.uiTokenAmount.amount);
  };
  let output=0n;
  if(ready){
    const change=tokens(value.postTokenBalances)-tokens(value.preTokenBalances);
    output=buy?change:BigInt(fee)-cost;
    if(output<min||(buy?cost!==amount+BigInt(fee):change!==-amount)) throw Error('Unexpected swap balance changes.');
  }else if(cost<state.creationFee+liquidity||cost>state.creationFee+liquidity+50_000_000n||
      tokens(value.postTokenBalances)!==0n) throw Error('Unexpected setup cost or token changes.');
  return {encoded,lastValidBlockHeight,cost,fee:BigInt(fee),output,min,expires:Date.now()+40000};
}
export async function review(state:State,buy:boolean,text:string){
  if(!state.ready) return build(state);
  const amount=units(text,buy?9:6);
  if(buy?amount>=state.sol:amount>state.balance) throw Error('Insufficient Devnet balance.');
  // Only the second message with an enforced minimum can be signed.
  const preview=await build(state,buy,amount);
  const min=(preview.output*995n+999n)/1000n;
  return build(state,buy,amount,min);
}
type Review=Awaited<ReturnType<typeof review>>;
type Provider={publicKey?:{toString():string}|null;signTransaction(tx:VersionedTransaction):Promise<VersionedTransaction>};
function signatureText(bytes:Uint8Array){
  let n=0n, result='';
  for(const byte of bytes) n=n*256n+BigInt(byte);
  while(n){result='123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'[Number(n%58n)]+result;n/=58n;}
  for(const byte of bytes){if(byte) break;result='1'+result;}
  return result;
}
export async function submit(plan:Review,provider:Provider,address:string,current:()=>boolean,track:(sig:string)=>void){
  const check=()=>{
    if(!current()||provider.publicKey?.toString()!==address||Date.now()>=plan.expires)
      throw Error('Wallet changed or review expired. Review again.');
  };
  await guard();
  check();
  const tx=VersionedTransaction.deserialize(decode(plan.encoded));
  const original=b64(tx.message.serialize());
  if(tx.signatures.length!==1||tx.signatures[0]?.some(Boolean)||String(tx.message.staticAccountKeys[0])!==address||
    !tx.message.staticAccountKeys.some(k=>k.equals(program))) throw Error('Unexpected Devnet transaction.');
  const signed=await provider.signTransaction(tx);
  const sig=signed.signatures[0];
  if(b64(signed.message.serialize())!==original||!sig?.some(Boolean)||signed.signatures.length!==1)
    throw Error('Phantom returned a changed or unsigned transaction.');
  await guard();
  check();
  const expected=signatureText(sig);
  track(expected);
  const sent=await rpc('sendTransaction',[b64(signed.serialize()),{encoding:'base64',skipPreflight:false,preflightCommitment:'confirmed',maxRetries:2}]);
  if(sent!==expected) throw Error('Unverified signature.');
}
export async function status(signature:string,lastHeight:number){
  await guard();
  const result=await rpc('getSignatureStatuses',[[signature],{searchTransactionHistory:true}]);
  const row=result.value?.[0];
  if(row?.err) return 'Failed';
  if(row?.err===null&&['confirmed','finalized'].includes(row.confirmationStatus)) return 'Confirmed';
  if(row===null&&await rpc('getBlockHeight',[{commitment:'finalized'}])>lastHeight) return 'Expired or unverified';
  return 'Pending';
}

