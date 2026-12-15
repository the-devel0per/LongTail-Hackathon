import { env } from '../config/env.mjs';
import { TARGET_ASSETS } from './assetDiscovery.mjs';

import { PublicKey, SystemProgram, TransactionMessage, VersionedTransaction } from '@solana/web3.js';
const TOKEN_PROGRAM_ID = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const TOKEN_2022_PROGRAM_ID = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
const DEVNET_USDC_MINT = '4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU';

export const USDT = {symbol:'USDT', name:'Tether USD', decimals:6, jupiterSwappable:true,
  solanaMint:'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB'};
function getVerifiedMintsForNetwork(network) {
  if (network === 'devnet') {
    return new Map([
      [
        DEVNET_USDC_MINT,
        {
          symbol: 'USDC',
          name: 'USD Coin (Devnet)',
          decimals: 6,
          verified: true,
          isTestnetToken: true,
        },
      ],
    ]);
  }

  const map = new Map();
  for (const a of [...TARGET_ASSETS, USDT]) {
    if (a.symbol === 'SOL') continue;
    map.set(a.walletRepresentation?.mint ?? a.solanaMint, {
      symbol: a.symbol,
      name: a.walletRepresentation?.name ?? a.name,
      decimals: a.decimals,
      verified: !a.walletRepresentation,
      isTestnetToken: false,
    });
  }
  return map;
}

export function isValidSolanaAddress(address) {
  if (typeof address !== 'string' || address.length < 32 || address.length > 44) return false;
  try {
    return new PublicKey(address).toBase58() === address;
  } catch {
    return false;
  }
}

export async function rpcCall(method, params, url = env.solanaRpcUrl) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`Solana RPC HTTP ${res.status}`);
    }
    const json = await res.json();
    if (json.error) {
      throw new Error('Solana RPC rejected the request.');
    }
    return json.result;
  } catch (err) {
    if (err instanceof Error && /^Solana RPC (HTTP \d{3}|rejected the request\.)$/.test(err.message)) throw err;
    throw new Error('Solana RPC unavailable.');
  } finally {
    clearTimeout(timeout);
  }
}

// Only ordinary system wallets are supported by this swap flow.
export async function readMainnetPayer(address) {
  const response=await rpcCall('getMultipleAccounts',[[address],{encoding:'base64',commitment:'confirmed'}],
    env.solanaMainnetRpcUrl);
  if (!Array.isArray(response?.value) || response.value.length!==1) throw Error('Fee payer check unavailable');
  const account=response.value[0];
  const observedAt=new Date().toISOString();
  if (account===null) return {status:'missing',value:0,observedAt};
  if (!Number.isSafeInteger(account?.lamports) || account.lamports<0) throw Error('Invalid mainnet balance');
  const supported=account.owner==='11111111111111111111111111111111' && account.executable===false &&
    Array.isArray(account.data) && account.data[0]==='' && account.data[1]==='base64';
  return {status:supported?'ready':'unsupported',value:account.lamports,observedAt};
}

