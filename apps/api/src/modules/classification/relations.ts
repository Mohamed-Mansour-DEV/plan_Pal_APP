/**
 * Deadline-relationship check (review finding 3).
 *
 * A date phrase is only accepted as THE TASK'S deadline when the text ties it
 * to the task as a deadline:
 *   - a deadline cue is next to it ("by Friday", "due Friday", "Friday deadline"), and
 *   - its clause does not describe a different event ("the office closes Friday").
 * Otherwise the adapter asks the user instead of guessing.
 */
import { fieldText } from "./quotes.js";
import type { Span, TaskSnapshot } from "./types.js";

const CLAUSE_BREAK = /[.;!?\n,]|\b(?:but|however|although|though|while|whereas|and then|otherwise)\b/gi;

const DEADLINE_CUE_BEFORE = /\b(?:by|due|before|until|till|til|no later than|deadline(?: is)?|due date(?: is)?)\s*(?:on|the)?\s*$/i;
const DEADLINE_CUE_INSIDE = /^(?:by|due|before|until|till|til|no later than)\b/i;
const DEADLINE_CUE_AFTER = /^\s*(?:deadline|at the latest|latest)\b/i;

/**
 * A third-person / passive verb means the clause has its own subject doing
 * something else ("the office closes Friday"). This wins even over a cue.
 * Imperative forms ("close", "start") are task verbs and are NOT listed.
 */
const OTHER_EVENT_VERB = /\b(?:closes|closed|opens|opened|starts|started|begins|began|ends|ended|arrives|arrived|leaves|departs|lands|returns|happens|takes place|is held|(?:is|are|will be) (?:closing|opening|starting|ending|leaving|arriving|returning|closed|open))\b/i;

/**
 * An event noun ties the date to that event unless a deadline cue says
 * otherwise: "slides for the meeting on Friday" (ask) vs "slides for the meeting by Friday" (deadline).
 */
const OTHER_EVENT_NOUN = /\b(?:holidays?|birthday|party|wedding|meeting|conference|flight|trip|vacation|exam|appointment|interview|event|launch|release)\b/i;

export interface Clause { start: number; end: number; text: string }

/** The clause (between commas, sentence ends or contrast words) that contains the span. */
export function clauseAround(text: string, start: number, end: number): Clause {
  let cStart = 0;
  let cEnd = text.length;
  for (const m of text.matchAll(CLAUSE_BREAK)) {
    const at = m.index!;
    if (at + m[0].length <= start) cStart = at + m[0].length;
    else if (at >= end) {
      cEnd = at;
      break;
    }
  }
  return { start: cStart, end: cEnd, text: text.slice(cStart, cEnd).trim() };
}

export type DeadlineRelation =
  | { kind: "task_deadline" }
  | { kind: "other_event"; clause: string }
  | { kind: "no_deadline_cue" };

export function deadlineRelation(task: TaskSnapshot, span: Span): DeadlineRelation {
  const text = fieldText(task, span.field);
  const clause = clauseAround(text, span.start, span.end);
  const before = text.slice(clause.start, span.start);
  const after = text.slice(span.end, clause.end);

  const clauseWithoutDate = `${before} ${after}`;
  const cue = DEADLINE_CUE_BEFORE.test(before) || DEADLINE_CUE_INSIDE.test(span.text.trim()) || DEADLINE_CUE_AFTER.test(after);

  // Another subject doing something on that date wins over a cue: "the office closes by Friday".
  if (OTHER_EVENT_VERB.test(clauseWithoutDate)) return { kind: "other_event", clause: clause.text };
  if (cue) return { kind: "task_deadline" };
  if (OTHER_EVENT_NOUN.test(clauseWithoutDate)) return { kind: "other_event", clause: clause.text };
  return { kind: "no_deadline_cue" };
}
