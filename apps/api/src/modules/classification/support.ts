/**
 * Goal-support check (review finding 2).
 *
 * A goal match is only accepted when the QUOTED task text shares at least one
 * meaningful word with the goal (title, plus description when provided).
 * "Ask QA first" therefore cannot support "Run a half marathon".
 *
 * The check is deliberately conservative: a match that only holds through a
 * synonym the text never states (e.g. "jog" for "marathon") is rejected and
 * recorded, never guessed. A false negative costs one missing link; a false
 * positive would be a fabricated goal.
 */
import type { GoalSnapshot } from "./types.js";

const STOPWORDS = new Set([
  "a", "an", "the", "and", "or", "but", "nor", "so", "yet", "of", "to", "in", "on", "at", "by", "for",
  "from", "with", "without", "into", "onto", "over", "under", "about", "after", "before", "until",
  "up", "down", "out", "off", "as", "if", "than", "then", "that", "this", "these", "those", "there",
  "here", "it", "its", "is", "are", "was", "were", "be", "been", "being", "am", "do", "does", "did",
  "i", "me", "my", "we", "us", "our", "you", "your", "he", "him", "his", "she", "her", "they", "them",
  "their", "what", "which", "who", "whom", "when", "where", "why", "how", "all", "any", "some", "more",
  "most", "much", "many", "very", "just", "also", "too", "only", "not", "no", "yes", "can", "could",
  "will", "would", "should", "shall", "may", "might", "must", "have", "has", "had", "pm", "am",
]);

/**
 * Generic task words. They appear in almost every task, so sharing only one of
 * these with a goal is not evidence ("run the tests" vs "Run a half marathon").
 */
const WEAK = new Set([
  "run", "make", "get", "go", "take", "send", "ask", "check", "call", "finish", "start", "plan",
  "work", "review", "update", "prepare", "write", "read", "buy", "book", "set", "put", "see", "meet",
  "email", "follow", "need", "want", "try", "use", "add", "fix", "help", "look", "find", "give",
  "keep", "let", "move", "pay", "task", "thing", "stuff", "item", "note", "first", "last", "new",
  "old", "next", "soon", "today", "tomorrow", "week", "day", "month", "year", "time", "please",
  "asap", "urgent", "important", "done", "doing", "complete", "submit", "share", "create", "build",
  "improve", "goal", "project",
]);

/** Very small English stemmer: enough to align plurals and common verb forms. */
export function stem(word: string): string {
  let w = word.toLowerCase().replace(/'s$/, "");
  if (w.length > 5 && w.endsWith("ing")) w = w.slice(0, -3);
  else if (w.length > 4 && w.endsWith("ies")) w = `${w.slice(0, -3)}y`;
  else if (w.length > 4 && /(ss|x|ch|sh)es$/.test(w)) w = w.slice(0, -2);
  else if (w.length > 4 && w.endsWith("ed")) w = w.slice(0, -2);
  else if (w.length > 3 && w.endsWith("s") && !w.endsWith("ss")) w = w.slice(0, -1);
  return w;
}

interface Tokens { strong: Set<string>; weak: Set<string> }

export function tokens(text: string): Tokens {
  const strong = new Set<string>();
  const weak = new Set<string>();
  for (const raw of text.match(/[\p{L}\p{N}]+/gu) ?? []) {
    const lower = raw.toLowerCase();
    if (STOPWORDS.has(lower) || lower.length < 2) continue;
    const s = stem(lower);
    if (WEAK.has(lower) || WEAK.has(s)) weak.add(s);
    else strong.add(s);
  }
  return { strong, weak };
}

/**
 * Words that turn a mention of the goal's subject AGAINST the goal:
 * "Cancel my marathon registration" mentions the marathon but does not serve
 * "Run a half marathon". Checked across the whole clause around the quote.
 * "Don't forget / don't miss" are reminders, not contradictions.
 */
const CONTRADICTION = /\b(?:cancel\w*|quit\w*|stop(?:s|ped|ping)?|drop(?:s|ped|ping)? out|withdraw\w*|abandon\w*|give up|gives up|giving up|gave up|skip(?:s|ped|ping)?|unsubscrib\w*|unregister\w*|deregister\w*|opt(?:s|ed|ing)? out|back(?:s|ed|ing)? out|pull(?:s|ed|ing)? out|call(?:s|ed|ing)? off|refund\w*|no longer|not going to|won'?t|will not|never|(?:don'?t|do not|doesn'?t|does not) (?!forget|miss)\w+|instead of)\b/i;

export interface SupportResult {
  supported: boolean;
  shared: string[];
  /** Why it is not supported. */
  reason: "contradicted" | "insufficient_overlap" | null;
}

/**
 * A goal match is supported when the quoted words share enough of the goal's
 * meaningful words AND nothing in the clause contradicts the goal.
 *   - Goals with 2+ meaningful words need at least 2 shared ("half marathon",
 *     not just "marathon"). A single shared word does not establish support.
 *   - Goals with only 1 meaningful word need that word.
 */
export function goalSupport(quote: string, goal: GoalSnapshot, clause: string = quote): SupportResult {
  const q = tokens(quote);
  const g = tokens(`${goal.title} ${goal.description ?? ""}`);
  // A goal made only of generic words ("Read more") can only be matched on those words.
  const goalKeys = g.strong.size > 0 ? g.strong : g.weak;
  const quoteKeys = g.strong.size > 0 ? q.strong : new Set([...q.strong, ...q.weak]);
  const shared = [...goalKeys].filter((t) => quoteKeys.has(t));
  const needed = Math.min(2, goalKeys.size);
  if (shared.length < needed || shared.length === 0) return { supported: false, shared, reason: "insufficient_overlap" };
  if (CONTRADICTION.test(clause) || CONTRADICTION.test(quote)) return { supported: false, shared, reason: "contradicted" };
  return { supported: true, shared, reason: null };
}
