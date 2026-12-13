/**
 * Section 4.4 Urgency decision, independent of importance.
 *
 *  1. A user-locked urgency override takes precedence, with a visible warning
 *     if it conflicts with an approaching deadline or consequence.
 *  2. A confirmed deadline at/before now, or within the configured window
 *     (default 48h), makes urgency true.
 *  3. A later deadline also makes urgency true when the available, unreserved
 *     minutes before it are <= the known duration (capacity warning).
 *  4. A validated time-sensitive consequence requiring action within the
 *     window makes urgency true. Its timing is resolved INDEPENDENTLY of the
 *     task deadline: "late fee tomorrow" on a task due next week is urgent.
 *     If a consequence is described but its timing is unknown, urgency stays
 *     pending unless a deadline already makes the task urgent.
 *  5. If the user confirms no deadline / no time-sensitive consequence,
 *     urgency is false. A stated "no rush" counts only when no timing
 *     evidence contradicts it.
 *  6. Missing or ambiguous timing => unknown + a specific question.
 *     A deadline is never invented.
 *
 * Unresolved timing never produces a classification: if DC-009 could not
 * resolve a date (e.g. "03/04") or a deadline, urgency stays pending, because
 * the answer could change it. Contradictions (e.g. "no rush" but due tomorrow;
 * task due date on a different day from the date in the text) become
 * questions. The same day with different times ("due 17:00" and "by tomorrow"
 * = 23:59) is not a contradiction: the earlier time is used.
 */
import { availableMinutes } from "./capacity.js";
import type { CapacityCheck, ClarificationQuestion, DimensionDecision, PolicyInput } from "./types.js";

/** DC-002 duration bounds: a task is 15..480 minutes. */
const MIN_DURATION = 15;
const MAX_DURATION = 480;

const q = (id: string, question: string): ClarificationQuestion => ({ id, dimension: "urgency", question });
const Q_DEADLINE = q("urgency.deadline", "Is there a date by which this must be done?");
const Q_DURATION = q("urgency.duration", "How long will this take?");
const Q_AVAILABILITY = q("urgency.availability", "When are you available to work before the deadline?");
const Q_CONSEQUENCE_TIMING = q("urgency.consequence_timing", "By when do you need to act to avoid that consequence?");
const Q_DEADLINE_CONFLICT = q("urgency.deadline_conflict", "The task's due date and the date in its description differ. Which one is correct?");
const Q_PRESSURE_CONFLICT = q("urgency.conflict", "The task says there is no time pressure, but it has a close deadline. Which is right?");
const Q_CONSEQUENCE_CONFLICT = q("urgency.consequence_conflict", "You said there is no time-sensitive consequence, but the task describes one. Which is right?");

