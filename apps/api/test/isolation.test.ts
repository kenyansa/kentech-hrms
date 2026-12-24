import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { db, withCompany } from '../src/lib/db.ts';
import { addUser, admin, resetDb, signUpOwner } from './helpers.ts';

let alphaId: string;
let betaId: string;

beforeAll(async () => {
  await resetDb();
  const alpha = await signUpOwner('Alpha', 'owner@alpha.example');
  await signUpOwner('Beta', 'owner@beta.example');
  await addUser(alpha.client, 'employee', 'member@alpha.example');
  const companies = await admin.company.findMany();
  alphaId = companies.find((c) => c.name === 'Alpha')!.id;
  betaId = companies.find((c) => c.name === 'Beta')!.id;
});
afterAll(() => admin.$disconnect());

describe('row-level security', () => {
  it('connects as a user that owns nothing and cannot bypass it', async () => {
    const [role] = await db.$queryRaw<object[]>`
      SELECT rolsuper, rolbypassrls,
        (SELECT count(*)::int FROM pg_class WHERE relowner = r.oid) AS owned
      FROM pg_roles r WHERE rolname = current_user`;
    expect(role).toEqual({ rolsuper: false, rolbypassrls: false, owned: 0 });
  });

  it('protects every table, now and in future migrations', async () => {
    const tables = await admin.$queryRaw<{ name: string; safe: boolean }[]>`
      SELECT c.relname::text AS name, c.relrowsecurity AND EXISTS (
        SELECT FROM pg_policy p WHERE p.polrelid = c.oid
          AND pg_get_expr(p.polqual, p.polrelid) LIKE '%current_company_id()%'
          AND pg_get_expr(p.polwithcheck, p.polrelid) LIKE '%current_company_id()%') AS safe
      FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p')`;
    // These hold no company data. Adding a name here needs a good reason.
    const unsafe = tables.filter((t) => !t.safe).map((t) => t.name);
    expect(unsafe.sort()).toEqual(['_prisma_migrations', 'heartbeat', 'rate_limit']);
  });

  it('returns nothing from another company when a query forgets the company filter', async () => {
    const users = await withCompany(betaId, (tx) => tx.user.findMany());
    expect(users.map((u) => u.email)).toEqual(['owner@beta.example']);
    const raw = await withCompany(betaId, (tx) => tx.$queryRaw<{ company_id: string }[]>`SELECT * FROM audit_log`);
    expect(new Set(raw.map((r) => r.company_id))).toEqual(new Set([betaId]));
  });

  it('returns nothing at all when no company is set', async () => {
    expect(await db.user.findMany()).toEqual([]);
    expect(await db.company.findMany()).toEqual([]);
  });

  it('does not carry a company over to the next transaction', async () => {
    await withCompany(alphaId, (tx) => tx.user.count());
    const counts = await Promise.all(Array.from({ length: 20 }, () => db.user.count()));
    expect(new Set(counts)).toEqual(new Set([0]));
  });

  it('refuses to write into another company', async () => {
    const row = { companyId: alphaId, name: 'Spy', email: 'spy@beta.example' };
    await expect(withCompany(betaId, (tx) => tx.user.create({ data: row }))).rejects.toThrow();
    const { count } = await withCompany(betaId, (tx) => tx.user.updateMany({ data: { name: 'Changed' } }));
    expect(count).toBe(1);
  });
});

it('uses UTC whatever the server is set to, so times are not read hours out', async () => {
  expect(await db.$queryRaw`SELECT current_setting('TimeZone') AS zone`).toEqual([{ zone: 'UTC' }]);
  const at = new Date('2026-12-24T09:00:00Z');
  expect(await db.$queryRaw`SELECT ${at}::timestamptz = '2026-12-24T09:00:00Z' AS same`).toEqual([{ same: true }]);
});

it('refuses links across companies, even to the owner of the tables', async () => {
  const [alphaUser, betaRole] = await Promise.all([
    admin.user.findFirstOrThrow({ where: { companyId: alphaId } }),
    admin.role.findFirstOrThrow({ where: { companyId: betaId } }),
  ]);
  for (const companyId of [alphaId, betaId]) {
    await expect(
      admin.userRole.create({ data: { companyId, userId: alphaUser.id, roleId: betaRole.id } }),
    ).rejects.toMatchObject({ code: 'P2003' });
  }
});

it('lets the app add to the audit log and sign-in history, but never change them', async () => {
  for (const table of ['audit_log', 'sign_in_event']) {
    for (const sql of [`UPDATE ${table} SET created_at = now()`, `DELETE FROM ${table}`, `TRUNCATE ${table}`]) {
      await expect(withCompany(alphaId, (tx) => tx.$executeRawUnsafe(sql))).rejects.toThrow(/permission denied/);
    }
  }
});
