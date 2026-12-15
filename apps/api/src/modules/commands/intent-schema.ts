/**
 * DC-021: what the model may say, and nothing more.
 *
 * The model proposes an intent and the user's words for each field. It never
 * writes, never sees task IDs, and its output is validated against this strict
 * schema before the server looks at it. Every decision that matters (which of
 * the user's tasks, which exact instant, whether to ask) is made by the server
 * in resolve.ts.
 */
import { Ajv2020 } from 'ajv/dist/2020.js';

/** Bump whenever the instructions or this schema change (recorded on every draft path, and in the evaluation). */
export const PROMPT_VERSION = 'dc021-intent-1';

export const INTENTS = ['create_task', 'edit_task', 'complete_task', 'reopen_task', 'schedule', 'reschedule', 'unschedule', 'generate_plan'] as const;
export type Intent = (typeof INTENTS)[number];

const nullableString = (maxLength: number) => ({ type: ['string', 'null'], maxLength });
/** A local calendar moment as the user said it, resolved against the reference date the server gives the model. */
const localMoment = {
  type: ['object', 'null'],
  additionalProperties: false,
  required: ['date', 'time', 'time_is_ambiguous'],
  properties: {
    date: { type: ['string', 'null'], pattern: '^\\d{4}-\\d{2}-\\d{2}$', description: 'Local date YYYY-MM-DD, or null if the user gave no date.' },
    time: { type: ['string', 'null'], pattern: '^([01]\\d|2[0-3]):[0-5]\\d$', description: '24-hour local time HH:MM, or null if the user gave no time.' },
    time_is_ambiguous: { type: 'boolean', description: 'True when AM/PM cannot be told from the words (e.g. "at 5").' },
  },
} as const;

/** Strict JSON schema (OpenAI structured outputs: every property required, no extras). */
export const INTERPRETATION_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['intent', 'unsupported_request', 'target', 'changes', 'when', 'plan', 'ambiguities'],
  properties: {
    intent: { type: ['string', 'null'], enum: [...INTENTS, null] },
    unsupported_request: { type: ['string', 'null'], enum: ['delete_task', 'other', null], description: 'Set when the user asks for something outside the supported intents.' },
    target: {
      type: 'object', additionalProperties: false, required: ['title_phrase', 'task_id'],
      properties: {
        title_phrase: nullableString(120),
        task_id: { type: ['string', 'null'], maxLength: 64, description: 'Always null unless the user typed an id.' },
      },
    },
    changes: {
      type: 'object', additionalProperties: false, required: ['title', 'notes', 'duration_minutes', 'deadline'],
      properties: {
        title: nullableString(120),
        notes: nullableString(2000),
        duration_minutes: { type: ['integer', 'null'], minimum: 1, maximum: 1440 },
        deadline: localMoment,
      },
    },
    when: localMoment,
    plan: {
      type: 'object', additionalProperties: false, required: ['range', 'include_Q3', 'include_Q4'],
      properties: {
        range: { type: ['string', 'null'], enum: ['this_week', 'next_week', 'two_weeks', null] },
        include_Q3: { type: ['boolean', 'null'] },
        include_Q4: { type: ['boolean', 'null'] },
      },
    },
    ambiguities: { type: 'array', maxItems: 3, items: { type: 'string', maxLength: 300 } },
  },
} as const;

export const RESPONSE_FORMAT = { type: 'json_schema' as const, name: 'plan_pal_command', strict: true, schema: INTERPRETATION_SCHEMA };

export interface LocalMoment { date: string | null; time: string | null; time_is_ambiguous: boolean }
export interface Interpretation {
  intent: Intent | null;
  unsupported_request: 'delete_task' | 'other' | null;
  target: { title_phrase: string | null; task_id: string | null };
  changes: { title: string | null; notes: string | null; duration_minutes: number | null; deadline: LocalMoment | null };
  when: LocalMoment | null;
  plan: { range: 'this_week' | 'next_week' | 'two_weeks' | null; include_Q3: boolean | null; include_Q4: boolean | null };
  ambiguities: string[];
}

const validate = new Ajv2020({ allErrors: false, strict: false }).compile<Interpretation>(INTERPRETATION_SCHEMA);

/** Parse model text. Anything that is not exactly the schema is rejected (never partially used). */
export function parseInterpretation(text: string): Interpretation | null {
  let value: unknown;
  try { value = JSON.parse(text); } catch { return null; }
  return validate(value) ? value : null;
}
