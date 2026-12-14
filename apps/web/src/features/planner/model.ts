// Pure planner logic (DC-018): no DOM, no React, so it is unit-testable in Node.
import { addDays, dayLabel, localDate, localToUtc, mondayOf, stampLabel } from './time';

export interface PlannerTask {
  id: string;
  version: number;
  title: string;
  duration_minutes: number | null;
  due_at: string | null;
  status: 'open' | 'completed';
}
export interface Block { id: string; version: number; task_id: string; start_at: string; end_at: string; source: 'manual' | 'auto'; locked: boolean }
export interface Window { id: string; version: number; start_at: string; end_at: string }

export const MINUTE = 60_000;

/** End instant of a block that starts at `start` and lasts `minutes` (millisecond precision, as the API compares exactly). */
export function blockEnd(start: string, minutes: number): string {
  return new Date(Date.parse(start) + minutes * MINUTE).toISOString();
}

type Result<T> = ({ ok: true } & T) | { ok: false; message: string };

const CLOCK_GAP = 'That time does not exist on this date because the clock changes. Choose another time.';
const CLOCK_REPEAT = 'That time happens twice on this date because the clock changes. Choose a time outside the repeated hour.';

function local(date: string, time: string, timezone: string): Result<{ value: string }> {
  if (!date || !time) return { ok: false, message: 'Choose a date and a time.' };
  const instant = localToUtc(`${date}T${time}`, timezone);
  if (instant.ok) return { ok: true, value: instant.value };
  return { ok: false, message: instant.error === 'nonexistent' ? CLOCK_GAP : instant.error === 'ambiguous' ? CLOCK_REPEAT : 'Choose a valid date and time.' };
}

/** A block for `task`: the start comes from the form, the end is start + duration. */
export function slotFromForm(date: string, time: string, timezone: string, durationMinutes: number | null): Result<{ start_at: string; end_at: string }> {
  if (durationMinutes === null) return { ok: false, message: 'Set a duration on the task first. A block needs a length.' };
  const start = local(date, time, timezone);
  if (!start.ok) return start;
  return { ok: true, start_at: start.value, end_at: blockEnd(start.value, durationMinutes) };
}

/** An availability window on one local date, from `from` to `to`. */
export function windowFromForm(date: string, from: string, to: string, timezone: string): Result<{ start_at: string; end_at: string }> {
  const start = local(date, from, timezone);
  if (!start.ok) return start;
  const end = local(date, to, timezone);
  if (!end.ok) return end;
  if (Date.parse(end.value) <= Date.parse(start.value)) return { ok: false, message: 'The end time must be after the start time.' };
  return { ok: true, start_at: start.value, end_at: end.value };
}

/** Deadline warning for a block ending at `end`, or null when it ends in time (or there is no deadline). */
export function deadlineWarning(dueAt: string | null, end: string, timezone: string): string | null {
  if (!dueAt || Date.parse(end) <= Date.parse(dueAt)) return null;
  return `This block ends after the deadline (${stampLabel(dueAt, timezone)}).`;
}

/**
 * Every known block: the week's blocks from GET /schedule, plus blocks that task details report outside that week.
 * A detail block that overlaps the week but is missing from the week's list is stale and is dropped.
 */
export function mergeBlocks(week: readonly Block[], fromDetails: readonly Block[], from: string, to: string): Block[] {
  const known = new Set(week.map((block) => block.id));
  return [...week, ...fromDetails.filter((block) => !known.has(block.id) && !inRange(block, from, to))];
}

export function partitionTasks(tasks: readonly PlannerTask[], blocks: readonly Block[]) {
  const byTask = new Map(blocks.map((block) => [block.task_id, block]));
  const taskById = new Map(tasks.map((task) => [task.id, task]));
  return {
    unscheduled: tasks.filter((task) => task.status === 'open' && !byTask.has(task.id)),
    // A block whose task is missing from the list stays visible (never an orphan) under a generic title.
    scheduled: blocks.map((block) => ({ block, task: taskById.get(block.task_id) ?? null })),
  };
}

export interface DayColumn {
  date: string;
  label: string;
  windows: Window[];
  blocks: Block[];
}

/** Whether an interval overlaps the half-open range [from, to). */
export const inRange = (item: { start_at: string; end_at: string }, from: string, to: string) => Date.parse(item.start_at) < Date.parse(to) && Date.parse(item.end_at) > Date.parse(from);

/** Seven day columns; an item is listed on the local date it starts. Items outside [from, to) are left out. */
export function weekColumns(dates: readonly string[], windows: readonly Window[], blocks: readonly Block[], timezone: string, from: string, to: string): DayColumn[] {
  const columns = dates.map((date) => ({ date, label: dayLabel(date), windows: [] as Window[], blocks: [] as Block[] }));
  const index = new Map(columns.map((column) => [column.date, column]));
  for (const window of windows) if (inRange(window, from, to)) index.get(localDate(window.start_at, timezone))?.windows.push(window);
  for (const block of blocks) if (inRange(block, from, to)) index.get(localDate(block.start_at, timezone))?.blocks.push(block);
  for (const column of columns) {
    column.windows.sort((a, b) => Date.parse(a.start_at) - Date.parse(b.start_at));
    column.blocks.sort((a, b) => Date.parse(a.start_at) - Date.parse(b.start_at));
  }
  return columns;
}

export function outsideWeek(blocks: readonly Block[], from: string, to: string): Block[] {
  return blocks.filter((block) => !inRange(block, from, to))
    .sort((a, b) => Date.parse(a.start_at) - Date.parse(b.start_at));
}

export interface Explained { message: string; refresh: boolean }

const KNOWN: Record<string, Explained> = {
  'The block overlaps another task.': { message: 'That time overlaps another block. Pick a free time.', refresh: false },
  'The block must fit inside one availability window.': { message: 'The block must fit inside one availability window. Add availability for that time, or pick another time.', refresh: false },
  'Acknowledge scheduling after the deadline.': { message: 'This block ends after the deadline. Tick the box to schedule it anyway.', refresh: false },
  'Set a task duration matching the block.': { message: 'The task needs a duration that matches the block. Set one on the task page.', refresh: false },
  'The task already has a block.': { message: 'This task is already scheduled. The planner was refreshed.', refresh: true },
  'Availability conflicts with a window or saved block.': { message: 'That overlaps another availability window, or a scheduled block still uses the window you tried to remove. Unschedule it first.', refresh: false },
  'The planning gap no longer fits.': { message: 'The planning gap between blocks does not fit there. Pick another time.', refresh: false },
};

/** A readable message for a failed API call. `refresh` means the view was out of date and should be reloaded. */
export function explainError(error: unknown): Explained {
  const e = error as { status?: number; code?: string | null; detail?: string | null; message?: string } | null;
  switch (e?.code) {
    case 'VERSION_CONFLICT': return { message: 'This changed in another tab or on another device. The planner was refreshed. Check it and try again.', refresh: true };
    case 'NOT_FOUND': return { message: 'That item no longer exists. The planner was refreshed.', refresh: true };
    case 'VALIDATION_ERROR': return { message: 'Check the date and times, then try again.', refresh: false };
    case 'TIME_CONFLICT': return (e.detail ? KNOWN[e.detail] : undefined) ?? { message: e.detail ?? 'That time conflicts with your availability or another block.', refresh: false };
    default: return { message: e?.message ?? 'Something went wrong. Try again.', refresh: false };
  }
}

/** The Monday (local date) that starts the week shown, `offset` weeks away from the week containing `today`. */
export function weekStart(today: string, offset: number): string {
  return addDays(mondayOf(today), offset * 7);
}
