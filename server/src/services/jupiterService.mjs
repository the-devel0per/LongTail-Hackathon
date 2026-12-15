import {VersionedTransaction} from '@solana/web3.js';
import {rpcCall,readMainnetPayer} from './solanaRpc.mjs';
import { env } from '../config/env.mjs';
import { isValidSolanaAddress } from './solanaRpc.mjs';
import { TARGET_ASSETS, findTargetBySymbol } from './assetDiscovery.mjs';

export class JupiterSwapError extends Error {
  constructor(status, errorCode, message) {
    super(message);
    this.status = status;
    this.errorCode = errorCode;
  }
}

function checkSwapInputs(quote, address, pair) {
  if (!isValidSolanaAddress(address)) {
    throw new JupiterSwapError(400, 'WALLET_REQUIRED', 'Invalid Solana wallet address.');
  }
  const allowed = mint => isValidSolanaAddress(mint) &&
    (pair ?? TARGET_ASSETS).some(a => a.jupiterSwappable === true && a.solanaMint === mint);
  if (!allowed(quote?.inputMint) || !allowed(quote?.outputMint) || quote.inputMint === quote.outputMint) {
    throw new JupiterSwapError(400, 'TOKEN_UNSUPPORTED', 'Unrecognized or conflicting mint pair.');
  }
  if (pair && (pair[0].solanaMint !== quote.inputMint || pair[1].solanaMint !== quote.outputMint))
    throw new JupiterSwapError(400,'TOKEN_UNSUPPORTED','Identity mismatch');
  validateRoute(quote);
}

// Accept split routes, but every leg must lie on a path between the requested mints.
export function connectedRoute({routePlan,inputMint,outputMint}) {
  if (!Array.isArray(routePlan) || !routePlan.length) return false;
  const legs=routePlan.map(step=>step?.swapInfo);
  if (legs.some(leg=>!isValidSolanaAddress(leg?.inputMint) || !isValidSolanaAddress(leg?.outputMint) ||
      leg.inputMint===leg.outputMint || leg.inputMint===outputMint || leg.outputMint===inputMint)) return false;
  function reachable(start, from, to) {
    const seen=new Set([start]);
    let count;
    do {
      count=seen.size;
      for (const leg of legs) if (seen.has(leg[from])) seen.add(leg[to]);
    } while(count!==seen.size);
    return seen;
  }
  const forward=reachable(inputMint,'inputMint','outputMint');
  const backward=reachable(outputMint,'outputMint','inputMint');
  return legs.every(leg=>forward.has(leg.inputMint) && backward.has(leg.outputMint));
}

function validateRoute(quote) {
  if (!Array.isArray(quote.routePlan) || !quote.routePlan.length ||
      !quote.routePlan.every(step => step?.swapInfo && isValidSolanaAddress(step.swapInfo.ammKey)) ||
      !/^[1-9]\d*$/.test(String(quote.inAmount)) || !/^[1-9]\d*$/.test(String(quote.outAmount))) {
    throw new JupiterSwapError(400, 'NO_ROUTE_FOUND', 'A valid Jupiter route is required.');
  }
}

function buildHeaders() {
  const headers = { Accept: 'application/json', 'Content-Type': 'application/json' };
  if (env.jupiterApiKey) {
    headers['x-api-key'] = env.jupiterApiKey;
  }
  return headers;
}

function classifyJupiterError(status, body) {
  const rawCode = String(body?.errorCode || '').toUpperCase();
  const rawMsg = String(body?.error || body?.message || '');

  if (status === 401 || status === 403) {
    return { errorCode: 'AUTH_ERROR', message: rawMsg || 'Jupiter API authentication failed.' };
  }
  if (status === 429) {
    return { errorCode: 'RATE_LIMITED', message: 'Jupiter API rate limit exceeded. Please retry.' };
  }
  if (rawCode === 'NO_ROUTES_FOUND' || /no routes? found/i.test(rawMsg)) {
    return { errorCode: 'NO_ROUTE_FOUND', message: 'No Jupiter swap route found for this pair and amount.' };
  }
  if (/liquidity|route/i.test(rawMsg)) {
    return { errorCode: 'NO_LIQUIDITY', message: rawMsg };
  }
  return {
    errorCode: 'PROVIDER_ERROR',
    message: rawMsg || `Jupiter quote unavailable (HTTP ${status})`,
  };
}

