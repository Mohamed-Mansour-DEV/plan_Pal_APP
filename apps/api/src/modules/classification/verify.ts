/**
 * Verification layer: model output is untrusted. Every claim must survive a
 * deterministic check against the original task text and the user's OWN goals,
 * otherwise it is dropped and recorded in `rejected` (for traceability).
 */
import { resolveDatePhrase } from "./dates.js";
import { locateQuote } from "./quotes.js";
import type { ModelOutput, ModelSignal } from "./schema.js";
import type {
  ClarifyingQuestion, ClassifyInput, DateCandidate, Evidence, GoalMatch,
  Quadrant, Rejection, Signal, Span,
} from "./types.js";

export const LIMITS = {
  quotesPerSignal: 5,
  goalMatches: 10,
  dateMentions: 10,
  modelQuestions: 2,
  questionChars: 200,
  reasonChars: 300,
} as const;

export interface Verified {
  evidence: Evidence;
  questions: ClarifyingQuestion[];
  rejected: Rejection[];
}

/** Plain, single-line, length-capped text. Removes control chars and markup-ish brackets. */
function cleanText(s: string, max: number): string {
  // eslint-disable-next-line no-control-regex
  const flat = s.replace(/[\u0000-\u001F\u007F]+/g, " ").replace(/[<>]/g, "").replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

function overflow<T>(items: T[], max: number, field: Rejection["field"], rejected: Rejection[]): T[] {
  if (items.length > max) {
    rejected.push({ field, reason: "limit_exceeded", detail: `${items.length} items; kept first ${max}` });
  }
  return items.slice(0, max);
}

function verifySignal(
  field: "importance" | "urgency",
  sig: ModelSignal,
  input: ClassifyInput,
  rejected: Rejection[],
): Signal {
  const spans: Span[] = [];
  for (const q of overflow(sig.quotes, LIMITS.quotesPerSignal, field, rejected)) {
    const r = locateQuote(input.task, q);
    if (r.ok) spans.push(r.span);
    else rejected.push({ field, reason: r.reason, detail: q.slice(0, 120) });
  }
  let value = sig.value;
  if (value === "yes" && spans.length === 0) {
    rejected.push({ field, reason: "unsupported_yes", detail: "'yes' without any verified quote; downgraded to 'unknown'" });
    value = "unknown";
  }
  return { value, evidence: spans, reason: cleanText(sig.reason, LIMITS.reasonChars) };
}

export function deriveQuadrant(importance: Signal, urgency: Signal): Quadrant | null {
  if (importance.value === "unknown" || urgency.value === "unknown") return null;
  const imp = importance.value === "yes";
  const urg = urgency.value === "yes";
  if (imp && urg) return "Q1_important_urgent";
  if (imp) return "Q2_important_not_urgent";
  if (urg) return "Q3_not_important_urgent";
  return "Q4_not_important_not_urgent";
}

export function verifyModelOutput(out: ModelOutput, input: ClassifyInput): Verified {
  const { task, context } = input;
  const rejected: Rejection[] = [];
  const questions: ClarifyingQuestion[] = [];

  // --- signals -------------------------------------------------------------
  const importance = verifySignal("importance", out.importance, input, rejected);
  const urgency = verifySignal("urgency", out.urgency, input, rejected);

  // --- goals: must be in THIS user's goal set --------------------------------
  const owned = new Map(
    (context.status === "provided" ? context.goals : [])
      .filter((g) => g.ownerId === task.ownerId)
      .map((g) => [g.id, g]),
  );
  const goalMatches: GoalMatch[] = [];
  const seenGoals = new Set<string>();
  for (const gm of overflow(out.goal_matches, LIMITS.goalMatches, "goal_matches", rejected)) {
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
    seenGoals.add(gm.goal_id);
    goalMatches.push({ goalId: gm.goal_id, evidence: r.span, rationale: cleanText(gm.rationale, LIMITS.reasonChars) });
  }

  // --- dates: resolved in code, ambiguous => question ---------------------------
  const dateCandidates: DateCandidate[] = [];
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
    if (res.kind === "resolved") {
      dateCandidates.push({ kind: dm.kind, evidence: r.span, date: res.date, time: res.time, timezone: context.timezone });
    } else {
      questions.push({ kind: "ambiguous_date", text: cleanText(res.question, LIMITS.questionChars), evidence: r.span });
    }
  }

  // --- model questions: plain text only, capped ------------------------------
  for (const q of overflow(out.questions, LIMITS.modelQuestions, "questions", rejected)) {
    const text = cleanText(q, LIMITS.questionChars);
    if (text.length < 3) continue;
    questions.push({ kind: "model_question", text, evidence: null });
  }

  return {
    evidence: { importance, urgency, quadrant: deriveQuadrant(importance, urgency), goalMatches, dateCandidates },
    questions,
    rejected,
  };
}
