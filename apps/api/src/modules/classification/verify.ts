/**
 * Verification layer: model output is untrusted. Every claim must survive a
 * deterministic check against the original task text and the user's OWN goals,
 * otherwise it is dropped and recorded in `rejected`.
 *
 * Output: the DC-002 Evidence (contract) + a trace of the verified spans.
 */
import { localToUtc, resolveDatePhrase } from "./dates.js";
import { resolveDuration } from "./durations.js";
import { flagSupported } from "./flags.js";
import { fieldText, locateQuote } from "./quotes.js";
import { clauseAround, deadlineRelation } from "./relations.js";
import type { ModelFlag, ModelOutput } from "./schema.js";
import { goalSupport } from "./support.js";
import type {
  ClarifyingQuestion, ClassifyInput, ContractEvidence, ContractEvidenceFlag, DateCandidate,
  DurationTrace, EvidenceTrace, FlagName, FlagTrace, GoalMatchTrace, Rejection, Span,
} from "./types.js";

export const LIMITS = {
  quotesPerFlag: 5,
  /** DC-002 Evidence.goal_matches maxItems. */
  goalMatches: 5,
  dateMentions: 10,
  durationMentions: 5,
  modelQuestions: 2,
  questionChars: 200,
  reasonChars: 300,
  /** DC-002 limits. */
  contractReasonChars: 500,
  contractEvidenceChars: 2000,
  contractAmbiguityChars: 500,
} as const;

export interface Verified {
  evidence: ContractEvidence;
  trace: EvidenceTrace;
  questions: ClarifyingQuestion[];
  rejected: Rejection[];
}

const FLAGS: FlagName[] = ["critical_obligation", "explicit_low_impact", "time_sensitive_consequence"];

