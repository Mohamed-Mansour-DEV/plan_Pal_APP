/**
 * Flag-support check (re-review finding 3).
 *
 * A quote only counts as evidence for an evidence flag when its clause contains
 * wording that actually signals that flag. "Pick a wallpaper" is a real quote
 * from the task, but it says nothing about an obligation, so
 * critical_obligation stays unknown (null).
 *
 * The same applies to "no": a flag is only set to false with wording that
 * shows it (e.g. "optional" for critical_obligation = false). Missing evidence
 * is always reported as unknown, so DC-010 never mistakes it for "not important".
 */
import type { FlagName } from "./types.js";

/** Obligation / serious-consequence wording. */
const OBLIGATION = /\b(?:must|have to|has to|had to|need(?:s|ed)? to|needed|requir\w*|mandatory|obligat\w*|compulsory|legal\w*|law|lawyer|court|fines?|fined|penalt\w*|tax(?:es)?|overdue|contracts?|licen[cs]es?|visa|passport|permit|insurance|medical|doctor|dentist|hospital|prescription|medication|medicine|surgery|health|safety|rent|mortgage|bills?|invoices?|payments?|pay|salary|payroll|loan|debt|client|customer|boss|manager|promised|commit(?:ted|ment)|or else|otherwise|lose|losing|fired|evict\w*|suspend\w*|block(?:s|ed|er|ing)?|depend\w*|critical|essential|crucial|exam)\b/i;

/** Explicitly low-impact wording. */
const LOW_IMPACT = /\b(?:optional|nice[- ]to[- ]have|if (?:i|we) (?:have|get) (?:the )?time|if time (?:permits|allows)|not important|unimportant|low[- ]priority|no big deal|(?:doesn'?t|does not|won'?t) matter|whenever|some ?day|just for fun|for fun|not (?:really )?(?:required|necessary|needed)|no need|unnecessary|can skip|could skip|doesn'?t have to|does not have to|don'?t have to|do not have to)\b/i;

/** A consequence that depends on time. */
const TIME_CONSEQUENCE = /\b(?:expir\w*|late fees?|late charge|penalt\w*|fines?|fined|clos(?:es|ing)|ends|ending|last day|cut-?off|sold out|too late|or else|otherwise|will be charged|be charged|charged|lose (?:the|my|our|a) \w+|miss(?:es|ed|ing)? (?:the|my|our|a) \w+|overdue|interest|offer|before it'?s gone|runs? out|book(?:ed|ing)? up)\b/i;

/** No time pressure. */
const NO_TIME_PRESSURE = /\b(?:no rush|not urgent|no hurry|whenever|any ?time|no deadline|take (?:your|my|our) time|no time pressure|eventually|some ?day|at some point|no due date)\b/i;

const SUPPORT: Record<FlagName, { yes: RegExp; no: RegExp }> = {
  critical_obligation: { yes: OBLIGATION, no: LOW_IMPACT },
  explicit_low_impact: { yes: LOW_IMPACT, no: OBLIGATION },
  time_sensitive_consequence: { yes: TIME_CONSEQUENCE, no: NO_TIME_PRESSURE },
};

/**
 * A signal word right after a negation does not count: "not required",
 * "isn't mandatory", "no late fee". Reminders ("don't forget to pay") are not
 * negations.
 */
const NEGATED_BEFORE = /(?:\b(?:not|no|never|without|nor|neither)|n't)\s+(?!forget\b|miss\b)(?:\w+\s+){0,2}$/i;

/** True if `re` matches somewhere in `text` WITHOUT a negation right before it. */
function hasUnnegated(re: RegExp, text: string): boolean {
  const normalised = text.replace(/[\u2018\u2019]/g, "'");
  for (const m of normalised.matchAll(new RegExp(re.source, "gi"))) {
    const before = normalised.slice(Math.max(0, m.index! - 40), m.index!);
    if (!NEGATED_BEFORE.test(before)) return true;
  }
  return false;
}

/**
 * Does this clause support `value` for `flag`?
 *   - it must contain un-negated wording for that value, and
 *   - it must not ALSO contain un-negated wording for the opposite value
 *     ("Picking wallpaper is not required" can never support critical_obligation = true).
 */
export function flagSupported(flag: FlagName, value: boolean, clause: string): boolean {
  const own = value ? SUPPORT[flag].yes : SUPPORT[flag].no;
  const opposite = value ? SUPPORT[flag].no : SUPPORT[flag].yes;
  return hasUnnegated(own, clause) && !hasUnnegated(opposite, clause);
}
