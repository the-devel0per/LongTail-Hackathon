import {ondoRecord,matchOndo} from '../services/ondoIssuer.mjs';
import {connectedRoute} from '../services/jupiterService.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {sells,candidates,rank,selectRoutes,ranking,reviewedPair} from '../services/swapAssetDiscovery.mjs';
import {matchIssuer} from '../services/issuerVerification.mjs';
import {traderStatus,requestKey,equitySpread,reviewIssue,selectionIssue,SELL} from '../../../src/services/swapAssets.ts';

const now=Date.now();
const mint='Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh';
const coin={id:'nvidia-xstock',symbol:'nvdax',platforms:{solana:mint}};
const stock={...coin,current_price:1,price_change_percentage_24h:-2,last_updated:new Date(now).toISOString()};
function rows(overrides={},etfs=[],list=[coin]) {
  return candidates([{...stock,...overrides}],etfs,list,now);
}
const asset={...rows()[0],program:'token-2022',decimals:8,issuer:'test',issuerId:'issuer',
  pool:{id:coin.id,mint,priceUsd:1,reserveUsd:10000,retrievedAt:now}};
const issuer={id:'asset',isin:'identifier',name:'NVIDIA xStock',symbol:'NVDAx',underlying:{isin:'underlying',exchange:{mic:'XNAS'}},
  isTradingHalted:false,deployments:[{network:'Solana',address:mint}]};

test('Sell set and frontend match and arbitrary inputs fail before IO',async()=>{
  assert.deepEqual(sells.map(a=>a.symbol),['SOL','USDC','USDT']);
  assert.deepEqual(sells.map(a=>a.symbol),SELL);
  await assert.rejects(ranking(mint),/Unsupported/);
  await assert.rejects(reviewedPair({inputMint:mint}),/changed/);
});
test('platform conflicts, duplicates and ETFs fail closed',()=>{
  assert.equal(rows().length,1);
  assert.deepEqual(rows({},[coin]),[]);
  assert.deepEqual(rows({},[],[coin,{...coin,id:'copy'}]),[]);
  assert.deepEqual(rows({},[],[{...coin,platforms:{solana:sells[0].solanaMint}}]),[]);
  assert.deepEqual(rows({symbol:'wrong'}),[]);
  assert.deepEqual(rows({id:'pax-gold'}),[]);
});
test('invalid and stale market data cannot rank',()=>{
  for(const override of [{current_price:0},{price_change_percentage_24h:null},
    {last_updated:new Date(now-90000).toISOString()},{last_updated:new Date(now+1).toISOString()}])
    assert.deepEqual(rows(override),[]);
});
test('independent issuer rejects conflicting deployments, issuer type and halted assets',()=>{
  assert.equal(matchIssuer(asset,issuer).issuerId,'asset');
  for(const override of [{deployments:[]},{deployments:[...issuer.deployments,...issuer.deployments]},
    {deployments:[{network:'Solana',address:sells[0].solanaMint}]},{coingeckoId:'other'},
    {isTradingHalted:true},{underlying:{...issuer.underlying,type:'ETF'}},{isin:null}])
    assert.equal(matchIssuer(asset,{...issuer,...override}),null);
});
test('liquidity floor, identity and age apply to the same pool',()=>{
  for(const patch of [{mint:'other'},{id:'other'},{reserveUsd:9999},{priceUsd:null},{retrievedAt:now-180000}])
    assert.deepEqual(rank([{...asset,pool:{...asset.pool,...patch}}],now),[]);
});
test('full precision, negative performance, reserve tie-breaks and route filtering',async()=>{
  const ranked=rank([0.001,0.002,-1,-2,-3,-4,-5,0.001].map((change24hPct,i)=>
    ({...asset,change24hPct,pool:{...asset.pool,reserveUsd:10000+i}})),now);
  assert.equal(ranked[0].change24hPct,0.002);
  assert.equal(ranked[1].pool.reserveUsd,10007);
  const result=await selectRoutes(ranked,async a=>a===ranked[0]?null:a);
  assert.equal(result.assets.length,5);
  assert.equal(result.assets.at(-1).change24hPct,-3);
  assert.equal((await selectRoutes([asset],async a=>a)).assets.length,1);
  assert.deepEqual((await selectRoutes([asset],async()=>null)).assets,[]);
  assert.equal((await selectRoutes([asset],async()=>{throw Error('offline')})).partial,true);
});
test('late quote, stale route, mint conflict and changed inputs block review',()=>{
  const s={equities:[asset],toToken:asset.key,fromToken:'SOL',ranking:'ready',swapAmount:'1',slippageBps:50};
  const raw={inputMint:sells[0].solanaMint,outputMint:mint,routePlan:[{}],slippageBps:50,
    inAmount:'1000000000',outAmount:'100000000',otherAmountThreshold:'99000000'};
  const quote={...raw,rawQuoteResponse:raw,assetKey:asset.key,fromToken:'SOL',toToken:asset.symbol,
    inputAmount:1,estimatedOutput:1,minimumOutput:0.99,quotedAt:new Date(now).toISOString(),slippagePct:0.5};
  assert.equal(reviewIssue(s,quote),null);
  for(const patch of [{assetKey:'old'},{outputMint:'wrong'},{quotedAt:new Date(now-30000).toISOString()},
    {rawQuoteResponse:{...raw,routePlan:[]}}]) assert.ok(reviewIssue(s,{...quote,...patch}));
  for(const patch of [{toToken:'old'},{swapAmount:'2'},{slippageBps:10},{fromToken:'USDC'}])
    assert.ok(reviewIssue({...s,...patch},quote));
  assert.equal(selectionIssue({...s,equities:[{...asset,expiresAt:now}]}),'Stale');
  assert.equal(selectionIssue({...s,equities:[{...asset,solanaMint:'wrong'}]}),'Identity mismatch');
});