export async function fetchJupiterQuote({ fromSymbol, toSymbol, pair, amountUi, slippageBps = 50 }) {
  const fromAsset = pair?.[0] ?? findTargetBySymbol(fromSymbol);
  const toAsset = pair?.[1] ?? findTargetBySymbol(toSymbol);

  if (!fromAsset || !toAsset) {
    throw new JupiterSwapError(400, 'TOKEN_UNSUPPORTED', `Unsupported swap pair: ${fromSymbol} -> ${toSymbol}`);
  }
  if (fromAsset.jupiterSwappable === false) {
    throw new JupiterSwapError(
      400,
      'TOKEN_UNSUPPORTED',
      fromAsset.swapDisabledReason || `${fromAsset.symbol} is not eligible for Jupiter swaps on Solana.`
    );
  }
  if (toAsset.jupiterSwappable === false) {
    throw new JupiterSwapError(
      400,
      'TOKEN_UNSUPPORTED',
      toAsset.swapDisabledReason || `${toAsset.symbol} is not eligible for Jupiter swaps on Solana.`
    );
  }
  if (fromAsset.symbol === toAsset.symbol) {
    throw new JupiterSwapError(400, 'INVALID_PAIR', 'Source and destination tokens must differ.');
  }
  const parsedAmount = Number(amountUi);
  if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
    throw new JupiterSwapError(400, 'INVALID_AMOUNT', 'Swap amount must be greater than zero.');
  }

  const atomicAmount = Math.round(parsedAmount * 10 ** fromAsset.decimals);
  if (!Number.isSafeInteger(atomicAmount) || atomicAmount < 1 || atomicAmount / 10 ** fromAsset.decimals !== parsedAmount) {
    throw new JupiterSwapError(400, 'INVALID_AMOUNT', 'Amount exceeds supported token precision or range.');
  }
  if (!Number.isInteger(slippageBps) || slippageBps < 0 || slippageBps > 10000) {
    throw new JupiterSwapError(400, 'INVALID_SLIPPAGE', 'Slippage must be whole basis points between 0 and 10000.');
  }
  const url = `${env.jupiterBaseUrl}/quote?inputMint=${encodeURIComponent(
    fromAsset.solanaMint
  )}&outputMint=${encodeURIComponent(
    toAsset.solanaMint
  )}&amount=${atomicAmount}&slippageBps=${Number(slippageBps)}`;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000);
  try {
    let res;
    try {
      res = await fetch(url, { headers: buildHeaders(), signal: controller.signal });
    } catch (err) {
      throw new JupiterSwapError(
        502,
        'NETWORK_ERROR',
        err instanceof Error && err.name === 'AbortError'
          ? 'Jupiter quote request timed out. Please retry.'
          : 'Network error reaching Jupiter routing API.'
      );
    }

    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      const classified = classifyJupiterError(res.status, body);
      throw new JupiterSwapError(res.status, classified.errorCode, classified.message);
    }

    if (body.inputMint !== fromAsset.solanaMint || body.outputMint !== toAsset.solanaMint ||
        String(body.inAmount) !== String(atomicAmount)) {
      throw new JupiterSwapError(502, 'PROVIDER_ERROR', 'Jupiter quote does not match the requested pair or amount.');
    }
    validateRoute(body);
    if (pair && (body.slippageBps !== slippageBps || body.swapMode !== 'ExactIn' ||
        !/^[1-9]\d*$/.test(body.otherAmountThreshold) || BigInt(body.otherAmountThreshold) > BigInt(body.outAmount) ||
        !connectedRoute(body)))
      throw new JupiterSwapError(502,'PROVIDER_ERROR','Route settings mismatch');
    const outAmountAtomic = Number(body.outAmount || 0);
    if (!Number.isFinite(outAmountAtomic) || outAmountAtomic <= 0) {
      throw new JupiterSwapError(400, 'NO_LIQUIDITY', 'Zero output returned by Jupiter for this amount.');
    }

    const estimatedOutput = outAmountAtomic / 10 ** toAsset.decimals;
    const rawImpact = body.priceImpactPct;
    const impact = typeof rawImpact === 'number' || (typeof rawImpact === 'string' && rawImpact.trim())
      ? Number(rawImpact) * 100 : NaN;
    const priceImpactPct = Number.isFinite(impact) ? Number(impact.toFixed(3)) : null;
    const routeSteps = Array.isArray(body.routePlan)
      ? body.routePlan.map((step) => step?.swapInfo?.label).filter(Boolean)
      : [];

    return {
      assetKey: toAsset.key,
      minimumOutput: body.otherAmountThreshold ? Number(body.otherAmountThreshold) / 10 ** toAsset.decimals : null,
      available: true,
      routeAvailable: true,
      executionEligible: env.solanaNetwork === 'mainnet-beta' && env.enableMainnetTx ? null : false,
      fromToken: fromAsset.symbol,
      toToken: toAsset.symbol,
      inputMint: fromAsset.solanaMint,
      outputMint: toAsset.solanaMint,
      inputAmount: parsedAmount,
      estimatedOutput,
      slippagePct: Number((Number(slippageBps) / 100).toFixed(2)),
      priceImpactPct,
      routeLabel: routeSteps.length > 0 ? `via Jupiter (${routeSteps.join(' → ')})` : 'via Jupiter Swap',
      jupiterUrl: `https://jup.ag/swap/${encodeURIComponent(fromAsset.solanaMint)}-${encodeURIComponent(toAsset.solanaMint)}`,
      rawQuoteResponse: body,
      source: 'jupiter-live',
      quotedAt: new Date().toISOString(),
    };
  } finally {
    clearTimeout(timeout);
  }
}

