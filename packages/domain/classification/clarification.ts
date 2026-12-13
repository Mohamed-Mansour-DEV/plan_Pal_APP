/**
 * DC-011: what does a clarification answer mean?
 *
 * DC-002 `ClarificationAnswer.answer` is a string. The classifier is
 * deterministic and must not guess, so each open question accepts a small,
 * documented set of answers (the UI offers these as choices). Anything else is
 * rejected with a message that says what is accepted; it is never interpreted
 * by a model here.
 *
 * | Question                                   | Accepted answers                                   |
 * |--------------------------------------------|----------------------------------------------------|
 * | importance.goal_or_responsibility          | an active goal's id or exact title; "none"         |
 * | importance.consequence, importance.conflict| "important" / "not important"                      |
 * | urgency.deadline                           | a date (YYYY-MM-DD, local time, or UTC); "none"    |
 * | urgency.deadline_conflict                  | the correct date                                   |
 * | evidence.ambiguous_date/unclear_deadline/  | the task's actual deadline date; "none" (the date  |
 * |   conflicting_deadlines.N                  | in the text is not this task's deadline)           |
 * | urgency.consequence_timing,                | when the consequence happens (a date); "none"      |
 * |   evidence.consequence_date.N              |   (nothing time-sensitive)                         |
 * | urgency.duration, evidence.unclear_duration.N | minutes 15-480 ("90", "90 minutes", "2 hours")  |
 * | urgency.conflict, urgency.consequence_conflict| "urgent" / "not urgent"                         |
 *
 * A date without a time means the end of that local day (23:59:59), the same
 * rule DC-009 uses for "by Friday".
 */

export type AnswerEffect =
  | { kind: "set_goal"; goal_id: string }
  | { kind: "no_goal" }
  | { kind: "state_importance"; value: boolean }
  | { kind: "set_deadline"; due_at: string }
  /** "No deadline": nothing about this task is time-sensitive (Section 4.4 rule 5). */
  | { kind: "no_deadline" }
  /** The date found in the text is not this task's deadline. */
  | { kind: "not_a_deadline" }
  | { kind: "set_consequence_time"; at: string }
  | { kind: "no_time_sensitive_consequence" }
  | { kind: "set_duration"; minutes: number }
  | { kind: "state_urgency"; value: boolean };

export interface AnswerContext {
  timezone: string;
  goals: readonly { id: string; title: string; active: boolean }[];
}

export type AnswerResult = { ok: true; effect: AnswerEffect } | { ok: false; message: string };

const NONE = new Set(["none", "no", "no deadline", "nothing"]);
const YES_IMPORTANT = new Set(["important", "yes"]);
const NOT_IMPORTANT = new Set(["not important", "not_important", "no"]);
const YES_URGENT = new Set(["urgent", "yes"]);
const NOT_URGENT = new Set(["not urgent", "not_urgent", "no"]);

const DEADLINE_CHOICE = /^evidence\.(?:ambiguous_date|unclear_deadline|conflicting_deadlines)\.\d+$/;
const CONSEQUENCE_DATE = /^evidence\.consequence_date\.\d+$/;
const TEXT_DURATION = /^evidence\.unclear_duration\.\d+$/;

const normalize = (answer: string) => answer.trim().toLowerCase().replace(/\s+/g, " ");
const fail = (message: string): AnswerResult => ({ ok: false, message });
const ok = (effect: AnswerEffect): AnswerResult => ({ ok: true, effect });
const DATE_HELP = "a date (YYYY-MM-DD), a local date and time (YYYY-MM-DDTHH:MM) or a UTC instant";

