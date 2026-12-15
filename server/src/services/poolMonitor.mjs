import { cgRestFetch } from './coingeckoRest.mjs';
import { discoverRwaAssets } from './rwaDiscovery.mjs';
import { TARGET_ASSETS, findTargetById } from './assetDiscovery.mjs';
import { isValidSolanaAddress } from './solanaRpc.mjs';

const valid = value => typeof value === 'string' && value.length <= 44 && isValidSolanaAddress(value);
const key = address => 'solana_' + address;
const interval = 120_000;
const ttl = 180_000;
const megafilter = '/onchain/pools/megafilter?networks=solana&quote_token_preset=rwa_stock&include=base_token,quote_token,dex&sort=reserve_in_usd_desc';

function amount(value) {
  if (typeof value === 'string' && /^\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(value)) value = Number(value);
  return Number.isFinite(value) && value >= 0 ? value : null;
}

function universe(list, assets) {
  const ids = new Set(), duplicates = new Set(), seen = new Set();
  const byId = new Map();
  for (const coin of list) {
    const mint = coin?.platforms?.solana;
    if (!valid(mint)) continue;
    if (seen.has(mint)) duplicates.add(mint);
    seen.add(mint);
    if (byId.has(coin.id)) ids.add(coin.id);
    byId.set(coin.id, coin);
  }
  const result = new Map();
  const core = TARGET_ASSETS.filter(t => t.assetClass === 'tokenized_equity').map(t => t.defaultId);
  for (const id of new Set([...core, ...assets.map(a => a.id)])) {
    const coin = byId.get(id);
    if (!coin || ids.has(id) || typeof coin.symbol !== 'string') continue;
    const mint = coin.platforms.solana;
    const target = findTargetById(id);
    if (duplicates.has(mint) || (target && (!core.includes(id) || target.solanaMint !== mint))) continue;
    if (TARGET_ASSETS.some(t => t.walletRepresentation?.mint === mint || t.coinGeckoSolanaMint === mint ||
      (t.solanaMint === mint && t.defaultId !== id))) continue;
    if (target && target.symbol.toLowerCase() !== coin.symbol.toLowerCase()) continue;
    const family = /-xstocks?$/.test(id) && /xstock/i.test(coin.name) ? 'xStocks'
      : /-ondo-tokenized/.test(id) && /ondo/i.test(coin.name) ? 'Ondo'
      : /-backpack-securities$/.test(id) && /backpack securities/i.test(coin.name) ? 'Backpack Securities' : 'unverified';
    result.set(mint, { id, mint, family, symbol: target?.symbol ?? coin.symbol.toUpperCase(), name: coin.name });
  }
  return result;
}

function tokenMint(rel) {
  const id = rel?.data?.id;
  if (rel?.data?.type !== 'token' || typeof id !== 'string' || !id.startsWith('solana_')) return null;
  return valid(id.slice(7)) ? id.slice(7) : null;
}

export function readPools(body, source, candidates, retrievedAt) {
  if (!Array.isArray(body?.data) || (body.data.length && source === 'megafilter' && !Array.isArray(body.included))) throw Error('Invalid pool response');
  const tokens = new Map(), conflicts = new Set(), refs = new Map();
  const multi = source === 'topPools';
  for (const token of multi ? body.data : body.included ?? []) {
    if (token?.type !== 'token') continue;
    const mint = token.attributes?.address;
    if (!valid(mint) || token.id !== key(mint)) continue;
    if (tokens.has(mint)) conflicts.add(mint);
    tokens.set(mint, token.attributes.coingecko_coin_id);
    refs.set(mint, new Set((token.relationships?.top_pools?.data ?? []).filter(r => r.type === 'pool').map(r => r.id)));
  }
  const rows = [];
  for (const pool of multi ? body.included ?? [] : body.data) {
    const a = pool?.attributes, rel = pool?.relationships;
    if (pool?.type !== 'pool' || !valid(a?.address) || pool.id !== key(a.address) ||
        (rel?.network && rel.network.data?.id !== 'solana')) continue;
    const baseMint = tokenMint(rel?.base_token), quoteMint = tokenMint(rel?.quote_token);
    if (!baseMint || !quoteMint || baseMint === quoteMint) continue;
    for (const [side, mint] of [['base', baseMint], ['quote', quoteMint]]) {
      const asset = candidates.get(mint);
      if (!asset || conflicts.has(mint) || tokens.get(mint) !== asset.id || (multi && !refs.get(mint)?.has(pool.id))) continue;
      rows.push({ ...asset, source, retrievedAt, poolAddress: a.address, baseMint, quoteMint, side,
        dex: typeof rel.dex?.data?.id === 'string' ? rel.dex.data.id : null,
        priceUsd: amount(a[side + '_token_price_usd']) || null,
        reserveUsd: amount(a.reserve_in_usd), volume24hUsd: amount(a.volume_usd?.h24) });
    }
  }
  return rows;
}

export class PoolMonitor {
  constructor({ fetch = cgRestFetch, discover = discoverRwaAssets, now = Date.now } = {}) {
    Object.assign(this, { fetch, discover, now });
    this.last = { state: 'pending', rows: [], alerts: [], failures: [] };
  }