export async function getWalletBalances(address, {swap=false}={}) {
  const network=swap?'mainnet-beta':env.solanaNetwork;
  const url=swap?env.solanaMainnetRpcUrl:env.solanaRpcUrl;
  if (!isValidSolanaAddress(address)) {
    throw new Error('Invalid Solana wallet public key');
  }

  const genesis = await rpcCall('getGenesisHash',[],url);
  const expected = network==='devnet' ? 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG' :
    '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d';
  if (genesis!==expected) throw Error('Wallet network mismatch');
  const read = async (method, params) => {
    const result = await rpcCall(method, params,url);
    return { value: result?.value, observedAt: new Date().toISOString() };
  };
  const tokens = programId => read('getTokenAccountsByOwner', [
    address, { programId }, { encoding: 'jsonParsed', commitment: 'confirmed' },
  ]);
  const [native, spl, token2022] = await Promise.allSettled([
    swap ? readMainnetPayer(address) : read('getBalance', [address, { commitment: 'confirmed' }]),
    tokens(TOKEN_PROGRAM_ID),
    tokens(TOKEN_2022_PROGRAM_ID),
  ]);
  const sources = {};
  function record(source, result, valid) {
    const status = result.status === 'rejected' ? 'Unavailable' : valid ? 'Live' : 'Unverified';
    sources[source] = { status, observedAt: status === 'Live' ? result.value.observedAt : null };
    return status === 'Live';
  }

  const lamports = native.value?.value;
  const hasSol = record('native', native, Number.isSafeInteger(lamports) && lamports >= 0);
  const solBalance = hasSol ? lamports / 1e9 : null;
  const balances = { SOL: solBalance, PAXG: null, NVDAx: null, TSLAx: null, USDC: null, USDT: null };
  const verifiedMints = getVerifiedMintsForNetwork(network);
  const holdingsByMint = new Map();
  // A display name only. No mainnet ticker, valuation or swap permissions.
  const demos=new Map();
  if(network==='devnet'){
    for(const id of ['DEMO-NVDAx','DEMO-ORCLx']){
      const mint=await PublicKey.createWithSeed(new PublicKey(address),'afterhours-v1-'+id,new PublicKey(TOKEN_PROGRAM_ID));
      demos.set(String(mint),id+' · Devnet');
    }
  }

  if (hasSol) holdingsByMint.set('native', {
    mint: 'So11111111111111111111111111111111111111112',
    program: 'native',
    symbol: 'SOL',
    name: network === 'devnet' ? 'Solana (Devnet)' : 'Solana',
    decimals: 9,
    balance: solBalance,
    verified: true,
    isTestnetToken: network === 'devnet',
    network: network,
  });

  const allAccounts = [];
  const seenAccounts = new Set();
  for (const [program, result, symbols] of [
    ['spl-token', spl, ['USDC', 'USDT', 'PAXG']],
    ['token-2022', token2022, ['NVDAx', 'TSLAx']],
  ]) {
    const rows = result.value?.value;
    const parsed = Array.isArray(rows) ? rows.map(acc => acc?.account?.data?.parsed?.info) : null;
    const valid = parsed?.every((info,i) => {
      const key=rows[i]?.pubkey;
      if (!isValidSolanaAddress(key) || seenAccounts.has(key)) return false;
      seenAccounts.add(key);
      const ownerProgram = rows[i]?.account?.owner;
      if (ownerProgram !== (program==='spl-token'?TOKEN_PROGRAM_ID:TOKEN_2022_PROGRAM_ID)) return false;
      const amount = info?.tokenAmount;
      const meta = verifiedMints.get(info?.mint);
      return isValidSolanaAddress(info?.mint) && info.owner === address &&
        ['initialized','frozen'].includes(info.state) &&
        Number.isInteger(amount?.decimals) && amount.decimals >= 0 && amount.decimals <= 255 &&
        typeof amount.amount === 'string' && /^\d{1,20}$/.test(amount.amount) &&
        BigInt(amount.amount)<=18446744073709551615n &&
        (!meta || (symbols.includes(meta.symbol) && amount.decimals === meta.decimals));
    });
    if (!record(program, result, valid)) continue;
    for (const meta of verifiedMints.values()) {
      if (symbols.includes(meta.symbol)) balances[meta.symbol] = 0;
    }
    for (const info of parsed) allAccounts.push({ info, program });
  }

  // Sum raw units first. Frozen funds belong to holdings but cannot fund a swap.
  const totals=new Map(), liquid=new Map();
  for (const { info, program } of allAccounts) {
    const { mint, tokenAmount } = info;
    const { decimals } = tokenAmount;
    const units=BigInt(tokenAmount.amount);
    const total=(totals.get(mint)??0n)+units;
    totals.set(mint,total);
    const uiAmount = Number(total) / 10 ** decimals;
    const meta = verifiedMints.get(mint);
    if (meta && info.state==='initialized') {
      const available=(liquid.get(mint)??0n)+units;
      liquid.set(mint,available);
      balances[meta.symbol]=available<=BigInt(Number.MAX_SAFE_INTEGER)?Number(available)/10**decimals:null;
    }

    if (uiAmount > 0 || meta) {
      const existing = holdingsByMint.get(mint);
      if (existing) {
        existing.balance = uiAmount;
      } else {
        holdingsByMint.set(mint, {
          mint,
          program,
          symbol: meta?.symbol || null,
          name: meta?.name || (program==='spl-token' && decimals===6 && demos.get(mint)) || 'Unverified SPL Token',
          decimals,
          balance: uiAmount,
          verified: meta?.verified ?? false,
          isTestnetToken: meta ? meta.isTestnetToken : network === 'devnet',
          network: network,
        });
      }
    }
  }

  return {
    network,
    ...(swap ? {payerStatus:native.value?.status ?? 'unavailable'} : {}),
    enableMainnetTx: env.enableMainnetTx,
    address,
    balances,
    sources,
    holdings: [...holdingsByMint.values()],
    fetchedAt: Object.values(sources).map(s => s.observedAt).filter(Boolean).sort().at(-1) ?? null,
  };
}

