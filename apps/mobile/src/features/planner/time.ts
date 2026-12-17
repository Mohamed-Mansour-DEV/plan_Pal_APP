import type { ScheduleBlock } from '../api/types';

const DAY_MS = 24 * 60 * 60 * 1000;

/** From the start of today (device time) for seven days. Instants are UTC ISO strings, as the API expects. */
export function planWindow(now: Date): { from: string; to: string } {
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  return { from: start.toISOString(), to: new Date(start.getTime() + 7 * DAY_MS - 1).toISOString() };
}

export function dayLabel(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' });
}

export function dayKey(iso: string): string {
  const date = new Date(iso);
  return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
}

export function timeRange(startIso: string, endIso: string): string {
  const format = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  return `${format(startIso)} to ${format(endIso)}`;
}

export interface AgendaDay {
  key: string;
  label: string;
  blocks: ScheduleBlock[];
}

/** Blocks sorted by start time and grouped by calendar day. */
export function groupByDay(blocks: ScheduleBlock[]): AgendaDay[] {
  const sorted = [...blocks].sort((a, b) => Date.parse(a.start_at) - Date.parse(b.start_at));
  const days: AgendaDay[] = [];
  for (const block of sorted) {
    const key = dayKey(block.start_at);
    const last = days[days.length - 1];
    if (last && last.key === key) last.blocks.push(block);
    else days.push({ key, label: dayLabel(block.start_at), blocks: [block] });
  }
  return days;
}

/** One key per apply attempt; a retry of the same attempt reuses it so the server never applies twice. */
export function newIdempotencyKey(): string {
  const random = Math.random().toString(36).slice(2, 12).padEnd(10, '0');
  return `plan-${Date.now().toString(36)}-${random}`;
}