  start() {
    if (this.timer) return;
    void this.refresh();
    this.timer = setInterval(() => this.refresh(), interval);
    this.timer.unref();
  }

  stop() {
    clearInterval(this.timer);
    this.timer = null;
  }

  refresh() {
    return this.flight ??= this.scan().catch(error => {
      this.last = { ...this.last, attemptedAt: this.now(), state: 'failed', failures: [{ source: 'identity', status: error?.status ?? null }] };
    }).then(() => this.onScan?.(this.snapshot())).finally(() => { this.flight = null; });
  }

  async scan() {
    const now = this.now();
    if (!this.catalog || now >= this.catalog.expires) {
      const list = await this.fetch('/coins/list?include_platform=true');
      if (!Array.isArray(list) || !list.length) throw Error('Missing platform registry');
      this.catalog = { list, expires: now + 6 * 3600_000 };
      this.candidates = null;
    }
    const failures = [];
    if (!this.candidates || now >= this.nextDiscovery) {
      const discovery = await this.discover(false).catch(() => null);
      const usable = discovery?.ok && !discovery.stale && Array.isArray(discovery.assets);
      this.discoveryPartial = !usable || Boolean(discovery.partial);
      this.candidates = universe(this.catalog.list, usable ? discovery.assets : []);
      this.nextDiscovery = usable ? now + 900_000 : now;
    }
    if (this.discoveryPartial) failures.push({ source: 'discovery', status: null });
    const mints = [...this.candidates.keys()].slice(0, 25);
    if (!mints.length) throw Error('No validated candidates');
    const paths = { megafilter, topPools: '/onchain/networks/solana/tokens/multi/' + mints.join(',') + '?include=top_pools' };
    const results = await Promise.all(Object.entries(paths).map(async ([source, path]) => {
      try {
        const body = await this.fetch(path);
        return readPools(body, source, this.candidates, this.now());
      } catch (error) {
        failures.push({ source, status: error?.status ?? null });
        return null;
      }
    }));
    if (results.every(r => !r)) {
      this.last = { ...this.last, attemptedAt: this.now(), state: 'failed', failures };
      return;
    }
    const unique = new Map();
    for (const row of results.flat().filter(Boolean)) unique.set(row.mint + ':' + row.poolAddress, row);
    const rows = [...unique.values()].sort((a,b) => (b.reserveUsd ?? -1) - (a.reserveUsd ?? -1));
    const alerts = [];
    for (const row of rows) {
      const prev = this.last.rows.find(p => p.poolAddress === row.poolAddress && p.id === row.id &&
        p.mint === row.mint && p.baseMint === row.baseMint && p.quoteMint === row.quoteMint && p.source === row.source);
      if (!(prev?.reserveUsd > 0) || row.reserveUsd === null || row.retrievedAt <= prev.retrievedAt ||
          row.retrievedAt - prev.retrievedAt >= ttl) continue;
      const dropPct = (1 - row.reserveUsd / prev.reserveUsd) * 100;
      if (dropPct >= 25) alerts.push({ type: 'pool-reserve-drop', id: row.id, mint: row.mint,
        poolAddress: row.poolAddress, dropPct, previousUsd: prev.reserveUsd, currentUsd: row.reserveUsd,
        from: prev.retrievedAt, to: row.retrievedAt });
    }
    this.last = { state: rows.length ? 'live' : failures.length ? 'failed' : 'unavailable',
      rows, alerts, failures, scannedMints: mints.length, checkedAt: this.now() };
  }

  snapshot() {
    const last = this.last;
    const expiresAt = last.rows.length ? Math.min(...last.rows.map(r => r.retrievedAt)) + ttl : null;
    const age = this.now() - last.checkedAt;
    let state = last.state;
    if (last.rows.length) {
      if (age >= 300_000 || age < 0) state = last.state === 'failed' ? 'failed' : 'unavailable';
      else if (this.now() >= expiresAt || last.state === 'failed') state = 'stale';
    }
    return { ...last, state, expiresAt, rows: ['live','stale'].includes(state) ? last.rows : [],
      alerts: state === 'live' ? last.alerts : [], partial: last.failures.length > 0,
      provider: 'CoinGecko Onchain', network: 'solana', scope: 'Sampled pools. Freshness measures retrieval time only.' };
  }
}

export function evidenceFor(snapshot, id) {
  if (!id || id === 'pax-gold') return { state: 'unverified', pool: null, expiresAt: null };
  const row = snapshot.rows.find(r => r.id === id);
  const state = row ? snapshot.state : snapshot.state === 'live' ? snapshot.partial ? 'failed' : 'unverified' : snapshot.state;
  return { state, checkedAt: snapshot.attemptedAt ?? snapshot.checkedAt, expiresAt: snapshot.expiresAt, partial: snapshot.partial, pool: row ?? null };
}

export function withPool(asset, snapshot, id = asset.id) {
  const poolEvidence = evidenceFor(snapshot, asset.identity === 'conflicting' ? null : id);
  const current = poolEvidence.state === 'live' ? poolEvidence.pool : null;
  return { ...asset, poolEvidence, onchainMarket: current ? 'observed' : 'unverified',
    onchainPriceUsd: current?.priceUsd ?? null };
}
