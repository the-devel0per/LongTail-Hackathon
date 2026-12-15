import test from 'node:test';
import assert from 'node:assert/strict';
import {freshness,coverage,tradeCandidate,readable} from '../../../src/services/marketPresentation.ts';
const now=Date.now();
const stamp=new Date(now).toISOString();
const row={id:'product',symbol:'T',priceUsd:1,volume24hUsd:0,change24hPct:0,lastUpdated:stamp};
const old={...row,lastUpdated:new Date(now-90000).toISOString()};
test('coverage tracks prices and ingestion independently of transport',()=>{
  const status=(rows,partial=false,at=stamp)=>coverage(rows,at,partial,now).status;
  assert.equal(status([]),'UNAVAILABLE');
  assert.equal(status([{...row,priceUsd:null}]),'UNAVAILABLE');
  assert.equal(status([row]),'LIVE');
  assert.equal(status([row],true),'PARTIAL');
  assert.equal(status([row],false,old.lastUpdated),'PARTIAL');
  assert.equal(status([row,old]),'PARTIAL');
  assert.equal(status([old],true),'STALE');
  assert.equal(status([{...row,change24hPct:null}]),'PARTIAL');
  assert.equal(freshness(new Date(now+500).toISOString(),now),'UNAVAILABLE');
});
const asset={id:'product',key:'mainnet-beta:product:mint',issuer:'issuer',issuerId:'issuer-id',
  network:'mainnet-beta',solanaMint:'mint',symbol:'T',decimals:6,program:'spl-token',updatedAt:now,
  expiresAt:now+30000,priceUsd:1,change24hPct:0,
  pool:{id:'product',mint:'mint',baseMint:'mint',quoteMint:'quote',poolAddress:'pool',dex:'venue',
    priceUsd:1,retrievedAt:now,reserveUsd:10000}};
test('trade candidate requires exact identity, fresh pool and validated program',()=>{
  const find=(r,a)=>tradeCandidate(r,{fromToken:'SOL',equities:[a]}).asset;
  assert.equal(find(row,asset),asset);
  for(const r of [{...row,id:'different'},{...row,solanaMint:'wrong'},{...row,identity:'conflicting'}])
    assert.equal(find(r,asset),undefined);
  for(const patch of [{program:'other'},{expiresAt:now},{pool:{...asset.pool,mint:'wrong'}},
    {pool:{...asset.pool,baseMint:'wrong'}},{pool:{...asset.pool,reserveUsd:9999}},
    {pool:{...asset.pool,retrievedAt:now-180000}}]) assert.equal(find(row,{...asset,...patch}),undefined);
});
test('analyst language preserves observations without backend markers',()=>{
  const line=readable('[E1] '+stamp+' · NVDAx moved 3%. Evidence confidence limited.');
  assert.doesNotMatch(line,/\[E1\]|T\d\d:|Evidence confidence/);
  assert.match(line,/NVDAx moved 3%/);
});