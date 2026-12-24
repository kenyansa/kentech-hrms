import { expect, it } from 'vitest';
import { momentIn, nextRun, type Timing } from './schedules.ts';

const NAIROBI = 'Africa/Nairobi';
const base: Timing = { frequency: 'daily', weekday: 1, monthDay: 1, time: '07:00' };
const weekdays = (date: string) => ![0, 6].includes(new Date(date).getUTCDay());
const next = (more: Partial<Timing>, after: string, works = weekdays, zone = NAIROBI) => nextRun({ ...base, ...more }, new Date(after), zone, works)?.toISOString();

it('runs at the time that clocks in the company show', () => {
  expect(next({}, '2026-12-24T03:59:00Z')).toBe('2026-12-24T04:00:00.000Z');
  // At the very moment it ran, the next one is tomorrow.
  expect(next({}, '2026-12-24T04:00:00Z')).toBe('2026-12-25T04:00:00.000Z');
  // Already Friday in Nairobi, though still Thursday in UTC.
  expect(next({ time: '00:30' }, '2026-12-24T21:00:00Z')).toBe('2026-12-24T21:30:00.000Z');
});

it('follows clocks that change for summer', () => {
  expect(momentIn('Europe/London', '2026-03-28', '07:00').toISOString()).toBe('2026-03-28T07:00:00.000Z');
  expect(momentIn('Europe/London', '2026-03-29', '07:00').toISOString()).toBe('2026-03-29T06:00:00.000Z');
  expect(momentIn('America/New_York', '2026-11-01', '00:30').toISOString()).toBe('2026-11-01T04:30:00.000Z');
});

it('finds the next weekday and the next day of the month', () => {
  expect(next({ frequency: 'weekly', weekday: 1 }, '2026-12-24T09:00:00Z')).toBe('2026-12-28T04:00:00.000Z');
  expect(next({ frequency: 'weekly', weekday: 7 }, '2026-12-24T09:00:00Z')).toBe('2026-12-27T04:00:00.000Z');
  expect(next({ frequency: 'monthly', monthDay: 5 }, '2026-12-24T09:00:00Z')).toBe('2027-01-05T04:00:00.000Z');
});

it('finds the last working day, past weekends and holidays', () => {
  // 31 January 2027 is a Sunday.
  expect(next({ frequency: 'last_working_day' }, '2027-01-02T00:00:00Z')).toBe('2027-01-29T04:00:00.000Z');
  const holiday = (date: string) => weekdays(date) && date !== '2027-01-29';
  expect(next({ frequency: 'last_working_day' }, '2027-01-02T00:00:00Z', holiday)).toBe('2027-01-28T04:00:00.000Z');
  // Once it has run, it waits for the next month.
  expect(next({ frequency: 'last_working_day' }, '2027-01-29T04:00:00Z')).toBe('2027-02-26T04:00:00.000Z');
  expect(next({ frequency: 'last_working_day' }, '2027-01-02T00:00:00Z', () => false)).toBeUndefined();
});