/** Plain, single-line, length-capped text. */
function cleanText(s: string, max: number): string {
  // eslint-disable-next-line no-control-regex
  const flat = s.replace(/[\u0000-\u001F\u007F]+/g, " ").replace(/[<>]/g, "").replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

function overflow<T>(items: T[], max: number, field: Rejection["field"], rejected: Rejection[]): T[] {
  if (items.length > max) rejected.push({ field, reason: "limit_exceeded", detail: `${items.length} items; kept first ${max}` });
  return items.slice(0, max);
}

function verifyFlag(field: FlagName, flag: ModelFlag, input: ClassifyInput, rejected: Rejection[]): FlagTrace {
  const claimed: boolean | null = flag.value === "yes" ? true : flag.value === "no" ? false : null;
  const reason = cleanText(flag.reason, LIMITS.reasonChars);
  if (claimed === null) return { value: null, evidence: [], reason };

  // Each quote must exist in the task AND its clause must actually signal the claimed value.
  const spans: Span[] = [];
  let found = 0;
  for (const q of overflow(flag.quotes, LIMITS.quotesPerFlag, field, rejected)) {
    const r = locateQuote(input.task, q);
    if (!r.ok) {
      rejected.push({ field, reason: r.reason, detail: q.slice(0, 120) });
      continue;
    }
    found++;
    const clause = clauseAround(fieldText(input.task, r.span.field), r.span.start, r.span.end).text;
    if (flagSupported(field, claimed, `${clause} ${r.span.text}`)) spans.push(r.span);
    else rejected.push({ field, reason: "flag_not_supported", detail: `"${r.span.text.slice(0, 120)}" does not show ${field} = ${claimed}` });
  }
  if (spans.length === 0) {
    if (found === 0 && claimed === true) {
      rejected.push({ field, reason: "unsupported_yes", detail: "'yes' without any verified quote; reported as unknown (null)" });
    }
    // Insufficient evidence => unknown, never true/false.
    return { value: null, evidence: [], reason };
  }
  return { value: claimed, evidence: spans, reason };
}

const quoteList = (spans: Span[]) => spans.map((s) => `"${s.text}" (${s.field})`).join("; ");

function toContractFlag(t: FlagTrace): ContractEvidenceFlag {
  if (t.value === null || t.evidence.length === 0) return { value: t.value, evidence: null };
  return { value: t.value, evidence: cleanText(quoteList(t.evidence), LIMITS.contractEvidenceChars) };
}

export function verifyModelOutput(out: ModelOutput, input: ClassifyInput): Verified {
  const { task, context } = input;
  const rejected: Rejection[] = [];
  const questions: ClarifyingQuestion[] = [];

  // --- evidence flags -------------------------------------------------------
  const flags = Object.fromEntries(FLAGS.map((f) => [f, verifyFlag(f, out[f], input, rejected)])) as Record<FlagName, FlagTrace>;

  // --- goals: owned AND actually supported by the quoted words ---------------
  const owned = new Map(
    (context.status === "provided" ? context.goals : []).filter((g) => g.ownerId === task.ownerId).map((g) => [g.id, g]),
  );
  const goalMatches: GoalMatchTrace[] = [];
  const seenGoals = new Set<string>();
  for (const gm of out.goal_matches) {
    if (owned.size === 0) {
      rejected.push({ field: "goal_matches", reason: "no_context", detail: `goal_id=${gm.goal_id.slice(0, 64)}` });
      continue;
    }
    if (!owned.has(gm.goal_id)) {
      rejected.push({ field: "goal_matches", reason: "goal_not_owned", detail: `goal_id=${gm.goal_id.slice(0, 64)}` });
      continue;
    }
    if (seenGoals.has(gm.goal_id)) {
      rejected.push({ field: "goal_matches", reason: "duplicate", detail: `goal_id=${gm.goal_id}` });
      continue;
    }
    const r = locateQuote(task, gm.quote);
    if (!r.ok) {
      rejected.push({ field: "goal_matches", reason: r.reason, detail: `goal_id=${gm.goal_id} quote=${gm.quote.slice(0, 120)}` });
      continue;
    }
    const clause = clauseAround(fieldText(task, r.span.field), r.span.start, r.span.end).text;
    const support = goalSupport(r.span.text, owned.get(gm.goal_id)!, clause);
    if (!support.supported) {
      rejected.push({
        field: "goal_matches",
        reason: support.reason === "contradicted" ? "goal_contradicted" : "goal_not_supported",
        detail:
          support.reason === "contradicted"
            ? `goal_id=${gm.goal_id} clause "${clause.slice(0, 120)}" works against the goal`
            : `goal_id=${gm.goal_id} quote "${r.span.text.slice(0, 120)}" shares too little with the goal (shared: ${support.shared.join(", ") || "none"})`,
      });
      continue;
    }
    if (goalMatches.length >= LIMITS.goalMatches) {
      rejected.push({ field: "goal_matches", reason: "limit_exceeded", detail: `goal_id=${gm.goal_id}; contract allows ${LIMITS.goalMatches}` });
      continue;
    }
    seenGoals.add(gm.goal_id);
    goalMatches.push({ goalId: gm.goal_id, evidence: r.span, rationale: cleanText(gm.rationale, LIMITS.reasonChars) });
  }

  // --- dates: resolved in code; a deadline must be tied to THIS task ---------
  const otherDates: DateCandidate[] = [];
  const deadlines: DateCandidate[] = [];
  const otherEventQuestions: ClarifyingQuestion[] = [];
  const seenSpans = new Set<string>();
  for (const dm of overflow(out.date_mentions, LIMITS.dateMentions, "date_mentions", rejected)) {
    const r = locateQuote(task, dm.quote);
    if (!r.ok) {
      rejected.push({ field: "date_mentions", reason: r.reason, detail: dm.quote.slice(0, 120) });
      continue;
    }
    const key = `${r.span.field}:${r.span.start}:${r.span.end}`;
    if (seenSpans.has(key)) {
      rejected.push({ field: "date_mentions", reason: "duplicate", detail: dm.quote.slice(0, 120) });
      continue;
    }
    seenSpans.add(key);

    const res = resolveDatePhrase(r.span.text, input.now, context.timezone, context.dateOrder);
    if (res.kind === "question") {
      questions.push({ kind: "ambiguous_date", text: cleanText(res.question, LIMITS.questionChars), evidence: r.span });
      continue;
    }
    const candidate: DateCandidate = {
      kind: dm.kind, evidence: r.span, date: res.date, time: res.time, timezone: context.timezone,
      utc: localToUtc(res.date, res.time, context.timezone),
    };
    if (dm.kind !== "deadline") {
      otherDates.push(candidate);
      continue;
    }
    const rel = deadlineRelation(task, r.span);
    if (rel.kind === "task_deadline") {
      deadlines.push(candidate);
    } else if (rel.kind === "other_event") {
      // Someone else's date. Kept as context; only asked about if the task's own deadline stays unclear.
      otherDates.push({ ...candidate, kind: "other" });
      otherEventQuestions.push({
        kind: "unclear_deadline",
        text: cleanText(`"${r.span.text}" seems to belong to something else ("${rel.clause}"). What is the deadline for this task?`, LIMITS.questionChars),
        evidence: r.span,
      });
    } else if (rel.kind === "negated") {
      // The text says NOT to do it by that date: never a deadline; ask what the deadline is.
      otherDates.push({ ...candidate, kind: "other" });
      questions.push({
        kind: "unclear_deadline",
        text: cleanText(`The task says not to do something "${r.span.text}" ("${rel.clause}"). Does this task have a deadline?`, LIMITS.questionChars),
        evidence: r.span,
      });
    } else {
      otherDates.push({ ...candidate, kind: "other" });
      questions.push({
        kind: "unclear_deadline",
        text: cleanText(`Is "${r.span.text}" the deadline for this task?`, LIMITS.questionChars),
        evidence: r.span,
      });
    }
  }
  let deadline: DateCandidate | null = null;
  const distinct = new Set(deadlines.map((d) => d.utc));
  if (distinct.size === 1) deadline = deadlines[0]!;
  else if (distinct.size > 1) {
    otherDates.push(...deadlines.map((d) => ({ ...d, kind: "other" as const })));
    questions.push({
      kind: "conflicting_deadlines",
      text: cleanText(`This task mentions more than one deadline (${deadlines.map((d) => `"${d.evidence.text}"`).join(", ")}). Which one applies?`, LIMITS.questionChars),
      evidence: deadlines[0]!.evidence,
    });
  }
  // Another actor's / event's date only needs a question when the task has no clear deadline of its own.
  if (deadline === null) questions.push(...otherEventQuestions);

  // --- duration: parsed in code; must fit DC-002's 15..480 -------------------
  const durations: DurationTrace[] = [];
  for (const dm of overflow(out.duration_mentions, LIMITS.durationMentions, "duration_mentions", rejected)) {
    const r = locateQuote(task, dm.quote);
    if (!r.ok) {
      rejected.push({ field: "duration_mentions", reason: r.reason, detail: dm.quote.slice(0, 120) });
      continue;
    }
    const res = resolveDuration(r.span.text);
    if (res.kind === "question") questions.push({ kind: "unclear_duration", text: cleanText(res.question, LIMITS.questionChars), evidence: r.span });
    else durations.push({ minutes: res.minutes, evidence: r.span });
  }
  let duration: DurationTrace | null = null;
  const distinctDurations = new Set(durations.map((d) => d.minutes));
  if (distinctDurations.size === 1) duration = durations[0]!;
  else if (distinctDurations.size > 1) {
    questions.push({
      kind: "unclear_duration",
      text: cleanText(`The task mentions different durations (${durations.map((d) => `"${d.evidence.text}"`).join(", ")}). How long will it take?`, LIMITS.questionChars),
      evidence: durations[0]!.evidence,
    });
  }

  // --- model questions: plain text only, capped ------------------------------
  for (const q of overflow(out.questions, LIMITS.modelQuestions, "questions", rejected)) {
    const text = cleanText(q, LIMITS.questionChars);
    if (text.length >= 3) questions.push({ kind: "model_question", text, evidence: null });
  }

  const trace: EvidenceTrace = { goalMatches, flags, deadline, otherDates, duration };
  const evidence: ContractEvidence = {
    goal_matches: goalMatches.map((g) => ({
      goal_id: g.goalId,
      reason: cleanText(`${g.rationale || "Matches the goal"}. Task text: "${g.evidence.text}" (${g.evidence.field})`, LIMITS.contractReasonChars),
    })),
    critical_obligation: toContractFlag(flags.critical_obligation),
    explicit_low_impact: toContractFlag(flags.explicit_low_impact),
    deadline_candidate: deadline?.utc ?? null,
    time_sensitive_consequence: toContractFlag(flags.time_sensitive_consequence),
    duration_candidate_minutes: duration?.minutes ?? null,
    ambiguities: questions.map((q) => cleanText(q.text, LIMITS.contractAmbiguityChars)),
  };
  return { evidence, trace, questions, rejected };
}