export async function prepareJupiterSwapTransaction({ quoteResponse, userPublicKey, pair }) {
  if (env.solanaNetwork !== 'mainnet-beta') {
    throw new JupiterSwapError(
      400,
      'NETWORK_MISMATCH',
      'Jupiter Swap API only supports Solana Mainnet. Currently running on Devnet (Mainnet transactions disabled).'
    );
  }
  if (!env.enableMainnetTx) {
    throw new JupiterSwapError(
      403,
      'MAINNET_TX_DISABLED',
      'Mainnet swap transactions are disabled until ENABLE_MAINNET_TX=true is configured.'
    );
  }
  const prepared=await prepareUnsigned({quoteResponse,userPublicKey,pair});
  const simulation=await simulatePrepared(prepared);
  if (!simulation.routeVerified || prepared.providerFailed || prepared.networkFeeLamports===null)
    throw new JupiterSwapError(400,'PREFLIGHT_FAILED','Simulation or fee verification failed. Refresh the quote.');
  const {providerFailed,...result}=prepared;
  return {...result,simulationSlot:simulation.slot};
}

export function inspectUnsigned(base64, payer) {
  try {
    if (typeof base64!=='string' || !base64.length || base64.length>1644) throw Error();
    const bytes=Buffer.from(base64,'base64');
    if (bytes.length>1232 || bytes.toString('base64')!==base64) throw Error();
    const tx=VersionedTransaction.deserialize(bytes);
    const {message,signatures}=tx;
    if (message.header.numRequiredSignatures!==1 || signatures.length!==1 || signatures[0].some(Boolean) ||
        message.staticAccountKeys[0].toBase58()!==payer || !Buffer.from(tx.serialize()).equals(bytes) ||
        !message.compiledInstructions.some(ix=>
          message.staticAccountKeys[ix.programIdIndex]?.toBase58()==='JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4')) throw Error();
    return Buffer.from(message.serialize()).toString('base64');
  } catch {
    throw new JupiterSwapError(502,'PROVIDER_ERROR','Unsigned Jupiter message or wallet mismatch.');
  }
}

async function prepareUnsigned({quoteResponse,userPublicKey,pair}) {
  checkSwapInputs(quoteResponse, userPublicKey, pair);

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12_000);
  try {
    let res;
    try {
      res = await fetch(`${env.jupiterBaseUrl}/swap`, {
        method: 'POST',
        headers: buildHeaders(),
        body: JSON.stringify({
          quoteResponse,
          userPublicKey,
          wrapAndUnwrapSol: true,
          dynamicComputeUnitLimit: true,
        }),
        signal: controller.signal,
      });
    } catch (err) {
      throw new JupiterSwapError(
        502,
        'NETWORK_ERROR',
        err instanceof Error && err.name === 'AbortError'
          ? 'Jupiter transaction preparation timed out.'
          : 'Network error reaching Jupiter swap endpoint.'
      );
    }

    const body = await res.json().catch(() => ({}));
    if (!res.ok || !body.swapTransaction) {
      const classified = classifyJupiterError(res.status, body);
      throw new JupiterSwapError(res.ok?502:res.status, classified.errorCode, classified.message);
    }

    const message=inspectUnsigned(body.swapTransaction,userPublicKey);
    if (!Number.isSafeInteger(body.lastValidBlockHeight) || body.lastValidBlockHeight<=0)
      throw new JupiterSwapError(502,'PROVIDER_ERROR','Transaction lifetime unavailable.');
    const networkFeeLamports=await estimateFee(message);
    const payer=await readMainnetPayer(userPublicKey);
    if (payer.status==='missing') throw new JupiterSwapError(400,'PAYER_MISSING',
      'This address has no mainnet account. Devnet SOL cannot pay mainnet fees.');
    if (payer.status!=='ready') throw new JupiterSwapError(400,'PAYER_UNSUPPORTED',
      'This address cannot pay fees in this swap. Select a standard mainnet wallet.');
    if (networkFeeLamports===null) throw new JupiterSwapError(502,'FEE_UNAVAILABLE','Refresh the quote to check the mainnet fee.');
    const input=quoteResponse.inputMint==='So11111111111111111111111111111111111111112'?BigInt(quoteResponse.inAmount):0n;
    if (BigInt(payer.value)<input+BigInt(networkFeeLamports)) throw new JupiterSwapError(400,'INSUFFICIENT_SOL',
      'Insufficient mainnet SOL. Allow '+networkFeeLamports/1e9+' SOL for the network fee in addition to the sell amount.');
    const priority=body.prioritizationFeeLamports;
    if (priority!=null && (!Number.isSafeInteger(priority) || priority<0 ||
        (networkFeeLamports!==null && priority>networkFeeLamports)))
      throw new JupiterSwapError(502,'PROVIDER_ERROR','Inconsistent fee data.');
    return {
      swapTransaction: body.swapTransaction,
      lastValidBlockHeight: body.lastValidBlockHeight,
      providerFailed: body.simulationError!=null,
      networkFeeLamports, prioritizationFeeLamports:priority??null,
      preparedAt: new Date().toISOString(),
    };
  } finally {
    clearTimeout(timeout);
  }
}

