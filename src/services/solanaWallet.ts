import type { Blockhash, VersionedTransaction } from '@solana/web3.js';

export type WalletProviderId = 'phantom' | 'solflare';

interface InjectedSolanaProvider {
  isPhantom?: boolean;
  isSolflare?: boolean;
  publicKey?: { toBase58?: () => string; toString: () => string } | null;
  isConnected?: boolean;
  connect: (opts?: { onlyIfTrusted?: boolean }) => Promise<{
    publicKey?: { toBase58?: () => string; toString: () => string };
  }>;
  disconnect: () => Promise<void>;
  signTransaction: (tx: VersionedTransaction) => Promise<VersionedTransaction>;
  on?: (event: string, listener: (...args: unknown[]) => void) => void;
  off?: (event: string, listener: (...args: unknown[]) => void) => void;
  removeListener?: (event: string, listener: (...args: unknown[]) => void) => void;
}

declare global {
  interface Window {
    phantom?: { solana?: InjectedSolanaProvider };
    solflare?: InjectedSolanaProvider;
    solana?: InjectedSolanaProvider;
  }
}

export interface WalletProviderInfo {
  id: WalletProviderId;
  name: string;
  installed: boolean;
  installUrl: string;
}

export function getInjectedProvider(id: WalletProviderId): InjectedSolanaProvider | null {
  if (typeof window === 'undefined') return null;
  if (id === 'phantom') {
    if (window.phantom?.solana?.isPhantom) return window.phantom.solana;
    if (window.solana?.isPhantom) return window.solana;
    return null;
  }
  if (id === 'solflare') {
    if (window.solflare?.isSolflare || window.solflare) return window.solflare;
    return null;
  }
  return null;
}

export function detectInstalledWallets(): WalletProviderInfo[] {
  return [
    {
      id: 'phantom',
      name: 'Phantom',
      installed: Boolean(getInjectedProvider('phantom')),
      installUrl: 'https://phantom.app/',
    },
    {
      id: 'solflare',
      name: 'Solflare',
      installed: Boolean(getInjectedProvider('solflare')),
      installUrl: 'https://solflare.com/',
    },
  ];
}

export function isSolanaKey(value: string): boolean {
  // Canonical base58 byte length. Keep the transaction SDK off the dashboard load path.
  if (typeof value !== 'string' || value.length < 32 || value.length > 44) return false;
  const alphabet = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  let n = 0n;
  for (const char of value) {
    const digit = alphabet.indexOf(char);
    if (digit < 0) return false;
    n = n * 58n + BigInt(digit);
  }
  const leadingZeros = value.match(/^1*/)?.[0].length ?? 0;
  const bytes = n === 0n ? 0 : Math.ceil(n.toString(2).length / 8);
  return leadingZeros + bytes === 32;
}

export function shortenAddress(address: string): string {
  if (address.length <= 10) return address;
  return `${address.slice(0, 4)}...${address.slice(-4)}`;
}

function normalizeWalletError(err: unknown, fallback: string): Error {
  if (err && typeof err === 'object') {
    const code = (err as { code?: number }).code;
    const msg = (err as { message?: string }).message || '';
    if (code === 4001 || /reject|declin|cancel/i.test(msg)) {
      return new Error('Wallet request was rejected by user.');
    }
    if (msg) return new Error(msg);
  }
  return new Error(fallback);
}

export async function connectSolanaWallet(id: WalletProviderId): Promise<{
  address: string;
  shortAddress: string;
  providerName: string;
  providerId: WalletProviderId;
}> {
  const provider = getInjectedProvider(id);
  const label = id === 'phantom' ? 'Phantom' : 'Solflare';
  if (!provider) {
    throw new Error(`${label} wallet extension not detected. Please install ${label} to connect.`);
  }

  try {
    const res = await provider.connect();
    const pkObj = res?.publicKey || provider.publicKey;
    const address = pkObj?.toBase58 ? pkObj.toBase58() : pkObj?.toString?.() || '';
    if (!isSolanaKey(address)) {
      throw new Error(`${label} did not return a valid public key.`);
    }
    return {
      address,
      shortAddress: shortenAddress(address),
      providerName: label,
      providerId: id,
    };
  } catch (err) {
    throw normalizeWalletError(err, `Failed to connect ${label} wallet.`);
  }
}

