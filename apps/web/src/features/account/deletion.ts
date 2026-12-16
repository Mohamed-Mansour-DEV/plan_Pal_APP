/**
 * DC-040 account deletion client. The public calls carry no account session:
 * the request is answered the same for every email, confirmation needs the
 * single-use emailed token, and the receipt needs its own receipt-scoped token.
 */
export type DeletionReceipt = { receipt_id: string; state: 'requested' | 'processing' | 'completed'; requested_at: string; completed_at: string | null };
export type DeletionOutcome = 'completed' | 'processing';
export type PublicResult<T> = { ok: true; value: T } | { ok: false; reason: 'invalid' | 'limited' | 'unavailable' | 'used' };

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isReceipt(value: unknown): value is DeletionReceipt {
  if (!value || typeof value !== 'object') return false;
  const receipt = value as Record<string, unknown>;
  return typeof receipt.receipt_id === 'string' && uuid.test(receipt.receipt_id) &&
    ['requested', 'processing', 'completed'].includes(String(receipt.state)) &&
    typeof receipt.requested_at === 'string' && (receipt.completed_at === null || typeof receipt.completed_at === 'string');
}

/** Reads `token` from a `#token=...` fragment. Fragments never reach servers or logs. */
export function fragmentToken(hash: string) {
  const token = new URLSearchParams(hash.replace(/^#/, '')).get('token');
  return token && token.length <= 4096 ? token : null;
}

/** Same key for the same emailed token, so a retried confirmation replays instead of failing. */
export function confirmationKey(storage: Pick<Storage, 'getItem' | 'setItem'>, token: string, create = () => crypto.randomUUID()) {
  const name = `planpal.deletion-key.${token.slice(0, 16)}`;
  try {
    const saved = storage.getItem(name);
    if (saved && /^[A-Za-z0-9._:-]{1,200}$/.test(saved)) return saved;
    const key = create();
    storage.setItem(name, key);
    return key;
  } catch { return create(); }
}

function failure(status: number): PublicResult<never> {
  if (status === 429) return { ok: false, reason: 'limited' };
  if (status === 409) return { ok: false, reason: 'used' };
  if (status === 404 || status === 401 || status === 422) return { ok: false, reason: 'invalid' };
  return { ok: false, reason: 'unavailable' };
}

async function call<T>(path: string, init: RequestInit, read: (body: unknown) => T | null): Promise<PublicResult<T>> {
  let response: Response;
  try { response = await fetch(path, { ...init, cache: 'no-store', redirect: 'error', credentials: 'omit' }); }
  catch { return { ok: false, reason: 'unavailable' }; }
  if (!response.ok) return failure(response.status);
  const value = read(await response.json().catch(() => null));
  return value === null ? { ok: false, reason: 'unavailable' } : { ok: true, value };
}

const json = (body: unknown): RequestInit => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

export const requestPublicDeletion = (email: string) =>
  call('/api/v1/account/deletion-requests', json({ email: email.trim() }), () => true as const);

export const confirmPublicDeletion = (token: string, idempotencyKey: string) =>
  call('/api/v1/account/deletion-requests/verify', json({ verification_token: token, idempotency_key: idempotencyKey }), body => isReceipt(body) ? body : null);

export function readDeletionReceipt(receiptId: string, token: string) {
  if (!uuid.test(receiptId)) return Promise.resolve<PublicResult<DeletionReceipt>>({ ok: false, reason: 'invalid' });
  return call(`/api/v1/account/deletion-requests/${receiptId.toLowerCase()}`, { headers: { Authorization: `Bearer ${token}` } },
    body => isReceipt(body) ? body : null);
}

export const receiptStateText: Record<DeletionReceipt['state'], string> = {
  requested: 'Waiting for confirmation. Nothing has been deleted yet.',
  processing: 'Deletion is in progress. Your account can no longer be used.',
  completed: 'Your account and its data have been deleted.',
};
