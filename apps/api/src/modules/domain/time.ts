// Local wall times are resolved before constructing DC-002 UTC-only payloads.
function wallClock(timezone: string) {
  if (/^[+-]/.test(timezone)) throw new RangeError('Expected an IANA timezone.');
  const format = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  });
  return (instant: number) => {
    const p = Object.fromEntries(format.formatToParts(instant).map(part => [part.type, part.value]));
    return Date.parse(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}Z`);
  };
}

const day = 86_400_000;

export function localToUtc(local: string, timezone: string, choice?: 'earlier' | 'later'): string {
  const match = /^(\d{4}-\d\d-\d\dT\d\d:\d\d)(?::(\d\d)(\.\d{1,6})?)?$/.exec(local);
  if (!match) throw new RangeError('Invalid local date or time.');
  const stamp = match[1] + ':' + (match[2] ?? '00');
  const wall = Date.parse(stamp + 'Z');
  if (!Number.isFinite(wall) || new Date(wall).toISOString().slice(0,19) !== stamp)
    throw new RangeError('Invalid local date or time.');

  // Sample both sides of a transition, then round-trip each actual offset.
  // This also handles changes smaller than one hour and skipped dates.
  const clock = wallClock(timezone);
  const offsets = new Set([wall - day, wall, wall + day].map(t => clock(t) - t));
  const candidates = [...offsets].map(offset => wall - offset)
    .filter(t => clock(t) === wall).sort((a,b) => a - b);
  if (!candidates.length) throw new RangeError('Nonexistent local time.');
  if (candidates.length > 1 && choice !== 'earlier' && choice !== 'later')
    throw new RangeError('Ambiguous local time. Choose earlier or later.');
  const instant = candidates[choice === 'later' ? candidates.length - 1 : 0]!;
  // At least millisecond precision (".5" -> ".500"); microseconds are kept.
  return new Date(instant).toISOString().slice(0,19) + (match[3] ?? '.').padEnd(4, '0') + 'Z';
}

// First instant whose local wall time is at or after `stamp`, when `stamp`
// itself falls in a skipped interval (DST gap or skipped day).
function firstInstantAfterGap(stamp: string, timezone: string): string {
  const clock = wallClock(timezone);
  const wall = Date.parse(stamp + 'Z');
  const offset = (t: number) => clock(t) - t;
  const after = offset(wall + day);
  // Seconds: before the transition the old offset applies, from it the new one.
  let lo = Math.floor((wall - after) / 1000);
  let hi = Math.ceil((wall - offset(wall - day)) / 1000);
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    if (offset(mid * 1000) === after) hi = mid; else lo = mid;
  }
  return new Date(hi * 1000).toISOString().slice(0,19) + '.000Z';
}

// ISO week, Monday midnight through the following Monday (exclusive).
// A week boundary never fails: a repeated midnight uses its first occurrence,
// and a skipped midnight starts at the first instant after the gap.
export function localWeekBounds(reference: Date, timezone: string) {
  const local = new Date(wallClock(timezone)(reference.getTime()));
  local.setUTCHours(0,0,0,0);
  local.setUTCDate(local.getUTCDate() - (local.getUTCDay() + 6) % 7);
  const midnight = (days: number) => {
    const stamp = new Date(local.getTime() + days * day).toISOString().slice(0,16);
    try {
      return localToUtc(stamp, timezone, 'earlier');
    } catch (error) {
      if (error instanceof RangeError && error.message === 'Nonexistent local time.')
        return firstInstantAfterGap(stamp + ':00', timezone);
      throw error;
    }
  };
  return { from: midnight(0), to: midnight(7) };
}
