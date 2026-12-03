/**
 * Deterministic date resolution.
 *
 * The model only points at a date PHRASE ("by Friday", "03/04"). This module
 * turns that phrase into a local calendar date in the user's timezone, or
 * returns a clarifying question. It never guesses: any phrase with zero or
 * more than one reasonable reading becomes a question.
 *
 * Supported (English): today/tonight/EOD, tomorrow, day after tomorrow,
 * in N days/weeks/months, end of month, end of next month, weekday names
 * (bare/"this"/"coming"; "next <weekday>" is always ambiguous), ISO dates,
 * numeric dates (d/m, m/d, with optional year), month-name dates, "the 15th",
 * optional time ("5pm", "17:30", "noon").
 */

export type DateOrder = "DMY" | "MDY" | "YMD";

export type DateResolution =
  | { kind: "resolved"; date: string; time: string | null }
  | { kind: "question"; question: string };

interface LDate { y: number; m: number; d: number }

const WEEKDAYS: Record<string, number> = {
  sunday: 0, sun: 0, monday: 1, mon: 1, tuesday: 2, tue: 2, tues: 2,
  wednesday: 3, wed: 3, thursday: 4, thu: 4, thur: 4, thurs: 4,
  friday: 5, fri: 5, saturday: 6, sat: 6,
};
const WEEKDAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

const MONTHS: Record<string, number> = {
  january: 1, jan: 1, february: 2, feb: 2, march: 3, mar: 3, april: 4, apr: 4,
  may: 5, june: 6, jun: 6, july: 7, jul: 7, august: 8, aug: 8,
  september: 9, sep: 9, sept: 9, october: 10, oct: 10, november: 11, nov: 11,
  december: 12, dec: 12,
};

const NUMBER_WORDS: Record<string, number> = {
  a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6,
  seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
};

// ---------------------------------------------------------------------------
// Calendar helpers (pure calendar math on UTC to avoid DST effects)
// ---------------------------------------------------------------------------

const daysInMonth = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const isValid = (ld: LDate) => ld.m >= 1 && ld.m <= 12 && ld.d >= 1 && ld.d <= daysInMonth(ld.y, ld.m);
const toMs = (ld: LDate) => Date.UTC(ld.y, ld.m - 1, ld.d);
const fromMs = (ms: number): LDate => {
  const t = new Date(ms);
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() };
};
const addDays = (ld: LDate, n: number) => fromMs(toMs(ld) + n * 86_400_000);
const dow = (ld: LDate) => new Date(toMs(ld)).getUTCDay();
const cmp = (a: LDate, b: LDate) => toMs(a) - toMs(b);
const pad = (n: number) => String(n).padStart(2, "0");
export const fmt = (ld: LDate) => `${ld.y}-${pad(ld.m)}-${pad(ld.d)}`;
const human = (ld: LDate) => `${WEEKDAY_NAMES[dow(ld)]} ${ld.d} ${monthName(ld.m)} ${ld.y}`;

/** Current local date and minutes-past-midnight in an IANA timezone. */
export function localNow(now: Date, timezone: string): { today: LDate; minutes: number } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(now);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  return { today: { y: get("year"), m: get("month"), d: get("day") }, minutes: get("hour") * 60 + get("minute") };
}

/** Offset (ms) of `timezone` from UTC at the given instant. */
function tzOffsetMs(instantMs: number, timezone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  }).formatToParts(new Date(instantMs));
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  return asUtc - Math.floor(instantMs / 1000) * 1000;
}

/**
 * Local wall-clock date/time in `timezone` -> UTC instant "YYYY-MM-DDTHH:MM:SSZ".
 * Without a time, the deadline is the END of that local day (23:59:59).
 */
export function localToUtc(date: string, time: string | null, timezone: string): string {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const [hh, mm, ss] = time ? [...time.split(":").map(Number), 0] as [number, number, number] : [23, 59, 59];
  const wall = Date.UTC(y, m - 1, d, hh, mm, ss);
  let utc = wall - tzOffsetMs(wall, timezone);
  utc = wall - tzOffsetMs(utc, timezone); // second pass corrects DST transitions
  return new Date(utc).toISOString().replace(/\.\d{3}Z$/, "Z");
}

export function isValidTimezone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Time extraction
// ---------------------------------------------------------------------------

type TimeParse = { rest: string; time: string | null; minutes: number | null } | { error: true };

