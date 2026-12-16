/**
 * Public surface of the DC-009 module. Server-only.
 *
 * Production wiring (DC-041: the adapter refuses owners without AI-sharing consent):
 *   const adapter = createAdapterFromEnv({ consent: databaseConsentGate(database) });
 *   const result = await adapter({ task, context, now: new Date() });   // throws 422 CONSENT_REQUIRED without consent
 */
import OpenAI from "openai";
import { classifyEvidence, DEFAULT_LIMITS, type AdapterConfig } from "./adapter.js";
import { createOpenAIProvider } from "./provider.js";
import type { AdapterResult, ClassifyInput } from "./types.js";
import { requireAiConsent, type ConsentGate } from "../consent/consent.js";

export * from "./types.js";
export { classifyEvidence, idempotencyKey, DEFAULT_LIMITS, type AdapterConfig, type AdapterDeps } from "./adapter.js";
export { createOpenAIProvider, buildResponsesParams, type EvidenceProvider, type ProviderOutcome, type ProviderRequest } from "./provider.js";
export { MODEL_OUTPUT_SCHEMA, RESPONSE_FORMAT, parseModelOutput } from "./schema.js";
export { resolveDatePhrase, localToUtc } from "./dates.js";
export { resolveDuration } from "./durations.js";
export { contextFromProfile, taskFromContract, type ContractTask, type ContractUserProfile } from "./contract.js";
export { PROMPT_VERSION, SCHEMA_VERSION } from "./versions.js";

/**
 * Reads OPENAI_API_KEY and CLASSIFIER_MODEL from the server environment.
 * There is deliberately no default model: the model is a configuration decision.
 * DC-041: every call reads the task owner's AI-sharing consent first; without it nothing is sent.
 */
export const CLASSIFICATION_CONSENT_MESSAGE =
  "Automatic classification sends this task's text and your goals to our AI provider. Turn on AI processing to use it, or set the priority yourself.";

export function withConsent(consent: ConsentGate, classify: (input: ClassifyInput) => Promise<AdapterResult>) {
  return async (input: ClassifyInput): Promise<AdapterResult> => {
    await requireAiConsent(consent, input.task.ownerId, CLASSIFICATION_CONSENT_MESSAGE);
    return classify(input);
  };
}

export function createAdapterFromEnv(options: { consent: ConsentGate }, env: NodeJS.ProcessEnv = process.env) {
  const apiKey = env.OPENAI_API_KEY;
  const model = env.CLASSIFIER_MODEL;
  if (!apiKey) throw new Error("OPENAI_API_KEY is not set");
  if (!model) throw new Error("CLASSIFIER_MODEL is not set");
  const config: AdapterConfig = {
    model,
    timeoutMs: Number(env.CLASSIFIER_TIMEOUT_MS ?? DEFAULT_LIMITS.timeoutMs),
    maxOutputTokens: Number(env.CLASSIFIER_MAX_OUTPUT_TOKENS ?? DEFAULT_LIMITS.maxOutputTokens),
    maxTaskChars: DEFAULT_LIMITS.maxTaskChars,
  };
  const provider = createOpenAIProvider(new OpenAI({ apiKey }));
  return withConsent(options.consent, (input) => classifyEvidence(input, { provider, config }));
}