test('disconnected Jupiter legs cannot satisfy origin and destination checks',()=>{
  const route=(pairs)=>connectedRoute({inputMint:sells[0].solanaMint,outputMint:mint,
    routePlan:pairs.map(([inputMint,outputMint])=>({swapInfo:{inputMint,outputMint}}))});
  const [a,b,c]=sells.map(t=>t.solanaMint);
  assert.equal(route([[a,b],[c,mint]]),false);
  assert.equal(route([[a,b],[b,mint],[a,c],[c,mint]]),true);
});

test('Ondo needs an issuer stock classification and unique matching Solana mainnet deployment',()=>{
  const symbol='NVDAon';
  const address='gEGtLTPNQ7jcg25zTetkbmF7teoDLcrfTnQfmn2ondo';
  const product={id:'nvidia-ondo-tokenized-stock',symbol:symbol.toLowerCase(),platforms:{solana:address}};
  const [candidate]=candidates([{...stock,...product}],[],[product],now);
  assert.equal(candidate.solanaMint,address);
  const a={...candidate,decimals:9};
  const network={network:'SOLANA',chainId:101,address,decimals:9};
  const data={symbol,underlyingName:'NVIDIA Corporation',ticker:'NVDA',supportedNetworks:[network],
    tags:[{categorySlug:'instrument-type',tagSlug:'stock'},{categorySlug:'asset-class',tagSlug:'equities'}]};
  const page=record=>'<script>self.__next_f.push('+JSON.stringify([1,'1:'+JSON.stringify([record])+'\n'])+')</script>';
  assert.equal(matchOndo(a,ondoRecord(page(data))).issuerId,'ondo:'+address);
  assert.equal(ondoRecord(page(data)+page(data)),null);
  assert.equal(ondoRecord('<script>unrelated()</script>'),null);
  for(const patch of [{ticker:'other'},{symbol:'other'},{tags:[]},
    {tags:[...data.tags,{categorySlug:'instrument-type',tagSlug:'etf'}]},
    {supportedNetworks:[network,network]},{supportedNetworks:[{...network,chainId:103}]},
    {supportedNetworks:[{...network,address:mint}]},{supportedNetworks:[{...network,decimals:8}]}])
    assert.equal(matchOndo(a,{...data,...patch}),null);
  assert.equal(matchOndo({...a,id:coin.id},data),null);
});

