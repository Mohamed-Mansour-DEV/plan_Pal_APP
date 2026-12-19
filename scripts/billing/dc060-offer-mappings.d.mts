export const mappingsPath: string;
export type OfferMapping = {
  platform: 'apple' | 'google'; productKey: string; targetPercent: number; territory: string; mechanism: string;
  storeProductId: string; offerRef: string; regularPriceMinor: number; offerPriceMinor: number; currency: string;
  eligibleStates: string[]; sandboxVerifiedAt: string; sandboxEvidence: string;
};
export type Readiness = { platform: string; territory: string; status: 'open' | 'blocked'; present: number; required: number; missing: string[] };
export function validateMappings(plan: unknown, file: unknown): { problems: string[]; readiness: Readiness[]; mappings: OfferMapping[] };
