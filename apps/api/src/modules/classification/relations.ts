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

const DEADLINE_CUE_BEFORE = /\b(?:by|due|before|until|till|til|no later than|not later than|deadline(?: is)?|due date(?: is)?)\s*(?:on|the)?\s*$/i;
const DEADLINE_CUE_INSIDE = /^(?:by|due|before|until|till|til|no later than|not later than)\b/i;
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

/**
 * Another actor's obligation or plan: a subject that is not the user ("the
 * vendor", "John", "our client") followed by a modal + action verb.
 *   "The vendor must pay by Friday"  -> other actor
 *   "I must send the build by Friday" / "Send the build by Friday" -> the task
 *   "The report must be submitted by Friday" (passive, about the task's object) -> the task
 */
const MODAL = String.raw`(?:must|will|would|should|shall|can|could|may|might|has to|have to|had to|needs to|need to|is going to|are going to|was going to|plans to|plan to|wants to|want to|is supposed to|are supposed to|is expected to|are expected to|promised to|agreed to)`;
const OTHER_ACTOR_MODAL = new RegExp(String.raw`^\s*(?:please\s+)?([a-z][\w'.-]*(?:\s+[a-z][\w'.-]*){0,3})\s+${MODAL}\s+(?!be\b)[a-z]`, "i");
const FIRST_OR_SECOND_PERSON = /\b(?:i|we|you|me|us|myself|ourselves|yourself)\b/i;
const NOT_A_SUBJECT = /^(?:need|needs|have|has|must|should|will|want|plan|try|remember|make sure|don'?t|do not|please)\b/i;

/** A determiner-led subject with a third-person verb: "The vendor pays by Friday". */
const OTHER_ACTOR_3RD = /^\s*(?:the|a|an|our|their|his|her|its|this|that|my|your)\s+[a-z][\w'-]*(?:\s+[a-z][\w'-]*)?\s+(?!is\b|was\b|has\b|does\b|needs\b|goes\b)[a-z]+s\b/i;

function otherActor(before: string): boolean {
  const m = before.match(OTHER_ACTOR_MODAL);
  if (m) {
    const subject = m[1]!;
    if (!FIRST_OR_SECOND_PERSON.test(subject) && !NOT_A_SUBJECT.test(subject)) return true;
  }
  return OTHER_ACTOR_3RD.test(before);
}

/**
 * A negated action before the date: "Do not send the build by Friday".
 * The text says what must NOT happen by that date, so it is not a deadline.
 * Reminders ("don't forget / don't miss") and "not later than" are not negations.
 */
const NEGATED_ACTION = /\b(?:do not|don't|dont|does not|doesn't|did not|didn't|never|should not|shouldn't|must not|mustn't|cannot|can't|will not|won't|no need to|not)\b(?!\s+(?:forget|miss|later|after)\b)/i;

/**
 * True when the text describes another subject's event or obligation ("the office
 * closes", "the vendor must pay"). Used by DC-010 to keep such a clause's date
 * from being read as the time of the user's own consequence.
 */
export function describesOtherEvent(text: string): boolean {
  return OTHER_EVENT_VERB.test(text) || otherActor(text);
}

/** True when the phrase itself is an event verb ("closes", "ends", "is closing"). */
export function isEventVerbPhrase(text: string): boolean {
  return OTHER_EVENT_VERB.test(text);
}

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
  | { kind: "negated"; clause: string }
  | { kind: "other_event"; clause: string }
  | { kind: "no_deadline_cue" };

export function deadlineRelation(task: TaskSnapshot, span: Span): DeadlineRelation {
  const text = fieldText(task, span.field);
  const clause = clauseAround(text, span.start, span.end);
  const before = text.slice(clause.start, span.start);
  const after = text.slice(span.end, clause.end);

  const clauseWithoutDate = `${before} ${after}`;

  // "Do not send the build by Friday": the date is not a deadline for doing the task.
  if (NEGATED_ACTION.test(before.replace(/[\u2018\u2019]/g, "'"))) return { kind: "negated", clause: clause.text };

  const cue = DEADLINE_CUE_BEFORE.test(before) || DEADLINE_CUE_INSIDE.test(span.text.trim()) || DEADLINE_CUE_AFTER.test(after);

  // Another subject doing something on that date wins over a cue:
  // "the office closes by Friday", "the vendor must pay by Friday".
  if (OTHER_EVENT_VERB.test(clauseWithoutDate) || otherActor(before)) return { kind: "other_event", clause: clause.text };
  if (cue) return { kind: "task_deadline" };
  if (OTHER_EVENT_NOUN.test(clauseWithoutDate)) return { kind: "other_event", clause: clause.text };
  return { kind: "no_deadline_cue" };
}
