/**
 * DC-010: WHEN does a verified time-sensitive consequence happen?
 *
 * Review of PR #14 (round 2): a date counts as the consequence's time only when
 * it belongs to the consequence itself, never because it is merely nearby.
 *
 *  - Dates are found deterministically in the consequence's OWN clause (DC-009's
 *    `clauseAround`: commas, sentence ends and contrast words split clauses), so
 *    "late fee tomorrow" is found even when the provider did not list "tomorrow"
 *    as a separate date mention.
 *  - A date in another clause is never tied to the consequence:
 *    "The office closes tomorrow, and ... to avoid a late fee" -> no time for the fee.
 *  - Inside the clause, each date belongs to the event of its own PART
 *    (split at and / or / but / so / because / whereas / while / then; temporal
 *    words such as after / before / until are not connectors, so "late fee
 *    after December 18" stays one event):
 *    "I received the invoice today and a late fee applies on December 18"
 *    -> the fee happens on December 18; "today" is when the invoice arrived.
 *    One construction is unambiguous and tied across parts: "<do it> by Friday
 *    OR <consequence>" -> the consequence happens when that deadline is missed.
 *    Any other date outside the consequence's part is not tied; if no date is
 *    tied, the consequence's timing stays unknown and the user is asked.
 *  - A date whose clause describes another subject's event ("the office closes
 *    tomorrow") is not the consequence's time, even if that clause was quoted.
 *  - An ambiguous date in the consequence clause ("late fee after 03/04") is
 *    returned as a question: the timing is unresolved, so urgency stays pending.
 *
 * Every date is resolved by DC-009's `resolveDatePhrase` (same rules, same
 * timezone, never a guess).
 */
import { localToUtc, resolveDatePhrase, type DateOrder } from "./dates.js";
import { fieldText } from "./quotes.js";
import { clauseAround, deadlineRelation, describesOtherEvent, isEventVerbPhrase } from "./relations.js";
import type { EvidenceTrace, Span, TaskSnapshot } from "./types.js";

const WEEKDAY = "monday|tuesday|wednesday|thursday|friday|saturday|sunday";
const MONTH = "january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept|sep|oct|nov|dec";
const COUNT = "\\d{1,3}|a|an|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve";
const TIME = String.raw`(?:\s+(?:at\s+)?(?:\d{1,2}(?::\d{2})?\s*(?:am|pm)|\d{1,2}:\d{2}|noon))?`;

/** Date phrases in the grammar `resolveDatePhrase` understands (full weekday/month names only). */
const DATE_PHRASE = new RegExp(
  String.raw`\b(?:` +
    [
      String.raw`today|tonight|eod|end of (?:the )?day|this (?:morning|afternoon|evening)`,
      String.raw`(?:the )?day after tomorrow`,
      String.raw`tomorrow(?: (?:morning|afternoon|evening|night))?|tmrw`,
      String.raw`in (?:${COUNT}) (?:days?|weeks?|months?)`,
      String.raw`end of (?:the |this |next )?month`,
      String.raw`(?:this coming |this |coming |next )?(?:${WEEKDAY})`,
      String.raw`\d{4}-\d{1,2}-\d{1,2}`,
      String.raw`\d{1,2}/\d{1,2}(?:/\d{2,4})?`,
      String.raw`\d{1,2}[.-]\d{1,2}[.-]\d{2,4}`,
      String.raw`(?:${MONTH})\.? \d{1,2}(?:st|nd|rd|th)?(?:,? \d{4})?`,
      String.raw`(?:the )?\d{1,2}(?:st|nd|rd|th)? (?:of )?(?:${MONTH})\.?(?:,? \d{4})?`,
      String.raw`the \d{1,2}(?:st|nd|rd|th)`,
    ].join("|") +
    String.raw`)${TIME}(?!\w)`,
  "gi",
);

export interface ConsequenceTiming {
  /** UTC instants at which the consequence happens (earliest first). */
  times: string[];
  /** Dates in the consequence clause that could not be resolved: timing is unresolved. */
  questions: string[];
}

interface Found { start: number; end: number; text: string }

