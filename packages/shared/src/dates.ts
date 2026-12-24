import { z } from 'zod';

/** A calendar date without a time, as "2026-12-24". */
export const dateOnly = z.iso.date('Enter a date');

/** An optional date from a form, where an empty box means none. */
export const optionalDate = z.union([z.literal('').transform(() => null), dateOnly]).nullable();

/** Today's date in a time zone, which may differ from the server's. */
export const todayIn = (timeZone: string, now = new Date()) =>
  // Sweden writes dates the ISO way.
  new Intl.DateTimeFormat('sv-SE', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);

export function addDays(date: string, days: number) {
  const result = new Date(`${date}T00:00:00Z`);
  result.setUTCDate(result.getUTCDate() + days);
  return result.toISOString().slice(0, 10);
}

const two = (number: number) => String(number).padStart(2, '0');
const isLeap = (year: number) => (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
const daysIn = (year: number, month: number) =>
  month === 2 ? (isLeap(year) ? 29 : 28) : [4, 6, 9, 11].includes(month) ? 30 : 31;

// Without Date objects, because working out balances calls this thousands of times.
/** The same day of the month some months later, or the last day of a month that is too short. */
export function addMonths(date: string, months: number) {
  const [oldYear, oldMonth, day] = date.split('-').map(Number) as [number, number, number];
  const total = oldYear * 12 + (oldMonth - 1) + months;
  const year = Math.floor(total / 12);
  const month = total - year * 12 + 1;
  return `${year}-${two(month)}-${two(Math.min(day, daysIn(year, month)))}`;
}

/** Whole years between two dates. */
export function ageOn(dateOfBirth: string, date: string) {
  const years = Number(date.slice(0, 4)) - Number(dateOfBirth.slice(0, 4));
  return date.slice(5) < dateOfBirth.slice(5) ? years - 1 : years;
}

/** Easter Sunday, by the method of Meeus, Jones and Butcher. */
function easter(year: number) {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
  const e = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - d - (c % 4)) % 7;
  const f = d + e - 7 * Math.floor((a + 11 * d + 22 * e) / 451) + 114;
  return `${year}-${String(Math.floor(f / 31)).padStart(2, '0')}-${String((f % 31) + 1).padStart(2, '0')}`;
}

/**
 * Kenya's public holidays whose dates are known ahead. One that falls on a Sunday moves to the next
 * day that is not already a holiday. Idd-ul-Fitr and any special holidays are announced each year,
 * so HR adds those.
 */
export function kenyanHolidays(year: number) {
  const sunday = easter(year);
  const holidays = [
    { date: `${year}-01-01`, name: 'New Year’s Day' },
    { date: addDays(sunday, -2), name: 'Good Friday' },
    { date: addDays(sunday, 1), name: 'Easter Monday' },
    { date: `${year}-05-01`, name: 'Labour Day' },
    { date: `${year}-06-01`, name: 'Madaraka Day' },
    { date: `${year}-10-10`, name: 'Mazingira Day' },
    { date: `${year}-10-20`, name: 'Mashujaa Day' },
    { date: `${year}-12-12`, name: 'Jamhuri Day' },
    { date: `${year}-12-25`, name: 'Christmas Day' },
    { date: `${year}-12-26`, name: 'Boxing Day' },
  ];
  const taken = new Set(holidays.map((h) => h.date));
  return holidays.map((holiday) => {
    if (new Date(`${holiday.date}T00:00:00Z`).getUTCDay() !== 0) return holiday;
    let date = addDays(holiday.date, 1);
    while (taken.has(date)) date = addDays(date, 1);
    taken.add(date);
    return { date, name: `${holiday.name} (observed)` };
  });
}
