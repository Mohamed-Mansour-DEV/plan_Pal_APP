/**
 * Model output schema (what the model is ALLOWED to say).
 *
 * Sent to the provider as a strict structured-output format AND re-validated
 * locally with Ajv. The model only POINTS at exact text; code verifies it and
 * builds the DC-002 Evidence (resolved dates, UTC instants, durations).
 */
import { Ajv, type ErrorObject } from "ajv";
import { SCHEMA_NAME } from "./versions.js";

const flag = {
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
  required: [
    "critical_obligation", "explicit_low_impact", "time_sensitive_consequence",
    "goal_matches", "date_mentions", "duration_mentions", "questions",
  ],
  properties: {
    critical_obligation: flag,
    explicit_low_impact: flag,
    time_sensitive_consequence: flag,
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
    duration_mentions: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["quote"],
        properties: { quote: { type: "string" } },
      },
    },
    questions: { type: "array", items: { type: "string" } },
  },
} as const;

export interface ModelFlag {
  value: "yes" | "no" | "unknown";
  quotes: string[];
  reason: string;
}

export interface ModelOutput {
  critical_obligation: ModelFlag;
  explicit_low_impact: ModelFlag;
  time_sensitive_consequence: ModelFlag;
  goal_matches: { goal_id: string; quote: string; rationale: string }[];
  date_mentions: { quote: string; kind: "deadline" | "start" | "scheduled" | "other" }[];
  duration_mentions: { quote: string }[];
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