/** Words that join two separate events inside one clause. Temporal prepositions (after, before, until) are NOT here. */
const CONNECTOR = /\b(?:and|or|but|so|because|whereas|while|then)\b/gi;

interface Part { start: number; end: number; connectorBefore: string | null }

/** Splits [from, to) of `text` into parts at connectors. */
function partsOf(text: string, from: number, to: number): Part[] {
  const parts: Part[] = [];
  let start = from;
  let connectorBefore: string | null = null;
  for (const m of text.slice(from, to).matchAll(CONNECTOR)) {
    const at = from + m.index!;
    parts.push({ start, end: at, connectorBefore });
    start = at + m[0].length;
    connectorBefore = m[0].toLowerCase();
  }
  parts.push({ start, end: to, connectorBefore });
  return parts;
}

const partIndex = (parts: Part[], pos: number) => parts.findIndex((p) => pos >= p.start && pos < p.end + 1);

const blank = (text: string, from: number, to: number) => text.slice(0, from) + " ".repeat(Math.max(0, to - from)) + text.slice(to);

export function consequenceTiming(
  task: TaskSnapshot,
  trace: EvidenceTrace,
  now: Date,
  timezone: string,
  dateOrder?: DateOrder,
): ConsequenceTiming {
  const flag = trace.flags.time_sensitive_consequence;
  if (flag.value !== true) return { times: [], questions: [] };

  const times = new Set<string>();
  const questions = new Set<string>();
  const seen = new Set<string>();

  for (const span of flag.evidence) {
    const text = fieldText(task, span.field);
    const clause = clauseAround(text, span.start, span.end);

    // Dates written in the consequence's own clause (deterministic scan) ...
    const found: Found[] = [];
    for (const m of text.slice(clause.start, clause.end).matchAll(DATE_PHRASE)) {
      const start = clause.start + m.index!;
      found.push({ start, end: start + m[0].length, text: m[0] });
    }
    // ... plus any provider date mention that lies inside that clause.
    for (const d of [...(trace.deadline ? [trace.deadline] : []), ...trace.otherDates]) {
      const e: Span = d.evidence;
      if (e.field === span.field && e.start >= clause.start && e.end <= clause.end) found.push({ start: e.start, end: e.end, text: e.text });
    }

    const parts = partsOf(text, clause.start, clause.end);
    const firstPart = partIndex(parts, span.start);
    const lastPart = partIndex(parts, Math.max(span.start, span.end - 1));

    for (const date of found) {
      const key = `${span.field}:${date.start}:${date.end}`;
      if (seen.has(key)) continue;

      const datePart = partIndex(parts, date.start);
      const samePart = datePart >= firstPart && datePart <= lastPart;
      // "<do it> by Friday OR <consequence>": the consequence happens when that deadline is missed.
      const deadlineOrConsequence = datePart === firstPart - 1 && parts[firstPart]!.connectorBefore === "or" &&
        deadlineRelation(task, { field: span.field, start: date.start, end: date.end, text: date.text }).kind === "task_deadline";
      if (!samePart && !deadlineOrConsequence) continue; // describes another event in this clause
      seen.add(key);

      if (samePart) {
        // Is the date about the consequence, or about another subject's event in the same part?
        // The consequence quote itself is removed first ("a late fee applies tomorrow" is the fee),
        // unless the quote is itself an event verb ("the office CLOSES tomorrow").
        const part = { start: parts[Math.min(datePart, firstPart)]!.start, end: parts[Math.max(datePart, lastPart)]!.end };
        let rest = blank(text, date.start, date.end);
        if (!isEventVerbPhrase(span.text)) rest = blank(rest, span.start, span.end);
        if (describesOtherEvent(rest.slice(part.start, part.end))) continue;
      }

      const res = resolveDatePhrase(date.text, now, timezone, dateOrder);
      if (res.kind === "question") questions.add(res.question);
      else times.add(localToUtc(res.date, res.time, timezone));
    }
  }
  return {
    times: [...times].sort((a, b) => Date.parse(a) - Date.parse(b)),
    questions: [...questions],
  };
}
