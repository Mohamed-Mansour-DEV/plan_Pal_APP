import type { ScheduleBlock } from '../../api/types';
import { dayKey, groupByDay, newIdempotencyKey, planWindow } from '../time';

const block = (id: string, start: string): ScheduleBlock => ({
  id,
  owner_id: 'o',
  version: 1,
  task_id: 't',
  start_at: start,
  end_at: start,
  source: 'auto',
  locked: false,
});

describe('planner time helpers', () => {
  it('plans from the start of today for seven days', () => {
    const { from, to } = planWindow(new Date(2026, 11, 16, 15, 30));
    expect(new Date(from).getHours()).toBe(0);
    expect(new Date(to).getTime() - new Date(from).getTime()).toBe(7 * 24 * 60 * 60 * 1000 - 1);
  });

  it('groups blocks by day in start order', () => {
    const days = groupByDay([block('late', '2026-12-17T15:00:00'), block('next', '2026-12-18T09:00:00'), block('early', '2026-12-17T08:00:00')]);
    expect(days.map((day) => day.blocks.map((item) => item.id))).toEqual([['early', 'late'], ['next']]);
    expect(days[0]?.key).toBe(dayKey('2026-12-17T08:00:00'));
  });

  it('makes a fresh idempotency key each time', () => {
    expect(newIdempotencyKey()).not.toBe(newIdempotencyKey());
    expect(newIdempotencyKey().length).toBeGreaterThanOrEqual(20);
  });
});
