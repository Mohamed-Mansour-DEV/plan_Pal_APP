/**
 * Section 4.4 Urgency decision, independent of importance.
 *
 *  1. A user-locked urgency override takes precedence, with a visible warning
 *     if it conflicts with an approaching deadline.
 *  2. A confirmed deadline at/before now, or within the configured window
 *     (default 48h), makes urgency true.
 *  3. A later deadline also makes urgency true when the available, unreserved
 *     minutes before it are <= the known duration (capacity warning).
 *  4. A validated time-sensitive consequence requiring action within the
 *     window makes urgency true.
 *  5. If the user confirms no deadline / no time-sensitive consequence,
 *     urgency is false.
 *  6. Missing or ambiguous timing => unknown + a specific question.
 *     A deadline is never invented.
 *
 * Contradictions (e.g. "no rush" but due tomorrow; task due date on a
 * different day from the date in the text) are never resolved silently: they
 * become questions. The same day with different times ("due 17:00" and
 * "by tomorrow" = 23:59) is not a contradiction: the earlier time is used.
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
  const windowMs = config.urgency_window_hours * 3_600_000;
  const windowText = `${config.urgency_window_hours} hours`;

  // --- deadline resolution: user field and text evidence must agree ---------
  // Different local days -> ask. Same local day -> the earlier time (never a later one).
  const fieldDeadline = task.due_at;
  const textDeadline = evidence?.deadline_candidate ?? null;
  const deadlinesConflict =
    fieldDeadline !== null && textDeadline !== null && localDate(fieldDeadline, timezone) !== localDate(textDeadline, timezone);
  const textIsEarlier = fieldDeadline !== null && textDeadline !== null && Date.parse(textDeadline) < Date.parse(fieldDeadline);
  const effective = deadlinesConflict ? null : textIsEarlier ? textDeadline : (fieldDeadline ?? textDeadline);
  const deadlineRef = fieldDeadline !== null && !textIsEarlier ? "task.due_at" : "evidence.deadline_candidate";

  const result = (decision: DimensionDecision, capacity: CapacityCheck | null = null): UrgencyOutcome => ({
    decision, capacity, effective_deadline: effective,
  });

  // --- Rule 1: user lock -------------------------------------------------------
  if (locks.urgent_lock && locks.urgent !== null) {
    const approaching = effective !== null && Date.parse(effective) - now.getTime() <= windowMs;
    const warn = locks.urgent === false && approaching;
    return result({
      value: locks.urgent,
      reasons: warn ? ["urgency.locked", "urgency.lock_conflicts_deadline"] : ["urgency.locked"],
      explanation:
        `You set this task as ${locks.urgent ? "urgent" : "not urgent"} and locked that choice.` +
        (warn ? ` Warning: it is due ${formatInstant(effective!, timezone)}, within ${windowText}.` : ""),
      evidence_refs: warn ? ["classification.urgent_lock", deadlineRef] : ["classification.urgent_lock"],
      questions: [],
    });
  }

  if (deadlinesConflict) {
    return result({
      value: null,
      reasons: ["urgency.deadline_conflict"],
      explanation: `Urgency is unclear: the task is due ${formatInstant(fieldDeadline!, timezone)}, but its description says ${formatInstant(textDeadline!, timezone)}.`,
      evidence_refs: ["task.due_at", "evidence.deadline_candidate"],
      questions: [Q_DEADLINE_CONFLICT],
    });
  }

  const tsc = evidence?.time_sensitive_consequence;
  const statedNoPressure = tsc?.value === false && tsc.evidence !== null; // e.g. "no rush", "whenever"
  const confirmedNoPressure = confirmations.no_deadline && confirmations.no_time_sensitive_consequence;

  // --- With a deadline -----------------------------------------------------------
  if (effective !== null) {
    const due = Date.parse(effective);
    const dueText = formatInstant(effective, timezone);

    if (confirmations.no_deadline) {
      return result({
        value: null,
        reasons: ["urgency.conflict"],
        explanation: `Urgency is unclear: you confirmed there is no deadline, but the task is due ${dueText}.`,
        evidence_refs: [deadlineRef, "confirmations.no_deadline"],
        questions: [Q_PRESSURE_CONFLICT],
      });
    }

    // Rule 2: overdue or within the window.
    if (due - now.getTime() <= windowMs) {
      if (statedNoPressure) {
        return result({
          value: null,
          reasons: ["urgency.conflict"],
          explanation: `Urgency is unclear: the task says there is no time pressure, but it is due ${dueText}.`,
          evidence_refs: [deadlineRef, "evidence.time_sensitive_consequence"],
          questions: [Q_PRESSURE_CONFLICT],
        });
      }
      const overdue = due <= now.getTime();
      const reasons = [overdue ? "urgency.deadline_passed" : "urgency.deadline_within_window"];
      const refs = [deadlineRef];
      if (tsc?.value === true) {
        reasons.push("urgency.time_sensitive_consequence");
        refs.push("evidence.time_sensitive_consequence");
      }
      return result({
        value: true,
        reasons,
        explanation: overdue ? `Urgent: the deadline ${dueText} has passed.` : `Urgent: due ${dueText}, within ${windowText}.`,
        evidence_refs: refs,
        questions: [],
      });
    }

    // Rule 3: later deadline -> capacity check against saved availability and blocks.
    if (input.availability === null) {
      return result({
        value: null,
        reasons: ["urgency.capacity_unknown"],
        explanation: `Urgency is unknown: the task is due ${dueText}, but your available time could not be checked.`,
        evidence_refs: [deadlineRef],
        questions: [Q_AVAILABILITY],
      });
    }
    const available = availableMinutes(input.availability.intervals, input.reserved_blocks, now, new Date(due), task.id);
    const duration = task.duration_minutes ?? evidence?.duration_candidate_minutes ?? null;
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

    if (insufficient === true) {
      return result({
        value: true,
        reasons: ["urgency.capacity_warning"],
        explanation:
          `Urgent: due ${dueText}, but only ${available} free minutes remain before it` +
          (duration !== null ? ` for a ${duration}-minute task` : "") +
          ". It may not fit; this is a capacity warning, not a promise that it can be scheduled.",
        evidence_refs: duration !== null ? [deadlineRef, durationRef, availabilityRef] : [deadlineRef, availabilityRef],
        questions: [],
      }, capacity);
    }
    if (insufficient === null) {
      return result({
        value: null,
        reasons: ["urgency.duration_unknown"],
        explanation: `Urgency is unknown: due ${dueText} with ${available} free minutes before it, but the task's duration is unknown.`,
        evidence_refs: [deadlineRef, availabilityRef],
        questions: [Q_DURATION],
      }, capacity);
    }
    return result({
      value: false,
      reasons: ["urgency.deadline_beyond_window"],
      explanation: `Not urgent yet: due ${dueText}, more than ${windowText} away, with ${available} free minutes before it` +
        (duration !== null ? ` for a ${duration}-minute task.` : "."),
      evidence_refs: duration !== null ? [deadlineRef, durationRef, availabilityRef] : [deadlineRef, availabilityRef],
      questions: [],
    }, capacity);
  }

  // --- Without a deadline --------------------------------------------------------
  // Rule 4 needs to know WHEN the consequence happens; without a time it is unknown.
  if (tsc?.value === true) {
    return result({
      value: null,
      reasons: ["urgency.consequence_timing_unknown"],
      explanation: "Urgency is unknown: a time-sensitive consequence was described, but not when it happens.",
      evidence_refs: ["evidence.time_sensitive_consequence"],
      questions: [Q_CONSEQUENCE_TIMING],
    });
  }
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
      explanation: `Not urgent: you said there is no time pressure (${tsc!.evidence}).`,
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
