// Run locally with an optional public address. No signing, balances changed or broadcast.
import {Keypair} from '@solana/web3.js';
import {env} from '../server/src/config/env.mjs';
import {getWalletBalances,isValidSolanaAddress} from '../server/src/services/solanaRpc.mjs';
import {sells,ranking,quoteFor,reviewedPair} from '../server/src/services/swapAssetDiscovery.mjs';
import {simulateJupiterSwapTransaction} from '../server/src/services/jupiterService.mjs';

const address=process.argv[2] ?? (await Keypair.generate()).publicKey.toBase58();
if (!isValidSolanaAddress(address)) throw Error('Expected a public Solana address');
Object.assign(env,{solanaNetwork:'mainnet-beta',solanaRpcUrl:env.solanaMainnetRpcUrl,enableMainnetTx:false});
const readMethods=new Set(['getGenesisHash','getBalance','getTokenAccountsByOwner','getMultipleAccounts',
  'getFeeForMessage','simulateTransaction']);
const request=globalThis.fetch;
globalThis.fetch=(url,options={})=>{
  const method=options.method??'GET';
  if (method!=='GET') {
    const allowed=method==='POST' && (String(url)===env.jupiterBaseUrl+'/swap' ||
      (String(url)===env.solanaMainnetRpcUrl && readMethods.has(JSON.parse(options.body).method)));
    if (!allowed) throw Error('Request outside dry-run scope');
  }
  return request(url,{...options,redirect:'error'});
};

const wallet=await getWalletBalances(address);
console.log('Wallet network',wallet.network,'Sources',Object.values(wallet.sources).map(s=>s.status));
if (!Object.values(wallet.sources).every(s=>s.status==='Live')) throw Error('Incomplete wallet observations');
const {solanaMint:inputMint}=sells.find(t=>t.symbol==='SOL');
const list=await ranking(inputMint);
const asset=list.assets[0];
if (!asset) throw Error('No eligible product. Ranking '+list.status);
const quote=await quoteFor({inputMint,key:asset.key,amount:'0.01',slippageBps:50});
const quoteResponse=quote.rawQuoteResponse;
const result=await simulateJupiterSwapTransaction({quoteResponse,userPublicKey:address,
  pair:await reviewedPair(quoteResponse)});
console.log({asset:asset.key,network:result.network,preparedAt:result.preparedAt,
  networkFeeLamports:result.networkFeeLamports,priorityIncludedLamports:result.prioritizationFeeLamports,
  simulationSlot:result.slot,err:result.err,routeVerified:result.routeVerified});
if (!result.routeVerified || result.networkFeeLamports===null) process.exitCode=1;
