import { PrismaPg } from '@prisma/adapter-pg';
import { config } from '../config.ts';
import { PrismaClient } from '../generated/prisma/client.ts';

/**
 * Not for company data: outside withCompany, row-level security hides every company's rows.
 * Only the lookups below, attempt limits and the health check use it directly.
 */
export const db = new PrismaClient({
  // The driver sends dates in UTC without saying so. In any other time zone, PostgreSQL would read
  // them hours out, and a one-hour link could expire before it is sent.
  adapter: new PrismaPg({ connectionString: config.DATABASE_URL, options: '-c TimeZone=UTC' }),
});

export type Tx = Parameters<Parameters<typeof db.$transaction>[0]>[0];

/** The one way to reach company data. Everything inside sees and changes this company only. */
export const withCompany = <T>(companyId: string, work: (tx: Tx) => Promise<T>, { timeout = 15_000 } = {}) =>
  db.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.company_id', ${companyId}, true)`;
      return work(tx);
    },
    { timeout, maxWait: 10_000 },
  );

// Before the company is known, these find out which one it is.

export async function findLogin(email: string) {
  const [row] = await db.$queryRaw<{ company_id: string; user_id: string }[]>`SELECT * FROM find_login(${email})`;
  return row && { companyId: row.company_id, userId: row.user_id };
}

export async function findSession(tokenHash: string) {
  const [row] = await db.$queryRaw<
    { company_id: string; session_id: string }[]
  >`SELECT * FROM find_session(${tokenHash})`;
  return row && { companyId: row.company_id, sessionId: row.session_id };
}

export async function findEmailLink(tokenHash: string) {
  const [row] = await db.$queryRaw<
    { company_id: string; link_id: string }[]
  >`SELECT * FROM find_email_link(${tokenHash})`;
  return row && { companyId: row.company_id, linkId: row.link_id };
}

// For the worker, which works through the companies one at a time.

export const companiesForDailyJobs = async () =>
  (await db.$queryRaw<{ company_id: string; time_zone: string }[]>`SELECT * FROM companies_for_daily_jobs()`).map(
    (row) => ({ id: row.company_id, timeZone: row.time_zone }),
  );

export const companiesWithEmails = async () =>
  (await db.$queryRaw<{ company_id: string }[]>`SELECT * FROM companies_with_emails()`).map((row) => row.company_id);

export const companiesWithExports = async () =>
  (await db.$queryRaw<{ company_id: string }[]>`SELECT * FROM companies_with_exports()`).map((row) => row.company_id);

export const companiesWithSchedules = async () =>
  (await db.$queryRaw<{ company_id: string }[]>`SELECT * FROM companies_with_schedules()`).map((row) => row.company_id);

/** Frees an address held by a sign-up that nobody verified. */
export async function discardUnverifiedSignUp(client: Tx, email: string, olderThanHours: number) {
  await client.$executeRaw`SELECT discard_unverified_sign_up(${email}, make_interval(hours => ${olderThanHours}::int))`;
}
