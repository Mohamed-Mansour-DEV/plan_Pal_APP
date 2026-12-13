import { expect, it } from 'vitest';
import { localToUtc, localWeekBounds } from '../../apps/api/src/modules/domain/time.js';

it('resolves Istanbul task times and preserves fractional seconds', () => {
  expect(localToUtc('2026-01-01T01:15:10.123456','Europe/Istanbul')).toBe('2025-12-31T22:15:10.123456Z');
  expect(localToUtc('2026-01-01T01:15:10.5','Europe/Istanbul')).toBe('2025-12-31T22:15:10.500Z');
  expect(localToUtc('2026-01-01T01:15','Europe/Istanbul')).toBe('2025-12-31T22:15:00.000Z');
  expect(localWeekBounds(new Date('2026-01-04T21:00:00Z'),'Europe/Istanbul')).toEqual({
    from:'2026-01-04T21:00:00.000Z', to:'2026-01-11T21:00:00.000Z',
  });
});

it.each(['2026-02-29T12:00','2026-12-31T24:00','2026-03-01T01:00Z','2026-01-01T1:00 PM'])(
  'rejects malformed or normalized wall time %s', value => {
    expect(() => localToUtc(value,'UTC')).toThrow(RangeError);
  });

it.each([
  ['Europe/Berlin','2026-03-29T02:30','2026-10-25T02:30','2026-10-25T00:30','2026-10-25T01:30'],
  ['America/New_York','2026-03-08T02:30','2026-11-01T01:30','2026-11-01T05:30','2026-11-01T06:30'],
  ['Australia/Lord_Howe','2026-10-04T02:15','2026-04-05T01:45','2026-04-04T14:45','2026-04-04T15:15'],
] as const)('rejects gaps and requires a choice for folds in %s', (zone,gap,fold,first,last) => {
  expect(() => localToUtc(gap,zone,'later')).toThrow(/Nonexistent/);
  expect(() => localToUtc(fold,zone)).toThrow(/Ambiguous/);
  expect(localToUtc(fold,zone,'earlier')).toBe(first + ':00.000Z');
  expect(localToUtc(fold,zone,'later')).toBe(last + ':00.000Z');
});

it('computes both week boundaries independently across DST', () => {
  for (const [date,hours] of [['2026-03-29',167],['2026-10-25',169]] as const) {
    const { from,to } = localWeekBounds(new Date(date),'Europe/Berlin');
    expect(Date.parse(to) - Date.parse(from)).toBe(hours * 3600000);
  }
});

it('never fails when a local Monday midnight is skipped by a DST gap', () => {
  // Tehran 2021: Monday 22 March 00:00 (+03:30) jumped to 01:00 (+04:30).
  expect(localWeekBounds(new Date('2021-03-18T12:00:00Z'),'Asia/Tehran')).toEqual({
    from:'2021-03-14T20:30:00.000Z', to:'2021-03-21T20:30:00.000Z',
  });
  const next = localWeekBounds(new Date('2021-03-24T12:00:00Z'),'Asia/Tehran');
  expect(next.from).toBe('2021-03-21T20:30:00.000Z');
  expect(Date.parse(next.to) - Date.parse(next.from)).toBe(167 * 3600000);
});
