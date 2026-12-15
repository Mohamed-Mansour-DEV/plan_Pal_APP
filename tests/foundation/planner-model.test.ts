import { describe, expect, it } from 'vitest';
import {
  blockEnd, deadlineWarning, explainError, outsideWeek, partitionTasks, slotFromForm, weekColumns, weekStart, windowFromForm,
  type Block, type PlannerTask, type Window,
} from '../../apps/web/src/features/planner/model';
import { weekBounds, weekDates } from '../../apps/web/src/features/planner/time';

const tz = 'Europe/Istanbul';
const task = (id: string, extra: Partial<PlannerTask> = {}): PlannerTask => ({ id, version: 1, title: `Task ${id}`, duration_minutes: 30, due_at: null, status: 'open', ...extra });
const block = (id: string, task_id: string, start_at: string, end_at: string): Block => ({ id, version: 1, task_id, start_at, end_at, source: 'manual', locked: true });
const window = (id: string, start_at: string, end_at: string): Window => ({ id, version: 1, start_at, end_at });

describe('planner model', () => {
  it('ends a block at start plus duration with millisecond precision', () => {
    expect(blockEnd('2026-12-14T06:00:00.000Z', 45)).toBe('2026-12-14T06:45:00.000Z');
  });

  it('builds a slot from the form in the profile timezone', () => {
    expect(slotFromForm('2026-12-14', '09:00', tz, 30)).toEqual({ ok: true, start_at: '2026-12-14T06:00:00.000Z', end_at: '2026-12-14T06:30:00.000Z' });
  });

  it('explains why a slot cannot be built', () => {
    expect(slotFromForm('2026-12-14', '09:00', tz, null)).toMatchObject({ ok: false, message: expect.stringContaining('duration') });
    expect(slotFromForm('', '09:00', tz, 30)).toMatchObject({ ok: false, message: 'Choose a date and a time.' });
    expect(slotFromForm('2026-03-08', '02:30', 'America/New_York', 30)).toMatchObject({ ok: false, message: expect.stringContaining('does not exist') });
    expect(slotFromForm('2026-11-01', '01:30', 'America/New_York', 30)).toMatchObject({ ok: false, message: expect.stringContaining('twice') });
  });

  it('builds an availability window and rejects an empty or backwards one', () => {
    expect(windowFromForm('2026-12-14', '09:00', '12:00', tz)).toEqual({ ok: true, start_at: '2026-12-14T06:00:00.000Z', end_at: '2026-12-14T09:00:00.000Z' });
    expect(windowFromForm('2026-12-14', '12:00', '12:00', tz)).toMatchObject({ ok: false, message: 'The end time must be after the start time.' });
    expect(windowFromForm('2026-12-14', '12:00', '09:00', tz)).toMatchObject({ ok: false });
    expect(windowFromForm('2026-12-14', '', '09:00', tz)).toMatchObject({ ok: false, message: 'Choose a date and a time.' });
  });

  it('warns only when a block ends after the deadline', () => {
    const due = '2026-12-14T07:00:00.000Z';
    expect(deadlineWarning(due, '2026-12-14T07:00:00.000Z', tz)).toBeNull();
    expect(deadlineWarning(due, '2026-12-14T07:30:00.000Z', tz)).toBe('This block ends after the deadline (Mon 14 Dec 10:00).');
    expect(deadlineWarning(null, '2026-12-14T07:30:00.000Z', tz)).toBeNull();
  });

  it('never loses a task: every open task is scheduled or unscheduled, and every block is listed', () => {
    const tasks = [task('a'), task('b'), task('c', { status: 'completed' })];
    const blocks = [block('1', 'a', '2026-12-14T06:00:00.000Z', '2026-12-14T06:30:00.000Z'), block('2', 'gone', '2026-12-15T06:00:00.000Z', '2026-12-15T06:30:00.000Z')];
    const { unscheduled, scheduled } = partitionTasks(tasks, blocks);
    expect(unscheduled.map((t) => t.id)).toEqual(['b']);
    expect(scheduled.map((s) => [s.block.id, s.task?.id ?? null])).toEqual([['1', 'a'], ['2', null]]);
  });

  it('puts windows and blocks on the local day they start and keeps the week in order', () => {
    const monday = '2026-12-14';
    const { from, to } = weekBounds(monday, tz);
    const columns = weekColumns(weekDates(monday), [window('w2', '2026-12-14T11:00:00.000Z', '2026-12-14T12:00:00.000Z'), window('w1', '2026-12-14T06:00:00.000Z', '2026-12-14T09:00:00.000Z')],
      [block('late', 'a', '2026-12-14T21:30:00.000Z', '2026-12-14T22:00:00.000Z'), block('mon', 'b', '2026-12-14T07:00:00.000Z', '2026-12-14T07:30:00.000Z'), block('next', 'c', '2026-12-21T07:00:00.000Z', '2026-12-21T07:30:00.000Z')], tz, from, to);
    expect(columns).toHaveLength(7);
    expect(columns[0]!.label).toBe('Mon 14 Dec');
    expect(columns[0]!.windows.map((w) => w.id)).toEqual(['w1', 'w2']);
    expect(columns[0]!.blocks.map((b) => b.id)).toEqual(['mon']);
    expect(columns[1]!.blocks.map((b) => b.id)).toEqual(['late']); // 00:30 on Tuesday in Istanbul
    expect(columns.flatMap((c) => c.blocks).map((b) => b.id)).not.toContain('next');
  });

  it('lists blocks outside the shown week', () => {
    const { from, to } = weekBounds('2026-12-14', tz);
    const blocks = [block('in', 'a', '2026-12-14T07:00:00.000Z', '2026-12-14T07:30:00.000Z'), block('out2', 'b', '2026-12-28T07:00:00.000Z', '2026-12-28T07:30:00.000Z'), block('out1', 'c', '2026-12-21T07:00:00.000Z', '2026-12-21T07:30:00.000Z')];
    expect(outsideWeek(blocks, from, to).map((b) => b.id)).toEqual(['out1', 'out2']);
  });

  it('moves between weeks from the current local date', () => {
    expect(weekStart('2026-12-16', 0)).toBe('2026-12-14');
    expect(weekStart('2026-12-16', 1)).toBe('2026-12-21');
    expect(weekStart('2026-12-16', -1)).toBe('2026-12-07');
  });

  it('turns API failures into readable messages', () => {
    const api = (code: string, detail: string | null = null) => ({ status: 409, code, detail, message: 'The request could not be completed.' });
    expect(explainError(api('TIME_CONFLICT', 'The block overlaps another task.'))).toEqual({ message: 'That time overlaps another block. Pick a free time.', refresh: false });
    expect(explainError(api('TIME_CONFLICT', 'The block must fit inside one availability window.')).message).toContain('availability');
    expect(explainError(api('TIME_CONFLICT', 'Acknowledge scheduling after the deadline.')).message).toContain('deadline');
    expect(explainError(api('TIME_CONFLICT', 'Availability conflicts with a window or saved block.')).message).toContain('Unschedule');
    expect(explainError(api('TIME_CONFLICT', 'Something new.')).message).toBe('Something new.');
    expect(explainError(api('TIME_CONFLICT')).message).toContain('conflicts');
    expect(explainError(api('VERSION_CONFLICT'))).toMatchObject({ refresh: true });
    expect(explainError(api('NOT_FOUND'))).toMatchObject({ refresh: true });
    expect(explainError(api('TIME_CONFLICT', 'The task already has a block.'))).toMatchObject({ refresh: true });
    expect(explainError(api('VALIDATION_ERROR')).message).toContain('Check');
    expect(explainError(new Error('Your session has expired. Please sign in again.')).message).toBe('Your session has expired. Please sign in again.');
  });
});
