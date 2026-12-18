import { parseEntitlement, type Entitlement } from './model';
import type { PurchaseProof } from './purchases';

export type Requester = (path: string, init?: RequestInit) => Promise<unknown>;

const json = (method: string, body: unknown): RequestInit => ({
  method, headers: { Accept: 'application/json', 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});
const expect = (value: unknown): Entitlement => {
  const parsed = parseEntitlement(value);
  if (!parsed) throw new Error('Unexpected subscription response.');
  return parsed;
};

/** DC-056 endpoints. None of them sends a plan or tier: the server decides from the store alone. */
export function createSubscriptionApi(request: Requester) {
  return {
    async read(): Promise<Entitlement> {
      return expect(await request('/api/v1/entitlements', { method: 'GET', headers: { Accept: 'application/json' } }));
    },
    async verify(proof: PurchaseProof): Promise<Entitlement> {
      return expect(await request('/api/v1/entitlements/verify', json('POST', { platform: proof.platform, token: proof.token })));
    },
    async restore(proofs: readonly PurchaseProof[]): Promise<Entitlement> {
      return expect(await request('/api/v1/entitlements/restore', json('POST', { proofs: proofs.map(({ platform, token }) => ({ platform, token })) })));
    },
  };
}
export type SubscriptionApi = ReturnType<typeof createSubscriptionApi>;