/** "Tue 8 Dec 2026, 23:59 (Europe/Istanbul)". Built from parts so it is the same on every machine. */
export function formatInstant(iso: string, timezone: string): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: timezone, weekday: "short", day: "numeric", month: "short", year: "numeric",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(new Date(iso));
  const get = (t: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("weekday")} ${get("day")} ${get("month")} ${get("year")}, ${get("hour")}:${get("minute")} (${timezone})`;
}

/** Local calendar date "YYYY-MM-DD" of an instant in the user's timezone. */
export function localDate(iso: string, timezone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" })
    .format(new Date(iso));
}

export interface UrgencyOutcome {
  decision: DimensionDecision;
  capacity: CapacityCheck | null;
  effective_deadline: string | null;
}

export function decideUrgency(input: PolicyInput): UrgencyOutcome {
  const { locks, evidence, task, confirmations, now, config, timezone } = input;
  const nowMs = now.getTime();
  const windowMs = config.urgency_window_hours * 3_600_000;
  const windowText = `${config.urgency_window_hours} hours`;
  const withinWindow = (iso: string) => Date.parse(iso) - nowMs <= windowMs;

  // --- deadline resolution: user field and text evidence must agree ---------
  // Different local days -> ask. Same local day -> the earlier time (never a later one).
  const fieldDeadline = task.due_at;
  const textDeadline = evidence?.deadline_candidate ?? null;
  const deadlinesConflict =
    fieldDeadline !== null && textDeadline !== null && localDate(fieldDeadline, timezone) !== localDate(textDeadline, timezone);
  const textIsEarlier = fieldDeadline !== null && textDeadline !== null && Date.parse(textDeadline) < Date.parse(fieldDeadline);
  const effective = deadlinesConflict ? null : textIsEarlier ? textDeadline : (fieldDeadline ?? textDeadline);
  const deadlineRef = fieldDeadline !== null && !textIsEarlier ? "task.due_at" : "evidence.deadline_candidate";

  // --- consequence timing, resolved independently of the deadline -------------
  const tsc = evidence?.time_sensitive_consequence;
  const consequenceDescribed = tsc?.value === true;
  const consequenceQuote = tsc?.evidence ? ` (${tsc.evidence})` : "";
  const consequenceAt = consequenceDescribed
    ? [...input.consequence_times].filter((t) => !Number.isNaN(Date.parse(t))).sort((a, b) => Date.parse(a) - Date.parse(b))[0] ?? null
    : null;
  const statedNoPressure = tsc?.value === false && tsc.evidence !== null; // e.g. "no rush", "whenever"
  const confirmedNoPressure = confirmations.no_deadline && confirmations.no_time_sensitive_consequence;

  const result = (decision: DimensionDecision, capacity: CapacityCheck | null = null): UrgencyOutcome => ({
    decision, capacity, effective_deadline: effective,
  });

  // --- Rule 1: user lock -------------------------------------------------------
  if (locks.urgent_lock && locks.urgent !== null) {
    const soon = [effective, consequenceAt].filter((t): t is string => t !== null && withinWindow(t));
    const warn = locks.urgent === false && soon.length > 0;
    const warnAt = soon.sort((a, b) => Date.parse(a) - Date.parse(b))[0];
    return result({
      value: locks.urgent,
      reasons: warn ? ["urgency.locked", "urgency.lock_conflicts_deadline"] : ["urgency.locked"],
      explanation:
        `You set this task as ${locks.urgent ? "urgent" : "not urgent"} and locked that choice.` +
        (warn
          ? warnAt === effective
            ? ` Warning: it is due ${formatInstant(warnAt!, timezone)}, within ${windowText}.`
            : ` Warning: the consequence you described${consequenceQuote} happens ${formatInstant(warnAt!, timezone)}, within ${windowText}.`
          : ""),
      evidence_refs: warn
        ? ["classification.urgent_lock", warnAt === effective ? deadlineRef : "evidence.consequence_time"]
        : ["classification.urgent_lock"],
      questions: [],
    });
  }

  // --- DC-011: the user's own clarification answer ("urgent" / "not urgent") -------
  const answer = confirmations.urgent;
  if (answer !== undefined && answer !== null) {
    const soon = [effective, consequenceAt].filter((t): t is string => t !== null && withinWindow(t));
    const warn = answer === false && soon.length > 0;
    const warnAt = soon.sort((a, b) => Date.parse(a) - Date.parse(b))[0];
    return result({
      value: answer,
      reasons: warn ? ["urgency.user_answer", "urgency.answer_conflicts_deadline"] : ["urgency.user_answer"],
      explanation:
        `You said this task is ${answer ? "urgent" : "not urgent"}.` +
        (warn
          ? warnAt === effective
            ? ` Warning: it is due ${formatInstant(warnAt!, timezone)}, within ${windowText}.`
            : ` Warning: the consequence you described${consequenceQuote} happens ${formatInstant(warnAt!, timezone)}, within ${windowText}.`
          : ""),
      evidence_refs: warn
        ? ["clarification.urgent", warnAt === effective ? deadlineRef : "evidence.consequence_time"]
        : ["clarification.urgent"],
      questions: [],
    });
  }

  // --- Anything unresolved that could change urgency keeps it pending ----------
  const pending: { reason: string; text: string; refs: string[]; questions: ClarificationQuestion[] }[] = [];
  if (deadlinesConflict) {
    pending.push({
      reason: "urgency.deadline_conflict",
      text: `the task is due ${formatInstant(fieldDeadline!, timezone)}, but its description says ${formatInstant(textDeadline!, timezone)}`,
      refs: ["task.due_at", "evidence.deadline_candidate"],
      questions: [Q_DEADLINE_CONFLICT],
    });
  }
  if (input.timing_questions.length > 0) {
    pending.push({
      reason: "urgency.timing_unresolved",
      text: "a date or deadline in the task could not be resolved",
      refs: ["evidence.ambiguities"],
      questions: input.timing_questions.map((x) => q(x.id, x.question)),
    });
  }
  if (effective !== null && confirmations.no_deadline) {
    pending.push({
      reason: "urgency.conflict",
      text: `you confirmed there is no deadline, but the task is due ${formatInstant(effective, timezone)}`,
      refs: [deadlineRef, "confirmations.no_deadline"],
      questions: [Q_PRESSURE_CONFLICT],
    });
  }
  if (consequenceDescribed && confirmations.no_time_sensitive_consequence) {
    pending.push({
      reason: "urgency.conflict",
      text: `you confirmed there is no time-sensitive consequence, but the task describes one${consequenceQuote}`,
      refs: ["evidence.time_sensitive_consequence", "confirmations.no_time_sensitive_consequence"],
      questions: [Q_CONSEQUENCE_CONFLICT],
    });
  }
  if (statedNoPressure && effective !== null && withinWindow(effective)) {
    pending.push({
      reason: "urgency.conflict",
      text: `the task says there is no time pressure, but it is due ${formatInstant(effective, timezone)}`,
      refs: [deadlineRef, "evidence.time_sensitive_consequence"],
      questions: [Q_PRESSURE_CONFLICT],
    });
  }
  if (pending.length > 0) {
    const questions = [...new Map(pending.flatMap((p) => p.questions).map((x) => [x.id, x])).values()];
    return result({
      value: null,
      reasons: [...new Set(pending.map((p) => p.reason))],
      explanation: `Urgency is pending: ${pending.map((p) => p.text).join("; ")}.`,
      evidence_refs: [...new Set(pending.flatMap((p) => p.refs))],
      questions,
    });
  }

  // --- Rules 2 and 4: a deadline or a consequence within the window -------------
  const deadlineSoon = effective !== null && withinWindow(effective);
  const consequenceSoon = consequenceAt !== null && withinWindow(consequenceAt);
  if (deadlineSoon || consequenceSoon) {
    const reasons: string[] = [];
    const refs: string[] = [];
    const parts: string[] = [];
    if (deadlineSoon) {
      const overdue = Date.parse(effective!) <= nowMs;
      reasons.push(overdue ? "urgency.deadline_passed" : "urgency.deadline_within_window");
      refs.push(deadlineRef);
      parts.push(overdue ? `the deadline ${formatInstant(effective!, timezone)} has passed` : `due ${formatInstant(effective!, timezone)}, within ${windowText}`);
    }
    if (consequenceDescribed) {
      reasons.push("urgency.time_sensitive_consequence");
      refs.push("evidence.time_sensitive_consequence");
    }
    if (consequenceSoon) {
      refs.push("evidence.consequence_time");
      parts.push(`the consequence you described${consequenceQuote} happens ${formatInstant(consequenceAt!, timezone)}` +
        (deadlineSoon ? "" : `, within ${windowText}`));
      if (!deadlineSoon && effective !== null) parts.push(`even though the task itself is due ${formatInstant(effective, timezone)}`);
    }
    return result({
      value: true,
      reasons,
      explanation: `Urgent: ${parts.join("; ")}.`,
      evidence_refs: refs,
      questions: [],
    });
  }

  // --- Rule 4 cannot be ruled out: a consequence with unknown timing -------------
  if (consequenceDescribed && consequenceAt === null) {
    return result({
      value: null,
      reasons: ["urgency.consequence_timing_unknown"],
      explanation: effective !== null
        ? `Urgency is pending: the task is due ${formatInstant(effective, timezone)}, but the time-sensitive consequence you described${consequenceQuote} has no date, and it could happen sooner.`
        : `Urgency is unknown: a time-sensitive consequence was described${consequenceQuote}, but not when it happens.`,
      evidence_refs: effective !== null ? [deadlineRef, "evidence.time_sensitive_consequence"] : ["evidence.time_sensitive_consequence"],
      questions: [Q_CONSEQUENCE_TIMING],
    });
  }

  // --- Rule 3: capacity before the earliest known time bound -------------------
  const boundIsDeadline = effective !== null && (consequenceAt === null || Date.parse(effective) <= Date.parse(consequenceAt));
  const bound = boundIsDeadline ? effective : consequenceAt;
  if (bound !== null) {
    const boundRef = boundIsDeadline ? deadlineRef : "evidence.consequence_time";
    const when = boundIsDeadline
      ? `due ${formatInstant(bound, timezone)}`
      : `the consequence you described${consequenceQuote} happens ${formatInstant(bound, timezone)}`;
    if (input.availability === null) {
      return result({
        value: null,
        reasons: ["urgency.capacity_unknown"],
        explanation: `Urgency is unknown: ${when}, but your available time could not be checked.`,
        evidence_refs: [boundRef],
        questions: [Q_AVAILABILITY],
      });
    }
    const available = availableMinutes(input.availability.intervals, input.reserved_blocks, now, new Date(bound), task.id);
    const duration = task.duration_minutes ?? evidence?.duration_candidate_minutes ?? null;
    const durationFromText = task.duration_minutes === null && duration !== null;
    const durationRef = task.duration_minutes !== null ? "task.duration_minutes" : "evidence.duration_candidate_minutes";
    let insufficient: boolean | null;
    if (duration !== null) insufficient = available <= duration;
    else if (available < MIN_DURATION) insufficient = true; // no valid duration could fit
    else if (available > MAX_DURATION) insufficient = false; // every valid duration fits
    else insufficient = null;

    const capacity: CapacityCheck = {
      available_minutes: available,
      duration_minutes: duration,
      availability_version: input.availability.version,
      insufficient,
    };
    const availabilityRef = `availability.v${input.availability.version}`;

    // A duration read from the text is unsafe while DC-009 still asks about the
    // duration, unless every valid duration (15..480) would give the same answer.
    const durationCouldChange = available >= MIN_DURATION && available <= MAX_DURATION;
    if (durationFromText && input.duration_questions.length > 0 && durationCouldChange) {
      return result({
        value: null,
        reasons: ["urgency.duration_unresolved"],
        explanation: `Urgency is pending: ${when} with ${available} free minutes before it, but the task's duration is unclear.`,
        evidence_refs: [boundRef, availabilityRef, "evidence.ambiguities"],
        questions: input.duration_questions.map((x) => q(x.id, x.question)),
      }, capacity);
    }

    if (insufficient === true) {
      return result({
        value: true,
        reasons: ["urgency.capacity_warning"],
        explanation:
          `Urgent: ${when}, but only ${available} free minutes remain before it` +
          (duration !== null ? ` for a ${duration}-minute task` : "") +
          ". It may not fit; this is a capacity warning, not a promise that it can be scheduled.",
        evidence_refs: duration !== null ? [boundRef, durationRef, availabilityRef] : [boundRef, availabilityRef],
        questions: [],
      }, capacity);
    }
    if (insufficient === null) {
      return result({
        value: null,
        reasons: ["urgency.duration_unknown"],
        explanation: `Urgency is unknown: ${when} with ${available} free minutes before it, but the task's duration is unknown.`,
        evidence_refs: [boundRef, availabilityRef],
        questions: [Q_DURATION],
      }, capacity);
    }
    return result({
      value: false,
      reasons: [boundIsDeadline ? "urgency.deadline_beyond_window" : "urgency.consequence_beyond_window"],
      explanation: `Not urgent yet: ${when}, more than ${windowText} away, with ${available} free minutes before it` +
        (duration !== null ? ` for a ${duration}-minute task.` : "."),
      evidence_refs: duration !== null ? [boundRef, durationRef, availabilityRef] : [boundRef, availabilityRef],
      questions: [],
    }, capacity);
  }

  // --- No deadline and no time-sensitive consequence -----------------------------
  // Rule 5.
  if (confirmedNoPressure || (confirmations.no_deadline && statedNoPressure)) {
    return result({
      value: false,
      reasons: ["urgency.no_time_pressure_confirmed"],
      explanation: "Not urgent: you confirmed there is no deadline or time-sensitive consequence.",
      evidence_refs: ["confirmations.no_deadline", "confirmations.no_time_sensitive_consequence"],
      questions: [],
    });
  }
  if (statedNoPressure) {
    return result({
      value: false,
      reasons: ["urgency.no_time_pressure_stated"],
      explanation: `Not urgent: you said there is no time pressure (${tsc!.evidence}), and no date in the task contradicts it.`,
      evidence_refs: ["evidence.time_sensitive_consequence"],
      questions: [],
    });
  }
  // Rule 6.
  return result({
    value: null,
    reasons: ["urgency.unknown"],
    explanation: "Urgency is unknown: no deadline or time-sensitive consequence was given.",
    evidence_refs: [],
    questions: [Q_DEADLINE],
  });
}
