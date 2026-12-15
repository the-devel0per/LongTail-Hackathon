import {verifyOndo} from './ondoIssuer.mjs';
// The symbol locates an issuer record. Only the deployment address binds it to a product.
export function matchIssuer(asset, record) {
  const deployments = record?.deployments?.filter(d => d.network === 'Solana');
  if (!record?.id || !record.isin || !record.underlying?.isin || !record.underlying.exchange?.mic ||
      record.isTradingHalted !== false || record.trading?.isTradingHalted === true ||
      (record.underlying.type != null && record.underlying.type !== 'Equity') ||
      (record.coingeckoId && record.coingeckoId !== asset.id) ||
      record.symbol?.toLowerCase() !== asset.symbol.toLowerCase() ||
      deployments?.length !== 1 || deployments[0].address !== asset.solanaMint ||
      !record.name || /\b(etf|etn|fund|trust|index)\b/i.test(record.name + ' ' + asset.name)) return null;
  return {issuer:'Backed Assets (JE) Limited', issuerId:record.id, isin:record.isin,
    name:record.name, symbol:record.symbol, image:record.logo || asset.image};
}

const cache = new Map();
export async function verifyIssuer(asset) {
  if (asset.id.endsWith('-ondo-tokenized-stock')) return verifyOndo(asset);
  if (!/-xstocks?$/.test(asset.id)) return null;
  if (!/^[a-z0-9.-]+x$/i.test(asset.symbol)) return null;
  const locator = asset.symbol.slice(0,-1).toUpperCase() + 'x';
  const old = cache.get(locator);
  if (old && old.until > Date.now()) return matchIssuer(asset,await old.task);
  const task = fetch('https://api.xstocks.fi/api/v2/public/assets/' + encodeURIComponent(locator),
    {redirect:'error',signal:AbortSignal.timeout(7000)}).then(r=>{
      if (r.status === 404) return null;
      if (!r.ok) throw Error('Issuer unavailable');
      return r.json();
    });
  cache.set(locator,{task,until:Date.now()+300_000});
  try { return matchIssuer(asset,await task); }
  catch (error) { cache.delete(locator); throw error; }
}
