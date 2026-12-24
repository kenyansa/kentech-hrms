const dateTime = new Intl.DateTimeFormat('en-KE', { dateStyle: 'medium', timeStyle: 'short' });

export const formatDateTime = (iso: string) => dateTime.format(new Date(iso));

const date = new Intl.DateTimeFormat('en-KE', { dateStyle: 'medium', timeZone: 'UTC' });

/** A date without a time, which is the same day everywhere. */
export const formatDate = (day: string | null) => (day ? date.format(new Date(day)) : '');

/** "3 Aug 2026", or "3 Aug 2026 to 7 Aug 2026". */
export const formatDates = ({ startsOn, endsOn, half }: { startsOn: string; endsOn: string; half?: string | null }) =>
  startsOn === endsOn
    ? `${formatDate(startsOn)}${half ? `, ${half}` : ''}`
    : `${formatDate(startsOn)} to ${formatDate(endsOn)}`;

/** 3333 hundredths becomes "33.33%". */
export const formatShare = (share: number) => `${share / 100}%`;

/** "hr_admin" and "leave.read" become "hr admin" and "leave read". */
export const words = (code: string) => code.replace(/[._]/g, ' ');