const trader={equities:[asset],toToken:asset.key,fromToken:'SOL',ranking:'ready',swapAmount:'1',slippageBps:50};
const order={assetKey:asset.key,fromToken:'SOL',toToken:asset.symbol,inputMint:sells[0].solanaMint,
  outputMint:mint,inputAmount:1,estimatedOutput:1,minimumOutput:0.99,slippagePct:0.5,
  source:'jupiter-live',quotedAt:new Date(now).toISOString(),priceImpactPct:0.173,
  rawQuoteResponse:{inputMint:sells[0].solanaMint,outputMint:mint,slippageBps:50,
    inAmount:'1000000000',outAmount:'100000000',otherAmountThreshold:'99000000',
    routePlan:[{swapInfo:{inputMint:sells[0].solanaMint,outputMint:mint}}]}};
function card(patch={},dry=false,funded=true) {
  return traderStatus({...trader,liveQuote:order,...patch},dry,funded);
}
test('card requires executable settings and a current Jupiter route',()=>{
  assert.equal(card().label,'Tradeable');
  assert.equal(card({},true).label,'Route available');
  assert.equal(card({},false,false).label,'Route available');
  for(const q of [null,{...order,source:'unavailable'},{...order,quotedAt:new Date(now-31000).toISOString()},
    {...order,rawQuoteResponse:{...order.rawQuoteResponse,routePlan:[]}}]){
    assert.equal(card({liveQuote:q}).route,false);
    assert.equal(card({liveQuote:q}).impact,null);
  }
});
test('quote impact follows size and current asset, with no fabricated fallback',()=>{
  assert.equal(card().impact,0.173);
  for (const change of [{swapAmount:'2'},{toToken:'other'},{fromToken:'USDC'},{slippageBps:100}])
    assert.equal(card(change).impact,null);
  for(const [impact,warning] of [[null,/unavailable/],[1,/Elevated/],[3,/High/]]) {
    const result=card({liveQuote:{...order,priceImpactPct:impact}});
    assert.equal(result.impact,impact);
    assert.match(result.warning,warning);
  }
});
test('card distinguishes quote loading, failed checks, insufficient depth and conflicts',()=>{
  const key=requestKey(trader);
  for(const [state,label] of [['pending','Checking route'],['blocked','Mint unverified'],
    ['failed','Quote failed'],['low-depth','Low liquidity'],['no-route','No route'],['mismatch','Identity mismatch']]){
    const status=card({quoteNotice:{key,state}});
    assert.equal(status.label,label);
    assert.equal(status.route,false);
  }
  assert.equal(card({quoteNotice:{key:'old',state:'failed'}}).impact,order.priceImpactPct);
  assert.equal(card({equities:[{...asset,expiresAt:now}]}).label,'Stale');
  assert.equal(card({equities:[{...asset,solanaMint:'other'}]}).label,'Identity mismatch');
  assert.equal(card({equities:[{...asset,pool:{...asset.pool,reserveUsd:9000}}]}).label,'Low liquidity');
  assert.equal(card({equities:[{...asset,pool:{...asset.pool,reserveUsd:null}}]}).label,'Unavailable');
});
test('equity comparison requires synchronized verified product and fresh non-close reference',()=>{
  const row={available:true,isSolanaVerified:true,identity:'registry-match',issuer:asset.issuer,
    coingeckoId:asset.id,solanaMint:mint,network:asset.network,comparisonStatus:'verified_spread',
    marketPriceUsd:asset.priceUsd,timestamp:stock.last_updated,referenceSource:'test',
    referenceTimestamp:stock.last_updated,referencePriceUsd:2,previousCloseUsd:3};
  assert.equal(equitySpread(asset,row),-50);
  for (const patch of [{issuer:'other'},{solanaMint:'other'},{previousCloseUsd:2},
    {referenceTimestamp:new Date(now-95000).toISOString()},{marketPriceUsd:3},{identity:'conflicting'}])
    assert.equal(equitySpread(asset,{...row,...patch}),null);
});
