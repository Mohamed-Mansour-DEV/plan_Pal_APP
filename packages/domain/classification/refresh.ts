/**
 * DC-011: when can a classification change purely because time passes?
 *
 * Re-evaluation is needed at the earliest of:
 *  - a deadline or consequence time beyond the urgency window entering it
 *    (bound - window): "approaching deadline changes urgency";
 *  - a future bound inside the window passing (the explanation changes from
 *    "due ..." to "the deadline has passed");
 *  - 24 hours later when the capacity rule was used, because free time before
 *    the bound shrinks every day.
 * Null means nothing time-based can change the result; only an edit, a context
 * change or a user decision can.
 */
import type { PolicyInput, PolicyResult } from "./types.js";

const DAY_MS = 24 * 3_600_000;

export function nextRefreshAt(input: PolicyInput, result: PolicyResult): string | null {
  const now = input.now.getTime();
  const windowMs = input.config.urgency_window_hours * 3_600_000;
  const bounds: string[] = [];
  if (result.effective_deadline) bounds.push(result.effective_deadline);
  if (input.evidence?.time_sensitive_consequence.value === true) bounds.push(...input.consequence_times);

  const candidates: number[] = [];
  for (const bound of bounds) {
    const at = Date.parse(bound);
    if (Number.isNaN(at) || at <= now) continue;
    candidates.push(at - now > windowMs ? at - windowMs : at);
  }
  if (result.capacity) candidates.push(now + DAY_MS);
  if (candidates.length === 0) return null;
  return new Date(Math.min(...candidates)).toISOString().replace(/\.\d{3}Z$/, "Z");
}