export async function simulateJupiterSwapTransaction(request) {
  const prepared=await prepareUnsigned(request);
  const result=await simulatePrepared(prepared);
  // Dry runs never return transaction bytes to the caller.
  return {...result,network:'mainnet-beta',preparedAt:prepared.preparedAt,
    lastValidBlockHeight:prepared.lastValidBlockHeight,
    networkFeeLamports:prepared.networkFeeLamports,
    prioritizationFeeLamports:prepared.prioritizationFeeLamports};
}

async function simulatePrepared(prepared) {
  const rpcRes = await fetch(env.solanaMainnetRpcUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'simulateTransaction',
      params: [
        prepared.swapTransaction,
        {
          encoding: 'base64',
          sigVerify: false,
          replaceRecentBlockhash: false,
          commitment: 'confirmed',
        },
      ],
    }),
    signal: AbortSignal.timeout(12_000),
  }).catch(() => { throw new JupiterSwapError(502, 'NETWORK_ERROR', 'Simulation RPC unavailable.'); });

  if (!rpcRes.ok) {
    throw new JupiterSwapError(502, 'NETWORK_ERROR', `Solana Mainnet RPC HTTP ${rpcRes.status}`);
  }
  const rpcJson = await rpcRes.json().catch(() => null);
  if (rpcJson?.error) {
    throw new JupiterSwapError(400, 'PROVIDER_ERROR', 'Simulation RPC rejected the request.');
  }

  const simValue = rpcJson?.result?.value;
  const error = simValue?.err;
  const executionError = (typeof error === 'string' && error.trim().length > 0) ||
    (error && typeof error === 'object' && !Array.isArray(error) && Object.keys(error).length > 0);
  if (error !== null && !executionError) {
    throw new JupiterSwapError(502, 'PROVIDER_ERROR', 'Simulation unverified. Incomplete RPC result.');
  }
  if (!Number.isSafeInteger(rpcJson?.result?.context?.slot) || rpcJson.result.context.slot<=0)
    throw new JupiterSwapError(502,'PROVIDER_ERROR','Simulation unverified. Missing slot.');
  if (error===null && prepared.providerFailed)
    throw new JupiterSwapError(502,'PROVIDER_ERROR','Simulation unverified. Jupiter and RPC results disagree.');
  const err = simValue.err;
  const logs = Array.isArray(simValue.logs) ? simValue.logs.slice(0, 8) : [];

  return {
    simulated: true,
    err,
    unitsConsumed: typeof simValue.unitsConsumed === 'number' ? simValue.unitsConsumed : null,
    logs,
    slot: typeof rpcJson?.result?.context?.slot === 'number' ? rpcJson.result.context.slot : null,
    routeVerified: err === null,
    simulatedAt: new Date().toISOString(),
  };
}

async function estimateFee(message) {
  const url=env.solanaMainnetRpcUrl;
  if (await rpcCall('getGenesisHash',[],url)!=='5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d')
    throw new JupiterSwapError(502,'NETWORK_MISMATCH','Mainnet RPC network mismatch.');
  try {
    const response=await rpcCall('getFeeForMessage',[message,{commitment:'confirmed'}],url);
    return Number.isSafeInteger(response?.value) && response.value > 0 ? response.value : null;
  } catch { return null; }
}
