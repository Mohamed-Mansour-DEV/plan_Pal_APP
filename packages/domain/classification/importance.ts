/**
 * Section 4.3 Importance decision, independent of urgency.
 *
 *  1. A user-locked importance override is used as-is.
 *  2. true  when validated context shows contribution to an ACTIVE goal, or a
 *           critical responsibility/consequence (critical_obligation).
 *  3. false when the input explicitly identifies the task as optional / low
 *           impact AND there is no conflicting goal or critical evidence.
 *  4. unknown otherwise -> targeted question.
 *  5. high-impact AND low-impact statements together -> clarification;
 *     a material contradiction is never resolved silently.
 */
import type { ClarificationQuestion, DimensionDecision, PolicyInput } from "./types.js";

const Q_GOAL: ClarificationQuestion = {
  id: "importance.goal_or_responsibility",
  dimension: "importance",
  question: "What goal or responsibility does this support?",
};
const Q_CONSEQUENCE: ClarificationQuestion = {
  id: "importance.consequence",
  dimension: "importance",
  question: "What happens if you do not do this?",
};
const Q_CONFLICT: ClarificationQuestion = {
  id: "importance.conflict",
  dimension: "importance",
  question: "This task is described as optional or low impact, but it also looks important. Does it matter to you?",
};

const short = (s: string, max = 160) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);

export function decideImportance(input: PolicyInput): DimensionDecision {
  const { locks, evidence, task } = input;

  // Rule 1: user lock wins.
  if (locks.important_lock && locks.important !== null) {
    return {
      value: locks.important,
      reasons: ["importance.locked"],
      explanation: `You set this task as ${locks.important ? "important" : "not important"} and locked that choice.`,
      evidence_refs: ["classification.important_lock"],
      questions: [],
    };
  }

  // DC-011: the user's own clarification answer resolves importance.
  const answer = input.confirmations.important;
  if (answer !== undefined && answer !== null) {
    return {
      value: answer,
      reasons: ["importance.user_answer"],
      explanation: `You said this task is ${answer ? "important" : "not important"}.`,
      evidence_refs: ["clarification.important"],
      questions: [],
    };
  }

  const active = new Set(input.active_goal_ids);
  const highReasons: string[] = [];
  const highRefs: string[] = [];
  const highText: string[] = [];

  // Validated goal contribution: DC-009 goal matches (already owned/supported) that are still active.
  (evidence?.goal_matches ?? []).forEach((g, i) => {
    if (!active.has(g.goal_id)) return;
    highRefs.push(`evidence.goal_matches[${i}]`);
    highText.push(`it supports one of your active goals (${short(g.reason)})`);
  });
  // Explicit goal link entered by the user on the task (not prose inference).
  if (task.goal_id && active.has(task.goal_id)) {
    highRefs.push("task.goal_id");
    highText.push("you linked it to one of your active goals");
  }
  if (highRefs.length > 0) highReasons.push("importance.goal_contribution");

  if (evidence?.critical_obligation.value === true) {
    highReasons.push("importance.critical_obligation");
    highRefs.push("evidence.critical_obligation");
    highText.push(`it is a critical obligation (${short(evidence.critical_obligation.evidence ?? "")})`);
  }

  const lowImpact = evidence?.explicit_low_impact.value === true;
  const high = highReasons.length > 0;

  // Rule 5: contradiction -> clarification.
  if (high && lowImpact) {
    return {
      value: null,
      reasons: ["importance.conflict", ...highReasons, "importance.explicit_low_impact"],
      explanation: "Importance is unclear: the task is described as low impact but also looks important.",
      evidence_refs: [...highRefs, "evidence.explicit_low_impact"],
      questions: [Q_CONFLICT],
    };
  }
  // Rule 2.
  if (high) {
    return {
      value: true,
      reasons: highReasons,
      explanation: `Important because ${highText.join(" and ")}.`,
      evidence_refs: highRefs,
      questions: [],
    };
  }
  // Rule 3.
  if (lowImpact) {
    return {
      value: false,
      reasons: ["importance.explicit_low_impact"],
      explanation: `Not important: you described it as low impact (${short(evidence?.explicit_low_impact.evidence ?? "")}).`,
      evidence_refs: ["evidence.explicit_low_impact"],
      questions: [],
    };
  }
  // Rule 4: insufficient context is not evidence of low priority.
  return {
    value: null,
    reasons: ["importance.unknown"],
    explanation: "Importance is unknown: no goal, responsibility or consequence was given.",
    evidence_refs: [],
    questions: [Q_GOAL, Q_CONSEQUENCE],
  };
}
