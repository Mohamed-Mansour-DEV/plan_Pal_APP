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
  return new Date(instant).toISOString().slice(0,19) + (match[3] ?? '.000') + 'Z';
}

// ISO week, Monday midnight through the following Monday (exclusive).
export function localWeekBounds(reference: Date, timezone: string) {
  const local = new Date(wallClock(timezone)(reference.getTime()));
  local.setUTCHours(0,0,0,0);
  local.setUTCDate(local.getUTCDate() - (local.getUTCDay() + 6) % 7);
  const midnight = (days: number) => localToUtc(
    new Date(local.getTime() + days * day).toISOString().slice(0,16), timezone);
  return { from: midnight(0), to: midnight(7) };
}