/** Interpret one answer for one open question. Pure; the caller checks the question is open. */
export function interpretAnswer(questionId: string, answer: string, ctx: AnswerContext): AnswerResult {
  const text = normalize(answer);

  if (questionId === "importance.goal_or_responsibility") {
    if (NONE.has(text)) return ok({ kind: "no_goal" });
    const active = ctx.goals.filter((g) => g.active);
    const byId = active.find((g) => g.id.toLowerCase() === text);
    if (byId) return ok({ kind: "set_goal", goal_id: byId.id });
    const byTitle = active.filter((g) => normalize(g.title) === text);
    if (byTitle.length === 1) return ok({ kind: "set_goal", goal_id: byTitle[0]!.id });
    if (byTitle.length > 1) return fail("More than one active goal has that title; answer with the goal's id.");
    return fail('Answer with one of your active goals (id or exact title) or "none".');
  }

  if (questionId === "importance.consequence" || questionId === "importance.conflict") {
    if (YES_IMPORTANT.has(text)) return ok({ kind: "state_importance", value: true });
    if (NOT_IMPORTANT.has(text)) return ok({ kind: "state_importance", value: false });
    return fail('Answer "important" or "not important".');
  }

  if (questionId === "urgency.deadline") {
    if (NONE.has(text)) return ok({ kind: "no_deadline" });
    const at = parseDateAnswer(answer, ctx.timezone);
    return at ? ok({ kind: "set_deadline", due_at: at }) : fail(`Answer with ${DATE_HELP}, or "none".`);
  }

  if (questionId === "urgency.deadline_conflict") {
    const at = parseDateAnswer(answer, ctx.timezone);
    return at ? ok({ kind: "set_deadline", due_at: at }) : fail(`Answer with the correct deadline as ${DATE_HELP}.`);
  }

  if (DEADLINE_CHOICE.test(questionId)) {
    if (NONE.has(text) || text === "not a deadline") return ok({ kind: "not_a_deadline" });
    const at = parseDateAnswer(answer, ctx.timezone);
    return at ? ok({ kind: "set_deadline", due_at: at })
      : fail(`Answer with the task's actual deadline as ${DATE_HELP}, or "none" if that date is not its deadline.`);
  }

  if (questionId === "urgency.consequence_timing" || CONSEQUENCE_DATE.test(questionId)) {
    if (NONE.has(text)) return ok({ kind: "no_time_sensitive_consequence" });
    const at = parseDateAnswer(answer, ctx.timezone);
    return at ? ok({ kind: "set_consequence_time", at })
      : fail(`Answer with when the consequence happens as ${DATE_HELP}, or "none".`);
  }

  if (questionId === "urgency.duration" || TEXT_DURATION.test(questionId)) {
    const minutes = parseMinutes(text);
    return minutes !== null ? ok({ kind: "set_duration", minutes }) : fail("Answer with a duration between 15 and 480 minutes.");
  }

  if (questionId === "urgency.conflict" || questionId === "urgency.consequence_conflict") {
    if (YES_URGENT.has(text)) return ok({ kind: "state_urgency", value: true });
    if (NOT_URGENT.has(text)) return ok({ kind: "state_urgency", value: false });
    return fail('Answer "urgent" or "not urgent".');
  }

  if (questionId === "urgency.availability") {
    return fail("Add your available time in the planner; this question cannot be answered here.");
  }
  return fail("This question cannot be answered here.");
}

/** Minutes 15-480 from "90", "90 min", "90 minutes", "2 h", "2 hours", "1.5 hours". */
export function parseMinutes(text: string): number | null {
  const m = /^(\d{1,3}(?:\.\d+)?)\s*(m|min|mins|minute|minutes|h|hr|hrs|hour|hours)?$/.exec(text.trim().toLowerCase());
  if (!m) return null;
  const value = Number(m[1]);
  const minutes = m[2] && m[2].startsWith("h") ? value * 60 : value;
  if (!Number.isInteger(minutes) || minutes < 15 || minutes > 480) return null;
  return minutes;
}

/**
 * A date answer as a UTC instant (seconds precision):
 *   YYYY-MM-DD        -> 23:59:59 local on that day
 *   YYYY-MM-DDTHH:MM  -> that local time
 *   ...Z              -> that UTC instant
 * Returns null for anything else or an impossible calendar date (2026-02-30).
 */
export function parseDateAnswer(answer: string, timezone: string): string | null {
  const text = answer.trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (m) return localToUtc(+m[1]!, +m[2]!, +m[3]!, 23, 59, 59, timezone);
  m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})$/.exec(text);
  if (m) return localToUtc(+m[1]!, +m[2]!, +m[3]!, +m[4]!, +m[5]!, 0, timezone);
  m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,6})?Z$/.exec(text);
  if (m) {
    if (!validCalendar(+m[1]!, +m[2]!, +m[3]!, +m[4]!, +m[5]!, +m[6]!)) return null;
    return new Date(Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, +m[5]!, +m[6]!)).toISOString().replace(/\.\d{3}Z$/, "Z");
  }
  return null;
}

function validCalendar(y: number, mo: number, d: number, h: number, mi: number, s: number): boolean {
  const t = new Date(Date.UTC(y, mo - 1, d, h, mi, s));
  return t.getUTCFullYear() === y && t.getUTCMonth() === mo - 1 && t.getUTCDate() === d &&
    t.getUTCHours() === h && t.getUTCMinutes() === mi && t.getUTCSeconds() === s;
}

/** Wall-clock time in `timezone` -> UTC instant text. Handles DST by re-checking the offset. */
export function localToUtc(y: number, mo: number, d: number, h: number, mi: number, s: number, timezone: string): string | null {
  if (!validCalendar(y, mo, d, h, mi, s)) return null;
  const wall = Date.UTC(y, mo - 1, d, h, mi, s);
  const offsetAt = (instant: number) => {
    const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
    }).formatToParts(new Date(instant)).map(({ type, value }) => [type, value]));
    return Date.UTC(+p.year!, +p.month! - 1, +p.day!, +p.hour!, +p.minute!, +p.second!) - instant;
  };
  let instant = wall - offsetAt(wall);
  instant = wall - offsetAt(instant);
  return new Date(instant).toISOString().replace(/\.\d{3}Z$/, "Z");
}
