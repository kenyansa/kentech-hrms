import { z } from 'zod';
import { addDays, dateOnly, todayIn } from './dates.ts';
import type { PersonRef } from './people.ts';
import { REPORT_FORMATS, type ReportFormat, reportSource, type ReportSource } from './reports.ts';

export const FREQUENCIES = ['daily', 'weekly', 'monthly', 'last_working_day'] as const;
export type Frequency = (typeof FREQUENCIES)[number];

const timing = z.object({
  frequency: z.enum(FREQUENCIES),
  /** Monday is 1. Used by weekly ones. */
  weekday: z.coerce.number().int().min(1).max(7),
  /** Up to 28, so that no month is left out. Used by monthly ones. */
  monthDay: z.coerce.number().int().min(1).max(28, 'Choose a day up to 28, or the last working day'),
  /** In the company's time zone. */
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Enter a time'),
});
export type Timing = z.infer<typeof timing>;

export const reportScheduleInput = timing.extend({
  report: reportSource.shape.report.refine((report) => report.kind !== 'custom', 'Save the report first'),
  period: reportSource.shape.period,
  filters: reportSource.shape.filters,
  format: z.enum(REPORT_FORMATS),
  recipientIds: z.array(z.uuid()).min(1, 'Choose at least one person').max(100),
});
export type ReportScheduleInput = z.infer<typeof reportScheduleInput>;
export const schedulePauseInput = z.object({ paused: z.boolean() });

/** The moment when clocks in a time zone show this date and time. */
export function momentIn(timeZone: string, date: string, time: string) {
  const wanted = Date.parse(`${dateOnly.parse(date)}T${time}:00Z`);
  const clock = new Intl.DateTimeFormat('sv-SE', { timeZone, dateStyle: 'short', timeStyle: 'medium' });
  const offset = (at: number) => Date.parse(`${clock.format(at).replace(' ', 'T')}Z`) - at;
  // The offset is looked up twice, because it may change between the first guess and the answer.
  return new Date(wanted - offset(wanted - offset(wanted)));
}

/** When a schedule runs next. Null if there is no such day, which takes a company that never works. */
export function nextRun(schedule: Timing, after: Date, timeZone: string, isWorkingDay: (date: string) => boolean): Date | null {
  const isLastWorkingDay = (date: string) => {
    if (!isWorkingDay(date)) return false;
    for (let day = addDays(date, 1); day.slice(0, 7) === date.slice(0, 7); day = addDays(day, 1)) if (isWorkingDay(day)) return false;
    return true;
  };
  const suits: Record<Frequency, (date: string) => boolean> = {
    daily: () => true,
    weekly: (date) => (new Date(date).getUTCDay() || 7) === schedule.weekday,
    monthly: (date) => Number(date.slice(8)) === schedule.monthDay,
    last_working_day: isLastWorkingDay,
  };
  let date = todayIn(timeZone, after);
  for (let i = 0; i < 100; i++, date = addDays(date, 1)) {
    if (!suits[schedule.frequency](date)) continue;
    const at = momentIn(timeZone, date, schedule.time);
    if (at > after) return at;
  }
  return null;
}

export type PauseReason = 'by_owner' | 'no_access' | 'report_changed';

export interface ScheduleRow extends Timing {
  id: string;
  name: string;
  report: ReportSource['report'];
  period: ReportSource['period'];
  filters: ReportSource['filters'];
  format: ReportFormat;
  recipients: PersonRef[];
  /** Null while it is paused. */
  nextRunAt: string | null;
  paused: PauseReason | null;
}
export interface ScheduleRun {
  id: string;
  at: string;
  to: string;
  state: 'waiting' | 'ready' | 'failed';
}

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
export const WEEKDAY_OPTIONS = DAYS.map((name, i) => [String(i + 1), name] as const);
export const timingText = ({ frequency, weekday, monthDay, time }: Timing) =>
  ({
    daily: `Every day at ${time}`,
    weekly: `Every ${DAYS[weekday - 1]} at ${time}`,
    monthly: `On day ${monthDay} of each month at ${time}`,
    last_working_day: `On the last working day of each month at ${time}`,
  })[frequency];

/** A figure on the home page, and the standard report that it comes from. */
export interface HomeFigure {
  report: string;
  label: string;
  /** As text, with its currency if it is money. */
  value: string;
}
export interface HomeFigures {
  figures: HomeFigure[];
  /** This month's claims by category. Null for people who do not see claims. */
  spending: { name: string; amount: string }[] | null;
}
