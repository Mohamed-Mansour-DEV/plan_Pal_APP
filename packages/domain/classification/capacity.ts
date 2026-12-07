/**
 * Capacity check for Section 4.4 rule 3:
 * "A deadline further away also makes urgency true when the available,
 *  unreserved minutes before that deadline are less than or equal to the
 *  known task duration."
 *
 * Available = availability intervals clipped to [now, deadline), minus the
 * time already reserved by OTHER tasks' saved blocks. The task's own block is
 * not subtracted (that time is reserved for this very task). Only saved
 * blocks are used, never plan proposals, so classification cannot depend on
 * other tasks' future proposals (no recursive loop).
 */
import type { AvailabilityInterval, ReservedBlock } from "./types.js";

type Range = [number, number]; // half-open [start, end) in ms

const ms = (iso: string) => Date.parse(iso);

/** Merge overlapping/adjacent ranges; input need not be sorted. */
export function mergeRanges(ranges: Range[]): Range[] {
  const sorted = ranges.filter(([s, e]) => e > s).sort((a, b) => a[0] - b[0]);
  const out: Range[] = [];
  for (const [s, e] of sorted) {
    const last = out[out.length - 1];
    if (last && s <= last[1]) last[1] = Math.max(last[1], e);
    else out.push([s, e]);
  }
  return out;
}

/** a minus b, for merged, sorted range lists. */
export function subtractRanges(a: Range[], b: Range[]): Range[] {
  const out: Range[] = [];
  for (const [s0, e0] of a) {
    let pieces: Range[] = [[s0, e0]];
    for (const [bs, be] of b) {
      const next: Range[] = [];
      for (const [s, e] of pieces) {
        if (be <= s || bs >= e) next.push([s, e]);
        else {
          if (bs > s) next.push([s, bs]);
          if (be < e) next.push([be, e]);
        }
      }
      pieces = next;
    }
    out.push(...pieces);
  }
  return out;
}

export function availableMinutes(
  intervals: AvailabilityInterval[],
  blocks: ReservedBlock[],
  from: Date,
  to: Date,
  ownTaskId: string,
): number {
  const lo = from.getTime();
  const hi = to.getTime();
  if (hi <= lo) return 0;
  const clipped = mergeRanges(
    intervals.map((i): Range => [Math.max(ms(i.start_at), lo), Math.min(ms(i.end_at), hi)]),
  );
  const reserved = mergeRanges(
    blocks.filter((b) => b.task_id !== ownTaskId).map((b): Range => [ms(b.start_at), ms(b.end_at)]),
  );
  const free = subtractRanges(clipped, reserved);
  const total = free.reduce((sum, [s, e]) => sum + (e - s), 0);
  return Math.floor(total / 60_000);
}
