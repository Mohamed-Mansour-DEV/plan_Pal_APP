/**
 * DC-041: AI-sharing consent for the DC-009 adapter. Kept local and import-free so the adapter
 * module stays structurally unable to reach a database or the network by itself (AC4).
 * The production gate (modules/consent/consent.ts `databaseConsentGate`) satisfies ConsentGate.
 */
import type { AdapterResult, ClassifyInput } from "./types.js";

export interface ConsentGate {
  allowsAiSharing(ownerId: string): Promise<boolean>;
}

export const CLASSIFICATION_CONSENT_MESSAGE =
  "Automatic classification sends this task's text and your goals to our AI provider. Turn on AI processing to use it, or set the priority yourself.";

/** Same status and code as the API's 422 CONSENT_REQUIRED (DC-002 ErrorEnvelope). */
export class ConsentRequiredError extends Error {
  readonly status = 422;
  readonly code = "CONSENT_REQUIRED";
}

/** Reads the task owner's consent before every call; without it nothing is sent. */
export function withConsent(consent: ConsentGate, classify: (input: ClassifyInput) => Promise<AdapterResult>) {
  return async (input: ClassifyInput): Promise<AdapterResult> => {
    if (!(await consent.allowsAiSharing(input.task.ownerId.toLowerCase()))) throw new ConsentRequiredError(CLASSIFICATION_CONSENT_MESSAGE);
    return classify(input);
  };
}
