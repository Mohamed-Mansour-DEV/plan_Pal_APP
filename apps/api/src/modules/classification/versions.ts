/**
 * DC-009 version identifiers.
 *
 * Bump PROMPT_VERSION whenever prompt.ts changes in any way that could change
 * model output. Bump SCHEMA_VERSION whenever schema.ts (model output shape) or
 * the AdapterResult shape in types.ts changes. Both are written into every
 * result's `meta` and into the idempotency key, so stored evidence can always
 * be traced back to the exact prompt + schema that produced it.
 */
export const PROMPT_VERSION = "dc009-prompt-3" as const;
export const SCHEMA_VERSION = "dc009-schema-3" as const;

/** Schema name sent to the provider (must match ^[a-zA-Z0-9_-]+$). */
export const SCHEMA_NAME = "dc009_task_evidence_v3" as const;
