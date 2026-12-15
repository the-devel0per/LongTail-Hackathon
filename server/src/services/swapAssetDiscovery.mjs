import {createHash} from 'node:crypto';
import {cgRestFetch} from './coingeckoRest.mjs';
import {TARGET_ASSETS} from './assetDiscovery.mjs';
import {isValidSolanaAddress, mainnetMints, USDT} from './solanaRpc.mjs';
import {readPools} from './poolMonitor.mjs';
import {verifyIssuer} from './issuerVerification.mjs';
import {fetchJupiterQuote, JupiterSwapError} from './jupiterService.mjs';

export const sells = [...TARGET_ASSETS.filter(t=>['SOL','USDC'].includes(t.symbol)), USDT];
const cache = new Map();
function cached(key, ttl, load) {
  const now = Date.now(), old = cache.get(key);
  for (const [id,entry] of cache) if(entry.until<=now) cache.delete(id);
  if (old && old.until > now) return old.task;
  const task = Promise.resolve().then(load).catch(error=>{
    if (cache.get(key)?.task === task) cache.delete(key);
    throw error;
  });
  cache.set(key,{task,until:now+ttl});
  return task;
}

async function category(name) {
  const rows = [];
  for (let page=1; page<=30; page++) {
    const batch = await cgRestFetch('/coins/markets?vs_currency=usd&category='+name+
      '&order=id_asc&per_page=250&page='+page+'&sparkline=false&price_change_percentage=24h');
    if (!Array.isArray(batch)) throw Error('Missing category');
    rows.push(...batch);
    if (batch.length < 250) return rows;
  }
  throw Error('Incomplete category');
}

export function candidates(stocks, etfs, list, now) {
  const excluded = new Set(etfs.map(row=>row.id));
  const byId = new Map(), seen = new Set(), conflicts = new Set();
  for (const coin of list) {
    const mint = coin.platforms?.solana;
    if (!isValidSolanaAddress(mint)) continue;
    if (seen.has(mint)) conflicts.add(mint);
    if (byId.has(coin.id)) excluded.add(coin.id);
    seen.add(mint);
    byId.set(coin.id,coin);
  }
  const rows = new Map();
  for (const row of stocks) {
    const coin = byId.get(row.id), mint = coin?.platforms.solana;
    if (rows.has(row.id)) excluded.add(row.id);
    if (!mint || conflicts.has(mint) || excluded.has(row.id) || !/-(?:xstocks?|ondo-tokenized-stock)$/.test(row.id) ||
        !row.symbol || coin.symbol?.toLowerCase() !== row.symbol.toLowerCase() ||
        !Number.isFinite(row.current_price) || row.current_price <= 0 ||
        !Number.isFinite(row.price_change_percentage_24h)) continue;
    const updatedAt = Date.parse(row.last_updated);
    if (!(updatedAt <= now && now-updatedAt < 90_000)) continue;
    const fixed = TARGET_ASSETS.find(a=>a.defaultId===row.id || a.solanaMint===mint);
    if (fixed && (fixed.defaultId !== row.id || fixed.solanaMint !== mint)) continue;
    const metric = n => Number.isFinite(n) && n>=0 ? n : null;
    rows.set(row.id,{id:row.id, key:'mainnet-beta:'+row.id+':'+mint, network:'mainnet-beta',
      symbol:row.symbol,name:row.name,image:row.image,solanaMint:mint,priceUsd:row.current_price,
      change24hPct:row.price_change_percentage_24h, marketCapUsd:metric(row.market_cap),
      volume24hUsd:metric(row.total_volume),updatedAt,expiresAt:updatedAt+90_000});
  }
  return [...rows.values()].filter(r=>!excluded.has(r.id));
}

export function rank(rows, now) {
  return rows.filter(a=>a.expiresAt>now && a.pool?.reserveUsd>=10_000 &&
    a.pool.mint===a.solanaMint && a.pool.id===a.id && a.pool.priceUsd>0 &&
    a.pool.retrievedAt<=now && now-a.pool.retrievedAt<180_000)
    .sort((a,b)=>b.change24hPct-a.change24hPct || b.pool.reserveUsd-a.pool.reserveUsd || a.id.localeCompare(b.id));
}

