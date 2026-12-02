/**
 * Model output schema (what the model is ALLOWED to say).
 *
 * This single JSON Schema is both:
 *   1. sent to the provider as a strict structured-output format, and
 *   2. re-validated locally with Ajv (never trust provider-side enforcement alone).
 *
 * Strict-mode rules followed: every object has additionalProperties:false and
 * lists all properties in `required`. Size limits are enforced in verify.ts,
 * not here, to stay inside the keyword subset strict mode supports.
 *
 * Design rule: the model never outputs a resolved date, a quadrant, or offsets.
 * It only POINTS at exact text; code verifies and resolves everything.
 */
import { Ajv, type ErrorObject } from "ajv";
import { SCHEMA_NAME } from "./versions.js";

const signal = {
  type: "object",
  additionalProperties: false,
  required: ["value", "quotes", "reason"],
  properties: {
    value: { type: "string", enum: ["yes", "no", "unknown"] },
    quotes: { type: "array", items: { type: "string" } },
    reason: { type: "string" },
  },
} as const;

export const MODEL_OUTPUT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["importance", "urgency", "goal_matches", "date_mentions", "questions"],
  properties: {
    importance: signal,
    urgency: signal,
    goal_matches: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["goal_id", "quote", "rationale"],
        properties: {
          goal_id: { type: "string" },
          quote: { type: "string" },
          rationale: { type: "string" },
        },
      },
    },
    date_mentions: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["quote", "kind"],
        properties: {
          quote: { type: "string" },
          kind: { type: "string", enum: ["deadline", "start", "scheduled", "other"] },
        },
      },
    },
    questions: { type: "array", items: { type: "string" } },
  },
} as const;

export interface ModelSignal {
  value: "yes" | "no" | "unknown";
  quotes: string[];
  reason: string;
}

export interface ModelOutput {
  importance: ModelSignal;
  urgency: ModelSignal;
  goal_matches: { goal_id: string; quote: string; rationale: string }[];
  date_mentions: { quote: string; kind: "deadline" | "start" | "scheduled" | "other" }[];
  questions: string[];
}

/** The `text.format` block for the Responses API. */
export const RESPONSE_FORMAT = {
  type: "json_schema" as const,
  name: SCHEMA_NAME,
  strict: true,
  schema: MODEL_OUTPUT_SCHEMA as unknown as Record<string, unknown>,
};

const ajv = new Ajv({ allErrors: true, strict: true });
const validate = ajv.compile<ModelOutput>(MODEL_OUTPUT_SCHEMA);

export type ParseResult = { ok: true; value: ModelOutput } | { ok: false; error: string };

/** Parse raw model text and validate it against MODEL_OUTPUT_SCHEMA. */
export function parseModelOutput(raw: string): ParseResult {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch (e) {
    return { ok: false, error: `invalid JSON: ${(e as Error).message}` };
  }
  if (!validate(data)) {
    const msg = (validate.errors ?? [])
      .slice(0, 5)
      .map((er: ErrorObject) => `${er.instancePath || "/"} ${er.message}`)
      .join("; ");
    return { ok: false, error: `schema violation: ${msg}` };
  }
  return { ok: true, value: data as ModelOutput };
}
