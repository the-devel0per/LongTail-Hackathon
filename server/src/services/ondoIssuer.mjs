import {isValidSolanaAddress} from './solanaRpc.mjs';

// Read the issuer's public product metadata as data only. Never execute page scripts.
export function ondoRecord(html) {
  const records=[];
  function visit(value) {
    if (!value || typeof value!=='object') return;
    if (Array.isArray(value.supportedNetworks) && value.symbol && value.ticker) records.push(value);
    for (const child of Object.values(value)) visit(child);
  }
  for (const match of html.matchAll(/<script[^>]*>self\.__next_f\.push\((\[1,"[^<]*?"\])\)<\/script>/g)) {
    if (!match[1].includes('supportedNetworks')) continue;
    const [,text]=JSON.parse(match[1]);
    for (const line of text.split('\n')) {
      if (!line.includes('supportedNetworks')) continue;
      if (!/^[a-f0-9]+:[\[{]/.test(line)) return null;
      visit(JSON.parse(line.slice(line.indexOf(':')+1)));
    }
  }
  if (records.length!==1) return null;
  return records[0];
}

export function matchOndo(asset,record) {
  if (!record || !asset.id.endsWith('-ondo-tokenized-stock') ||
      !/^[a-z0-9.-]+on$/i.test(asset.symbol) || !record.underlyingName ||
      record.symbol?.toLowerCase()!==asset.symbol.toLowerCase() ||
      record.ticker?.toLowerCase()+'on'!==asset.symbol.toLowerCase() ||
      !Array.isArray(record.supportedNetworks) || !Array.isArray(record.tags)) return null;
  const networks=record.supportedNetworks.filter(d=>d.network==='SOLANA' || d.chainId===101);
  const [chain]=networks;
  const exactTag=(category,slug)=>{
    const tags=record.tags.filter(t=>t.categorySlug===category);
    return tags.length===1 && tags[0].tagSlug===slug;
  };
  if (networks.length!==1 || chain.network!=='SOLANA' || chain.chainId!==101 ||
      !isValidSolanaAddress(chain.address) || chain.address!==asset.solanaMint ||
      !Number.isInteger(chain.decimals) || chain.decimals!==asset.decimals ||
      !exactTag('instrument-type','stock') || !exactTag('asset-class','equities')) return null;
  return {issuer:'Ondo Global Markets (BVI) Limited',issuerId:'ondo:'+chain.address,
    symbol:record.symbol,name:asset.name,image:asset.image};
}

const cache=new Map();
export async function verifyOndo(asset) {
  const locator=asset.symbol.toLowerCase();
  if (!/^[a-z0-9.-]{1,20}on$/.test(locator)) return null;
  const now=Date.now();
  for (const [id,item] of cache) if(item.until<=now) cache.delete(id);
  const old=cache.get(locator);
  if (old) return matchOndo(asset,await old.task);
  const task=fetch('https://app.ondo.finance/assets/'+locator,
    {redirect:'error',signal:AbortSignal.timeout(7000)}).then(async response=>{
      if (response.status===404) return null;
      if (!response.ok) throw Error('Ondo directory unavailable');
      const record=ondoRecord(await response.text());
      if (!record) throw Error('Ambiguous Ondo deployment');
      return record;
    });
  cache.set(locator,{task,until:now+300_000});
  try { return matchOndo(asset,await task); }
  catch(error) { cache.delete(locator); throw error; }
}
