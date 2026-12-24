const dateTime = new Intl.DateTimeFormat('en-KE', { dateStyle: 'medium', timeStyle: 'short' });

export const formatDateTime = (iso: string) => dateTime.format(new Date(iso));

/** "hr_admin" and "leave.read" become "hr admin" and "leave read". */
export const words = (code: string) => code.replace(/[._]/g, ' ');
