export const TARGET_ASSETS = [
  {
    symbol: 'SOL',
    name: 'Solana',
    assetClass: 'crypto',
    defaultId: 'solana',
    searchQuery: 'solana',
    solanaMint: 'So11111111111111111111111111111111111111112',
    decimals: 9,
    jupiterSwappable: true,
  },
  {
    symbol: 'PAXG',
    name: 'PAX Gold',
    assetClass: 'crypto_rwa',
    defaultId: 'pax-gold',
    searchQuery: 'pax-gold',
    solanaMint: null,
    // Keep both observations. Neither is an executable gold mapping.
    walletRepresentation: {
      name: 'Paxos Gold (Wormhole)',
      mint: 'C6oFsE8nXRDThzrMEQ5SxaNFGKoyyfWDDVPw37JKvPTe',
    },
    coinGeckoSolanaMint: '5GgRAEmv8ZxF2PR5hY72Qs5x1bnQ6UK2RbTPoqJ3wSwW',
    decimals: 8,
    jupiterSwappable: false,
    swapDisabledReason: 'PAXG is a global reference. Its Solana mint mapping is unresolved and swaps are disabled.',
  },
  {
    symbol: 'NVDAx',
    name: 'NVIDIA xStock',
    assetClass: 'tokenized_equity',
    issuer: 'Backed Assets (JE) Limited',
    defaultId: 'nvidia-xstock',
    searchQuery: 'nvdax',
    solanaMint: 'Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh',
    decimals: 8,
    jupiterSwappable: true,
  },
  {
    symbol: 'TSLAx',
    name: 'Tesla xStock',
    assetClass: 'tokenized_equity',
    issuer: 'Backed Assets (JE) Limited',
    defaultId: 'tesla-xstock',
    searchQuery: 'tslax',
    solanaMint: 'XsDoVfqeBukxuZHWhdvWHBhgEHjGNst4MLodqsJHzoB',
    decimals: 8,
    jupiterSwappable: true,
  },
  {
    symbol: 'USDC',
    name: 'USD Coin',
    assetClass: 'stablecoin',
    defaultId: 'usd-coin',
    searchQuery: 'usd-coin',
    solanaMint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
    decimals: 6,
    jupiterSwappable: true,
  },
];

export function findTargetById(coingeckoId) {
  return TARGET_ASSETS.find((a) => a.defaultId === coingeckoId) || null;
}

export function findTargetBySymbol(symbol) {
  return TARGET_ASSETS.find((a) => a.symbol.toLowerCase() === String(symbol || '').toLowerCase()) || null;
}

// These are registry observations, never a live pool or route check.
export function marketEvidence(id, symbol, price, listed = true) {
  const target = findTargetById(id);
  const matches = target && target.symbol.toLowerCase() === String(symbol).toLowerCase();
  const conflict = Boolean(target && (!matches || target.walletRepresentation));
  const mint = matches && !conflict ? target.solanaMint : null;
  return {
    listed,
    identity: conflict ? 'conflicting' : mint ? 'registry-match' : 'unverified',
    solanaMint: mint,
    isSolanaVerified: Boolean(mint),
    priceAvailable: Number.isFinite(price) && price > 0,
    priceScope: id === 'pax-gold' ? 'global-reference' : 'coingecko-market',
    onchainMarket: 'unverified',
    quoteSupported: Boolean(mint && target.jupiterSwappable),
    routeAvailable: null,
    executionEligible: mint && target.jupiterSwappable ? null : false,
  };
}
