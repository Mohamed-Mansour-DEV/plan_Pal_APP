/**
 * Locate a model-supplied quote in the ORIGINAL task text and return a
 * traceable span. If it cannot be found, the claim is rejected.
 *
 * Matching is exact, except that tolerated differences are:
 *   - runs of whitespace (incl. newlines) are treated as one space
 *   - typographic quotes/apostrophes/dashes are treated as their ASCII forms
 * Matching is case-sensitive: changing case is treated as paraphrasing.
 */
import type { Span, TaskSnapshot, TextField } from "./types.js";

export const MIN_QUOTE_CHARS = 2;
export const MAX_QUOTE_CHARS = 300;

const CHAR_FOLD: Record<string, string> = {
  "‘": "'", "’": "'", "‚": "'", "′": "'",
  "“": '"', "”": '"', "„": '"', "″": '"',
  "–": "-", "—": "-", "−": "-",
  " ": " ",
};

/** Normalise and keep a map from normalised index -> original index. */
function normalise(s: string): { text: string; map: number[] } {
  const out: string[] = [];
  const map: number[] = [];
  let prevSpace = false;
  for (let i = 0; i < s.length; i++) {
    let ch = s[i]!;
    ch = CHAR_FOLD[ch] ?? ch;
    if (/\s/.test(ch)) {
      if (prevSpace) continue;
      ch = " ";
      prevSpace = true;
    } else {
      prevSpace = false;
    }
    out.push(ch);
    map.push(i);
  }
  return { text: out.join(""), map };
}

export type LocateResult = { ok: true; span: Span } | { ok: false; reason: "quote_invalid" | "quote_not_found" };

function locateIn(field: TextField, source: string, quote: string): Span | null {
  const exact = source.indexOf(quote);
  if (exact >= 0) return { field, start: exact, end: exact + quote.length, text: quote };

  const src = normalise(source);
  const q = normalise(quote.trim()).text;
  if (!q) return null;
  const at = src.text.indexOf(q);
  if (at < 0) return null;
  const start = src.map[at]!;
  const end = src.map[at + q.length - 1]! + 1;
  return { field, start, end, text: source.slice(start, end) };
}

/** The full text of one task field. */
export function fieldText(task: TaskSnapshot, field: TextField): string {
  if (field === "title") return task.title;
  if (field === "notes") return task.notes ?? "";
  return task.consequence ?? "";
}

export function locateQuote(task: TaskSnapshot, quote: string): LocateResult {
  const trimmed = quote.trim();
  if (trimmed.length < MIN_QUOTE_CHARS || trimmed.length > MAX_QUOTE_CHARS) {
    return { ok: false, reason: "quote_invalid" };
  }
  const fromTitle = locateIn("title", task.title, trimmed);
  if (fromTitle) return { ok: true, span: fromTitle };
  if (task.notes) {
    const fromNotes = locateIn("notes", task.notes, trimmed);
    if (fromNotes) return { ok: true, span: fromNotes };
  }
  if (task.consequence) {
    const fromConsequence = locateIn("consequence", task.consequence, trimmed);
    if (fromConsequence) return { ok: true, span: fromConsequence };
  }
  return { ok: false, reason: "quote_not_found" };
}
