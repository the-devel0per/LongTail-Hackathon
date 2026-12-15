import type { BackendTxStatusResponse } from './backendApi';

export function classifyTransaction(signature: string, response: BackendTxStatusResponse) {
  if (response?.ok !== true || response.signature !== signature) return 'unverified';
  if (response.found === false) return 'pending';
  if (response.found !== true || response.err === undefined) return 'unverified';
  if (response.err !== null) {
    const err = response.err;
    const explicit = (typeof err === 'string' && err.trim().length > 0) ||
      (typeof err === 'object' && !Array.isArray(err) && Object.keys(err).length > 0);
    return explicit ? 'failed' : 'unverified';
  }
  const status = response.confirmationStatus;
  if (status === 'confirmed' || status === 'finalized') return status;
  return status === 'processed' ? 'pending' : 'unverified';
}

export async function pollTransaction(
  signature: string,
  read: (signature: string) => Promise<BackendTxStatusResponse>,
  attempts: number,
  current: () => boolean,
  delay = () => new Promise<void>((resolve) => setTimeout(resolve, 2000))
) {
  for (let i = 0; i < attempts && current(); i++) {
    await delay();
    if (!current()) break;
    try {
      const result = classifyTransaction(signature, await read(signature));
      if (result !== 'pending' && result !== 'unverified') return result;
    } catch {
      // A transport error cannot establish the outcome of a submitted transaction.
    }
  }
  return 'unverified';
}