async function discover() {
  const [stocks, etfs, list] = await Promise.all([category('tokenized-stock'),
    cached('etfs',300_000,()=>category('tokenized-exchange-traded-funds-etfs')),
    cached('platforms',300_000,()=>cgRestFetch('/coins/list?include_platform=true'))]);
  if (!stocks.length || !etfs.length || !list.length) throw Error('Discovery unavailable');
  const assets = candidates(stocks,etfs,list,Date.now());
  let partial=false;
  const found=[];
  async function scanBatch(i) {
    const batch=assets.slice(i,i+25);
    const mints=new Map(batch.map(a=>[a.solanaMint,{id:a.id,mint:a.solanaMint}]));
    const path='/onchain/networks/solana/tokens/multi/'+[...mints.keys()].join(',')+'?include=top_pools';
    try {
      const result=await cached(path,120_000,async()=>({body:await cgRestFetch(path),at:Date.now()}));
      const pools=readPools(result.body,'topPools',mints,result.at);
      for (const asset of batch) {
        const pool=pools.filter(p=>p.mint===asset.solanaMint && p.priceUsd>0)
          .sort((a,b)=>b.reserveUsd-a.reserveUsd)[0];
        if (!pool) continue;
        const token=result.body.data.find(t=>t.attributes?.address===asset.solanaMint);
        const price=Number(token?.attributes?.price_usd);
        found.push({...asset,pool,tokenPriceUsd:Number.isFinite(price)&&price>0?price:null});
      }
    } catch { partial=true; }
  }
  // Bound concurrency even when a new issuer adds hundreds of deployments.
  for (let i=0; i<assets.length; i+=75) {
    await Promise.all([i,i+25,i+50].filter(start=>start<assets.length).map(scanBatch));
  }
  const rows=rank(found,Date.now());
  const inputs=sells.map(t=>t.solanaMint);
  const checked=new Map();
  for(let i=0;i<Math.max(rows.length,1);i+=90) {
    const data=await mainnetMints([...inputs,...rows.slice(i,i+90).map(a=>a.solanaMint)]);
    for(const [mint,info] of data) checked.set(mint,info);
  }
  return {rows,checked,partial,observed:assets.length};
}

export async function selectRoutes(rows, check, now=Date.now) {
  const assets=[];
  let partial=false;
  for(const row of rows) {
    if (row.expiresAt<=now()) continue;
    try {
      const verified=await check(row);
      if (verified && verified.expiresAt>now()) assets.push(verified);
    } catch (error) {
      if (!['NO_ROUTE_FOUND','NO_LIQUIDITY'].includes(error.errorCode)) partial=true;
      if (error.status===429) break;
    }
    if (assets.length===5) break;
  }
  return {assets:assets.filter(a=>a.expiresAt>now()),partial};
}

export async function ranking(inputMint) {
  const sell=sells.find(t=>t.solanaMint===inputMint);
  if (!sell) throw new JupiterSwapError(400,'TOKEN_UNSUPPORTED','Unsupported Sell mint');
  const result=await cached('routes:'+inputMint,30_000,async()=>{
    const {rows,checked,partial,observed}=await cached('discovery',30_000,discover);
    const input=checked.get(inputMint);
    if (input?.program!=='spl-token'||input.decimals!==sell.decimals) throw Error('Identity mismatch');
    const output=await selectRoutes(rows,async row=>{
      const mint=checked.get(row.solanaMint);
      if (!mint) return null;
      const issuer=await verifyIssuer({...row,...mint});
      if (!issuer) return null;
      const asset={...row,...issuer,...mint,jupiterSwappable:true};
      const probe=await fetchJupiterQuote({pair:[sell,asset],amountUi:sell.symbol==='SOL'?0.1:10});
      asset.expiresAt=Math.min(row.expiresAt,row.pool.retrievedAt+180_000,Date.parse(probe.quotedAt)+45_000);
      return asset;
    });
    return {assets:output.assets,rankedAt:Date.now(),partial:partial||output.partial,observed};
  });
  const assets=result.assets.filter(a=>a.expiresAt>Date.now());
  const stale=assets.length!==result.assets.length;
  return {inputMint,assets,rankedAt:result.rankedAt,
    status:!assets.length && (stale||!result.observed)?'stale':result.partial||stale?'partial':assets.length?'ready':'unavailable'};
}

const issued=new Map();
const digest=raw=>createHash('sha256').update(JSON.stringify(raw)).digest('hex');
async function pairFor(inputMint,key) {
  const {assets}=await ranking(inputMint);
  const buy=assets.find(a=>a.key===key);
  if (!buy) throw new JupiterSwapError(400,'TOKEN_UNSUPPORTED','Selection no longer eligible');
  return [sells.find(t=>t.solanaMint===inputMint),buy];
}
export async function quoteFor({inputMint,key,amount,slippageBps}) {
  const pair=await pairFor(inputMint,key);
  const q=await fetchJupiterQuote({pair,amountUi:amount,slippageBps:Number(slippageBps??50)});
  const now=Date.now();
  for (const [id,entry] of issued) if(entry.until<=now) issued.delete(id);
  if (pair[1].expiresAt<=now) throw Error('Selection expired');
  issued.set(digest(q.rawQuoteResponse),{key,until:now+30_000});
  return q;
}
export async function reviewedPair(raw) {
  const entry=raw && issued.get(digest(raw));
  if (!entry || entry.until<=Date.now()) throw Error('Quote expired or changed');
  const pair=await pairFor(raw.inputMint,entry.key);
  if (entry.until<=Date.now() || pair[1].expiresAt<=Date.now() || pair[1].solanaMint!==raw.outputMint) throw Error('Quote expired or changed');
  return pair;
}