export async function disconnectSolanaWallet(id: WalletProviderId | null): Promise<void> {
  if (!id) return;
  const provider = getInjectedProvider(id);
  if (!provider) return;
  try {
    await provider.disconnect();
  } catch {
    // ignore disconnect errors
  }
}

export function subscribeWalletEvents(
  id: WalletProviderId,
  handlers: {
    onAccountChanged: (nextAddress: string | null) => void;
    onDisconnect: () => void;
  }
): () => void {
  const provider = getInjectedProvider(id);
  if (!provider || typeof provider.on !== 'function') {
    return () => {};
  }

  const handleAccountChanged = (nextPubkey: unknown) => {
    if (!nextPubkey) {
      handlers.onAccountChanged(null);
      return;
    }
    const pk = nextPubkey as { toBase58?: () => string; toString?: () => string };
    const addr = pk.toBase58 ? pk.toBase58() : pk.toString ? pk.toString() : '';
    handlers.onAccountChanged(isSolanaKey(addr) ? addr : null);
  };

  const handleDisconnect = () => {
    handlers.onDisconnect();
  };

  provider.on('accountChanged', handleAccountChanged);
  provider.on('disconnect', handleDisconnect);

  return () => {
    const remover = provider.off?.bind(provider) || provider.removeListener?.bind(provider);
    if (remover) {
      remover('accountChanged', handleAccountChanged);
      remover('disconnect', handleDisconnect);
    }
  };
}

function base64ToUint8Array(base64: string): Uint8Array {
  const binary = window.atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function uint8ArrayToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const b of bytes) {
    binary += String.fromCharCode(b);
  }
  return window.btoa(binary);
}

export async function signJupiterSwapTransaction(
  id: WalletProviderId,
  unsignedTxBase64: string,
  expectedAddress: string
): Promise<string> {
  const provider = getInjectedProvider(id);
  const label = id === 'phantom' ? 'Phantom' : 'Solflare';
  if (!provider) {
    throw new Error(`${label} wallet is not available for signing.`);
  }
  if (!provider.isConnected && !provider.publicKey) {
    throw new Error(`${label} wallet is disconnected. Reconnect to sign.`);
  }

  try {
    const { VersionedTransaction } = await import('./transactionSdk');
    const rawBytes = base64ToUint8Array(unsignedTxBase64);
    const tx = VersionedTransaction.deserialize(rawBytes);
    const original = tx.message.serialize();
    if (provider.publicKey?.toString()!==expectedAddress ||
        tx.message.staticAccountKeys[0]?.toBase58()!==expectedAddress ||
        tx.signatures.length!==1 || tx.signatures[0]?.some(Boolean))
      throw new Error('Wallet or unsigned transaction mismatch.');
    const signedTx = await provider.signTransaction(tx);
    const signedMessage = signedTx.message.serialize();
    if (provider.publicKey?.toString()!==expectedAddress || signedMessage.length!==original.length ||
        !original.every((byte,i)=>signedMessage[i]===byte) || !signedTx.signatures[0]?.some(Boolean))
      throw new Error('Signed message or wallet changed.');
    const serialized = signedTx.serialize();
    return uint8ArrayToBase64(serialized);
  } catch (err) {
    throw normalizeWalletError(err, 'Transaction signature was cancelled or failed.');
  }
}

export async function signDevnetTestTransaction(
  id: WalletProviderId,
  address: string,
  recentBlockhash: string
): Promise<string> {
  const provider = getInjectedProvider(id);
  const label = id === 'phantom' ? 'Phantom' : 'Solflare';
  if (!provider) {
    throw new Error(`${label} wallet is not available for signing.`);
  }

  try {
    const { PublicKey, SystemProgram, TransactionMessage, VersionedTransaction } = await import('./transactionSdk');
    const pubkey = new PublicKey(address);
    const ix = SystemProgram.transfer({
      fromPubkey: pubkey,
      toPubkey: pubkey,
      lamports: 100_000, // 0.0001 SOL self-transfer on Devnet
    });
    const messageV0 = new TransactionMessage({
      payerKey: pubkey,
      recentBlockhash: recentBlockhash as Blockhash,
      instructions: [ix],
    }).compileToV0Message();
    const tx = new VersionedTransaction(messageV0);
    const signedTx = await provider.signTransaction(tx);
    return uint8ArrayToBase64(signedTx.serialize());
  } catch (err) {
    throw normalizeWalletError(err, 'Devnet test transaction signature was cancelled or failed.');
  }
}