function extractTime(s: string): TimeParse {
  let m = s.match(/(?:^|\s)(?:at|@|by|before)?\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)(?=\s|$)/);
  if (m) {
    let h = Number(m[1]);
    const min = m[2] ? Number(m[2]) : 0;
    if (h < 1 || h > 12 || min > 59) return { error: true };
    const pm = m[3]!.startsWith("p");
    if (h === 12) h = pm ? 12 : 0;
    else if (pm) h += 12;
    return { rest: s.replace(m[0], " ").trim(), time: `${pad(h)}:${pad(min)}`, minutes: h * 60 + min };
  }
  m = s.match(/(?:^|\s)(?:at|@|by|before)?\s*(\d{1,2}):(\d{2})(?=\s|$)/);
  if (m) {
    const h = Number(m[1]);
    const min = Number(m[2]);
    if (h > 23 || min > 59) return { error: true };
    return { rest: s.replace(m[0], " ").trim(), time: `${pad(h)}:${pad(min)}`, minutes: h * 60 + min };
  }
  m = s.match(/(?:^|\s)(?:at|by|before)?\s*noon(?=\s|$)/);
  if (m) return { rest: s.replace(m[0], " ").trim(), time: "12:00", minutes: 720 };
  return { rest: s, time: null, minutes: null };
}

// ---------------------------------------------------------------------------
// Main entry
// ---------------------------------------------------------------------------

const LEADING = /^(?:(?:no later than|not later than|due|by|on|before|until|till|til|for|from|starting|start|at|the)\s+)+/;

function ask(phrase: string, detail?: string): DateResolution {
  return {
    kind: "question",
    question: detail ? `Which date do you mean by "${phrase}"? ${detail}` : `Which date do you mean by "${phrase}"?`,
  };
}

/** Nearest-occurrence rule for dates written without a year. */
function resolveNoYear(phrase: string, today: LDate, m: number, d: number): LDate | DateResolution {
  const thisYear = { y: today.y, m, d };
  const nextYear = { y: today.y + 1, m, d };
  const thisValid = isValid(thisYear);
  const nextValid = isValid(nextYear);
  if (!thisValid && !nextValid) return ask(phrase, "That day does not exist.");
  if (thisValid && cmp(thisYear, today) >= 0) return thisYear;
  if (!thisValid) return nextYear;
  // This year's occurrence has passed. If next year's is nearer, it is the natural reading.
  const pastGap = cmp(today, thisYear);
  const futureGap = nextValid ? cmp(nextYear, today) : Infinity;
  if (futureGap < pastGap) return nextYear;
  return ask(phrase, `${human(thisYear)} has already passed. Is this overdue, or did you mean ${nextValid ? human(nextYear) : "a later date"}?`);
}

function isQuestion(x: LDate | DateResolution): x is DateResolution {
  return (x as DateResolution).kind !== undefined;
}

