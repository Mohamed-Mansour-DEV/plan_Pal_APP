/**
 * Deterministic duration parsing for duration_candidate_minutes.
 * The model only points at a phrase ("about 2 hours"); this turns it into
 * minutes or reports why it can't. DC-002 allows 15..480 minutes.
 */

export const MIN_DURATION = 15;
export const MAX_DURATION = 480;

export type DurationResolution =
  | { kind: "resolved"; minutes: number }
  | { kind: "question"; question: string };

const WORDS: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, half: 0.5 };

function num(s: string): number | undefined {
  if (/^\d+(?:[.,]\d+)?$/.test(s)) return Number(s.replace(",", "."));
  return WORDS[s];
}

export function resolveDuration(phrase: string): DurationResolution {
  const ask = (detail: string): DurationResolution => ({ kind: "question", question: `How long will this take? "${phrase}" ${detail}` });
  let s = phrase.toLowerCase().replace(/^(?:about|around|approx\.?|approximately|roughly|~|takes|take|for|it takes|needs|need)\s+/g, "").trim();
  s = s.replace(/^(?:about|around|roughly|~)\s+/, "").trim();

  if (/\d+\s*(?:-|to|–|or)\s*\d+/.test(s)) return ask("is a range; please give one duration.");
  if (/^half an? hour$/.test(s)) return check(30, phrase);
  if (/^(?:an?|one) hour and a half$|^an? hour and half$/.test(s)) return check(90, phrase);

  let total = 0;
  let matched = false;
  const re = /(\d+(?:[.,]\d+)?|an?|one|two|three|four|five|six|seven|eight|half)\s*(hours?|hrs?|h|minutes?|mins?|m)\b/g;
  for (const m of s.matchAll(re)) {
    const n = num(m[1]!);
    if (n === undefined) return ask("could not be read.");
    total += m[2]!.startsWith("h") ? n * 60 : n;
    matched = true;
  }
  if (!matched) return ask("could not be read.");
  // Leftover words other than "and" mean we did not understand the whole phrase.
  const rest = s.replace(re, " ").replace(/\band\b/g, " ").trim();
  if (rest.length > 0) return ask("could not be read.");
  return check(Math.round(total), phrase);
}

function check(minutes: number, phrase: string): DurationResolution {
  if (minutes < MIN_DURATION || minutes > MAX_DURATION) {
    return { kind: "question", question: `"${phrase}" is outside the supported ${MIN_DURATION}–${MAX_DURATION} minutes. How long should be planned?` };
  }
  return { kind: "resolved", minutes };
}