export async function getLatestSolanaBlockhash() {
  const result = await rpcCall('getLatestBlockhash', [{ commitment: 'confirmed' }]);
  return {
    network: env.solanaNetwork,
    blockhash: result?.value?.blockhash || null,
    lastValidBlockHeight: result?.value?.lastValidBlockHeight || null,
    fetchedAt: new Date().toISOString(),
  };
}

export async function getTransactionStatus(signature) {
  if (typeof signature !== 'string' || signature.length < 32) {
    throw new Error('Invalid transaction signature');
  }
  const result = await rpcCall('getSignatureStatuses', [
    [signature],
    { searchTransactionHistory: true },
  ]);
  const status = result?.value?.[0];
  if (status === undefined || (status !== null && (typeof status !== 'object' || status.err === undefined))) {
    throw new Error('Invalid Solana transaction status response');
  }
  return {
    signature,
    found: Boolean(status),
    confirmationStatus: status?.confirmationStatus || null,
    err: status?.err,
    slot: status?.slot || null,
    checkedAt: new Date().toISOString(),
  };
}

export async function sendSignedTransaction(signedTransactionBase64) {
  if (env.solanaNetwork === 'mainnet-beta' && !env.enableMainnetTx) {
    throw new Error('Mainnet transactions are disabled. Set ENABLE_MAINNET_TX=true to enable.');
  }
  if (
    typeof signedTransactionBase64 !== 'string' ||
    signedTransactionBase64.length < 32 ||
    signedTransactionBase64.length > 16384 ||
    !/^[A-Za-z0-9+/=]+$/.test(signedTransactionBase64)
  ) {
    throw new Error('Invalid signed transaction payload');
  }

  const signature = await rpcCall('sendTransaction', [
    signedTransactionBase64,
    {
      encoding: 'base64',
      preflightCommitment: 'confirmed',
      maxRetries: 3,
    },
  ]);

  return {
    signature,
    submittedAt: new Date().toISOString(),
  };
}

export async function mainnetMints(mints) {
  const call = (method, params) => rpcCall(method, params, env.solanaMainnetRpcUrl);
  if (await call('getGenesisHash', []) !== '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d')
    throw Error('Network mismatch');
  const result = await call('getMultipleAccounts', [mints,{encoding:'jsonParsed',commitment:'confirmed'}]);
  if (result?.value?.length !== mints.length) throw Error('Mint check unavailable');
  const verified = new Map();
  result.value.forEach((account,i) => {
    const data = account?.data?.parsed;
    const program = account?.owner === TOKEN_PROGRAM_ID ? 'spl-token' :
      account?.owner === TOKEN_2022_PROGRAM_ID ? 'token-2022' : null;
    const decimals = data?.info?.decimals;
    if (program && data?.type === 'mint' && data.info?.isInitialized === true &&
        Number.isInteger(decimals) && decimals >= 0 && decimals <= 18)
      verified.set(mints[i],{program,decimals});
  });
  return verified;
}