export function resolveDatePhrase(
  phrase: string,
  now: Date,
  timezone: string,
  dateOrder?: DateOrder,
): DateResolution {
  const { today, minutes: nowMinutes } = localNow(now, timezone);

  let s = phrase.toLowerCase().replace(/[.,;!?)]+$/g, "").replace(/\s+/g, " ").trim();
  const t = extractTime(s);
  if ("error" in t) return ask(phrase, "The time is not valid.");
  s = t.rest.replace(LEADING, "").replace(/,/g, " ").replace(/\s+/g, " ").trim();
  s = s.replace(/^(?:the )/, "");

  const done = (ld: LDate | DateResolution): DateResolution => {
    if (isQuestion(ld)) return ld;
    if (!isValid(ld)) return ask(phrase, "That day does not exist.");
    return { kind: "resolved", date: fmt(ld), time: t.time };
  };

  // Time only: "by 5pm" => today, unless that time has already passed.
  if (s === "") {
    if (t.time === null) return ask(phrase);
    if (t.minutes! > nowMinutes) return done(today);
    return ask(phrase, "That time has already passed today. Did you mean tomorrow?");
  }

  // Relative day words
  if (/^(today|tonight|eod|end of (the )?day|end of today|this evening|this afternoon|this morning)$/.test(s)) return done(today);
  if (/^(tomorrow|tmrw|tmr|tomorrow (morning|afternoon|evening|night))$/.test(s)) return done(addDays(today, 1));
  if (/^(the )?day after tomorrow$/.test(s)) return done(addDays(today, 2));

  // "in N days/weeks/months"
  let m = s.match(/^in (\d{1,3}|[a-z]+) (day|days|week|weeks|month|months)$/);
  if (m) {
    const n = /^\d+$/.test(m[1]!) ? Number(m[1]) : NUMBER_WORDS[m[1]!];
    if (n === undefined) return ask(phrase);
    if (m[2]!.startsWith("day")) return done(addDays(today, n));
    if (m[2]!.startsWith("week")) return done(addDays(today, 7 * n));
    const total = today.m - 1 + n;
    const target = { y: today.y + Math.floor(total / 12), m: (total % 12) + 1, d: today.d };
    if (!isValid(target)) return ask(phrase, "That month does not have this day.");
    return done(target);
  }

  // End of month
  if (/^(end of (the |this )?month|eom|month end|end of month)$/.test(s)) {
    return done({ y: today.y, m: today.m, d: daysInMonth(today.y, today.m) });
  }
  if (/^end of next month$/.test(s)) {
    const nm = today.m === 12 ? { y: today.y + 1, m: 1 } : { y: today.y, m: today.m + 1 };
    return done({ ...nm, d: daysInMonth(nm.y, nm.m) });
  }

  // Weekdays
  m = s.match(/^(this |coming |this coming |next )?([a-z]+)$/);
  if (m && WEEKDAYS[m[2]!] !== undefined) {
    const target = WEEKDAYS[m[2]!]!;
    const mod = (m[1] ?? "").trim();
    const diff = (target - dow(today) + 7) % 7;
    if (mod === "next") {
      const a = addDays(today, diff === 0 ? 7 : diff);
      const b = addDays(a, 7);
      return ask(phrase, `${human(a)} or ${human(b)}?`);
    }
    if (diff === 0) {
      if (mod === "this") return done(today);
      if (mod === "coming" || mod === "this coming") return done(addDays(today, 7));
      return ask(phrase, `Today or ${human(addDays(today, 7))}?`);
    }
    return done(addDays(today, diff));
  }

  // ISO yyyy-mm-dd
  m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (m) return done({ y: Number(m[1]), m: Number(m[2]), d: Number(m[3]) });

  // Numeric with separators
  m = s.match(/^(\d{1,4})[/.-](\d{1,2})(?:[/.-](\d{2,4}))?$/);
  if (m) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    const yRaw = m[3];
    if (m[1]!.length === 4) {
      // y/m/d needs a third part; "2026/12" alone is not a day
      return ask(phrase);
    }
    let order: "DM" | "MD" | null = null;
    if (dateOrder === "DMY") order = "DM";
    else if (dateOrder === "MDY") order = "MD";
    else if (a > 12 && b <= 12) order = "DM";
    else if (b > 12 && a <= 12) order = "MD";
    else if (a === b) order = "DM";
    if (order === null) {
      // Both parts <= 12 and different: day/month order is unknowable without a preference.
      return ask(phrase, `${a} ${monthName(b)} or ${monthName(a)} ${b}?`);
    }
    const d = order === "DM" ? a : b;
    const mo = order === "DM" ? b : a;
    if (yRaw) {
      const y = yRaw.length === 2 ? 2000 + Number(yRaw) : yRaw.length === 4 ? Number(yRaw) : NaN;
      if (Number.isNaN(y)) return ask(phrase);
      return done({ y, m: mo, d });
    }
    return done(resolveNoYear(phrase, today, mo, d));
  }

  // Month-name dates: "15 december 2026", "december 15th 2026", "15th of dec", "dec 15"
  const ord = "(\\d{1,2})(?:st|nd|rd|th)?";
  const mon = "([a-z]+)";
  const yr = "(?:\\s+(\\d{4}))?";
  m = s.match(new RegExp(`^${ord}(?:\\s+of)?\\s+${mon}${yr}$`));
  if (m && MONTHS[m[2]!] !== undefined) {
    const d = Number(m[1]);
    const mo = MONTHS[m[2]!]!;
    return done(m[3] ? { y: Number(m[3]), m: mo, d } : resolveNoYear(phrase, today, mo, d));
  }
  m = s.match(new RegExp(`^${mon}\\s+${ord}${yr}$`));
  if (m && MONTHS[m[1]!] !== undefined) {
    const d = Number(m[2]);
    const mo = MONTHS[m[1]!]!;
    return done(m[3] ? { y: Number(m[3]), m: mo, d } : resolveNoYear(phrase, today, mo, d));
  }

  // Day of month only: "the 15th"
  m = s.match(/^(\d{1,2})(st|nd|rd|th)$/);
  if (m) {
    const d = Number(m[1]);
    const thisMonth = { y: today.y, m: today.m, d };
    if (isValid(thisMonth) && cmp(thisMonth, today) >= 0) return done(thisMonth);
    return ask(phrase, "Do you mean this month or next month?");
  }

  // Anything else ("next week", "end of week", "soon", "this weekend", ...)
  return ask(phrase);
}

function monthName(m: number): string {
  return ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"][m - 1] ?? String(m);
}
