/** Calendar dates travel as "2026-12-24". Prisma wants a Date at midnight UTC for a date column. */
export const toDate = (date: string) => new Date(`${date}T00:00:00Z`);
export const toDateOrNull = (date: string | null) => (date === null ? null : toDate(date));
export const fromDate = (date: Date) => date.toISOString().slice(0, 10);
export const fromDateOrNull = (date: Date | null) => (date === null ? null : fromDate(date));