// A devnet self-transfer checks real spendability without pretending an RWA route exists.
export async function simulateDevnetSpend({userPublicKey,token,atomicAmount}={}) {
  if (env.solanaNetwork!=='devnet') throw Error('Devnet testing is disabled on this network.');
  if (!isValidSolanaAddress(userPublicKey) || !['SOL','USDC'].includes(token) ||
      typeof atomicAmount!=='string' || !/^[1-9]\d{0,15}$/.test(atomicAmount) ||
      !Number.isSafeInteger(Number(atomicAmount))) throw Error('Invalid Devnet wallet, asset or amount.');
  const url=env.solanaRpcUrl;
  const read=(method,params)=>rpcCall(method,params,url);
  if (await read('getGenesisHash',[])!=='EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG')
    throw Error('Devnet network mismatch.');
  const payer=new PublicKey(userPublicKey);
  const amount=Number(atomicAmount);
  const opts={commitment:'confirmed'};
  const [block,balance]=await Promise.all([read('getLatestBlockhash',[opts]),read('getBalance',[userPublicKey,opts])]);
  if (!Number.isSafeInteger(balance?.value) || balance.value<0 || !isValidSolanaAddress(block?.value?.blockhash))
    throw Error('Devnet balance or blockhash unavailable.');
  let ix;
  if (token==='SOL') {
    ix=SystemProgram.transfer({fromPubkey:payer,toPubkey:payer,lamports:amount});
  } else {
    const rows=await read('getTokenAccountsByOwner',[userPublicKey,{mint:DEVNET_USDC_MINT},{...opts,encoding:'jsonParsed'}]);
    const source=rows?.value?.find(({account,pubkey})=>{
      const info=account?.data?.parsed?.info;
      return account?.owner===TOKEN_PROGRAM_ID && isValidSolanaAddress(pubkey) && info?.owner===userPublicKey &&
        info.mint===DEVNET_USDC_MINT && info.state==='initialized' && info.tokenAmount?.decimals===6 &&
        /^\d{1,20}$/.test(info.tokenAmount.amount) && BigInt(info.tokenAmount.amount)>=BigInt(amount);
    });
    if (!source) throw Error('No single Devnet USDC account covers this amount.');
    // SPL TransferChecked, with the same validated token account on both sides.
    const data=Buffer.alloc(10);
    data[0]=12;
    data.writeBigUInt64LE(BigInt(amount),1);
    data[9]=6;
    const account={pubkey:new PublicKey(source.pubkey),isSigner:false,isWritable:true};
    ix={programId:new PublicKey(TOKEN_PROGRAM_ID),data,keys:[account,
      {pubkey:new PublicKey(DEVNET_USDC_MINT),isSigner:false,isWritable:false},
      account,{pubkey:payer,isSigner:true,isWritable:false}]};
  }
  const message=new TransactionMessage({payerKey:payer,recentBlockhash:block.value.blockhash,
    instructions:[ix]}).compileToV0Message();
  const fee=(await read('getFeeForMessage',[Buffer.from(message.serialize()).toString('base64'),opts]))?.value;
  if (!Number.isSafeInteger(fee) || fee<=0) throw Error('Devnet fee unavailable. Try again.');
  if (balance.value-fee<(token==='SOL'?amount:0))
    throw Error('Insufficient Devnet SOL. Leave '+fee/1e9+' SOL for the test fee.');
  const bytes=new VersionedTransaction(message).serialize();
  const result=await read('simulateTransaction',[Buffer.from(bytes).toString('base64'),
    {...opts,encoding:'base64',sigVerify:false,replaceRecentBlockhash:false}]);
  const value=result?.value;
  if (!Number.isSafeInteger(result?.context?.slot) || result.context.slot<=0 || !value ||
      (value.err!==null && !(typeof value.err==='string' && value.err.length) &&
       !(value.err && typeof value.err==='object' && !Array.isArray(value.err) && Object.keys(value.err).length)))
    throw Error('Devnet simulation result incomplete.');
  return {network:'devnet',kind:'self-transfer',userPublicKey,token,atomicAmount,
    networkFeeLamports:fee,slot:result.context.slot,simulated:true,err:value.err,
    unitsConsumed:value.unitsConsumed??null,routeVerified:false};
}
