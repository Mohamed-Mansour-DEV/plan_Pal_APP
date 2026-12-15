import { describe, expect, it } from 'vitest';
import { localWeekBounds } from '../../apps/api/src/modules/domain/time';
import {
  addDays, isValidTimezone, localClock, localDate, localToUtc, mondayOf, startOfLocalDay, stampLabel, weekBounds, weekDates, zoneLabel,
} from '../../apps/web/src/features/planner/time';

describe('planner time', () => {
  it('turns a local wall time into the UTC instant of the profile timezone', () => {
    expect(localToUtc('2026-12-14T09:00', 'Europe/Istanbul')).toEqual({ ok: true, value: '2026-12-14T06:00:00.000Z' });
    expect(localToUtc('2026-07-01T09:00', 'America/New_York')).toEqual({ ok: true, value: '2026-07-01T13:00:00.000Z' });
    expect(localToUtc('2026-12-14T09:00', 'UTC')).toEqual({ ok: true, value: '2026-12-14T09:00:00.000Z' });
  });

  it('refuses a time that does not exist or happens twice, and malformed input', () => {
    expect(localToUtc('2026-03-08T02:30', 'America/New_York')).toEqual({ ok: false, error: 'nonexistent' });
    expect(localToUtc('2026-11-01T01:30', 'America/New_York')).toEqual({ ok: false, error: 'ambiguous' });
    expect(localToUtc('2026-02-30T09:00', 'UTC')).toEqual({ ok: false, error: 'invalid' });
    expect(localToUtc('', 'UTC')).toEqual({ ok: false, error: 'invalid' });
    expect(localToUtc('2026-12-14T24:00', 'UTC')).toEqual({ ok: false, error: 'invalid' });
  });

  it('reads the local date and clock of an instant, across midnight', () => {
    expect(localDate('2026-12-14T21:30:00.000Z', 'Europe/Istanbul')).toBe('2026-12-15');
    expect(localClock('2026-12-14T21:30:00.000Z', 'Europe/Istanbul')).toBe('00:30');
    expect(localDate('2026-12-14T21:30:00.000Z', 'UTC')).toBe('2026-12-14');
    expect(localClock('2026-12-14T06:00:00.123456Z', 'Europe/Istanbul')).toBe('09:00');
  });

  it('finds the Monday and the seven dates of a week', () => {
    expect(mondayOf('2026-12-14')).toBe('2026-12-14');
    expect(mondayOf('2026-12-20')).toBe('2026-12-14');
    expect(mondayOf('2026-12-21')).toBe('2026-12-21');
    expect(addDays('2026-12-28', 7)).toBe('2027-01-04');
    expect(weekDates('2026-12-28')).toEqual(['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03']);
  });

  it('computes week bounds in the profile timezone, including a week with a clock change', () => {
    expect(weekBounds('2026-12-14', 'Europe/Istanbul')).toEqual({ from: '2026-12-13T21:00:00.000Z', to: '2026-12-20T21:00:00.000Z' });
    expect(weekBounds('2026-03-02', 'America/New_York')).toEqual({ from: '2026-03-02T05:00:00.000Z', to: '2026-03-09T04:00:00.000Z' });
  });

  it('starts a day at the first instant after a skipped midnight', () => {
    expect(startOfLocalDay('2018-11-04', 'America/Sao_Paulo')).toBe('2018-11-04T03:00:00.000Z');
  });

  it('agrees with the API week bounds for several zones and weeks', () => {
    for (const timezone of ['UTC', 'Europe/Istanbul', 'America/New_York', 'Australia/Lord_Howe', 'Pacific/Auckland', 'America/Sao_Paulo', 'Asia/Kolkata']) {
      for (let monday = '2026-01-05'; monday < '2027-01-01'; monday = addDays(monday, 7)) {
        expect(weekBounds(monday, timezone), `${timezone} ${monday}`).toEqual(localWeekBounds(new Date(`${monday}T12:00:00Z`), timezone));
      }
    }
  });

  it('labels the timezone and instants for display', () => {
    expect(zoneLabel('Europe/Istanbul', Date.parse('2026-12-14T12:00:00Z'))).toBe('Europe/Istanbul (UTC+03:00)');
    expect(zoneLabel('UTC')).toBe('UTC (UTC+00:00)');
    expect(zoneLabel('America/New_York', Date.parse('2026-07-01T12:00:00Z'))).toBe('America/New_York (UTC-04:00)');
    expect(stampLabel('2026-12-14T06:00:00.000Z', 'Europe/Istanbul')).toBe('Mon 14 Dec 09:00');
    expect(isValidTimezone('Europe/Istanbul')).toBe(true);
    expect(isValidTimezone('Not/AZone')).toBe(false);
  });
});
