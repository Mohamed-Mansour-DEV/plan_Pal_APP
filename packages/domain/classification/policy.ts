/**
 * Section 4.5 quadrant mapping:
 *
 * | Important | Urgent  | Quadrant | Label          |
 * |-----------|---------|----------|----------------|
 * | true      | true    | Q1       | Do first       |
 * | true      | false   | Q2       | Schedule       |
 * | false     | true    | Q3       | Handle quickly |
 * | false     | false   | Q4       | Consider later |
 * | unknown   | either  | null     | Needs clarification |
 * | either    | unknown | null     | Needs clarification |
 *
 * Unknown input therefore never becomes Q4.
 */
import { decideImportance } from "./importance.js";
import type { PolicyInput, PolicyResult, Quadrant } from "./types.js";
import { QUADRANT_LABEL } from "./types.js";
import { decideUrgency } from "./urgency.js";

export const MAX_EXPLANATION = 2000; // DC-002 Classification.explanation
export const MAX_REASON_CODE = 100; // DC-002 reason_codes item

export function mapQuadrant(important: boolean | null, urgent: boolean | null): Quadrant | null {
  if (important === null || urgent === null) return null;
  if (important && urgent) return "Q1";
  if (important) return "Q2";
  if (urgent) return "Q3";
  return "Q4";
}

const unique = (xs: string[]) => [...new Set(xs)];

export function classify(input: PolicyInput): PolicyResult {
  const importance = decideImportance(input);
  const { decision: urgency, capacity, effective_deadline } = decideUrgency(input);
  const quadrant = mapQuadrant(importance.value, urgency.value);
  const questions = [...importance.questions, ...urgency.questions];

  const headline = quadrant
    ? `${quadrant} ${QUADRANT_LABEL[quadrant]}.`
    : "Needs clarification.";
  let explanation = `${headline} ${importance.explanation} ${urgency.explanation}`;
  if (questions.length > 0) explanation += ` Questions: ${questions.map((x) => x.question).join(" ")}`;
  if (explanation.length > MAX_EXPLANATION) explanation = `${explanation.slice(0, MAX_EXPLANATION - 1)}…`;

  const reason_codes = unique([
    ...(quadrant ? [`quadrant.${quadrant}`] : ["state.needs_clarification"]),
    ...importance.reasons,
    ...urgency.reasons,
  ]).map((r) => r.slice(0, MAX_REASON_CODE));

  return {
    important: importance.value,
    urgent: urgency.value,
    quadrant,
    state: quadrant ? "classified" : "needs_clarification",
    importance,
    urgency,
    capacity,
    reason_codes,
    evidence_refs: unique([...importance.evidence_refs, ...urgency.evidence_refs]),
    explanation,
    questions,
    effective_deadline,
    policy_version: input.config.policy_version,
  };
}
