const dateTime = new Intl.DateTimeFormat('en-KE', { dateStyle: 'medium', timeStyle: 'short' });

export const formatDateTime = (iso: string) => dateTime.format(new Date(iso));

const date = new Intl.DateTimeFormat('en-KE', { dateStyle: 'medium', timeZone: 'UTC' });

/** A date without a time, which is the same day everywhere. */
export const formatDate = (day: string | null) => (day ? date.format(new Date(day)) : '');

/** 3333 hundredths becomes "33.33%". */
export const formatShare = (share: number) => `${share / 100}%`;

/** "hr_admin" and "leave.read" become "hr admin" and "leave read". */
export const words = (code: string) => code.replace(/[._]/g, ' ');
