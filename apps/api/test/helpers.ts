import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import {
  type BuiltInRole,
  type DocumentTypeView,
  type Me,
  type NewEmployeeInput,
  type Page,
  type RoleView,
  todayIn,
  type UserView,
} from '@hrms/shared';
import request from 'supertest';
import { expect } from 'vitest';
import { createApp } from '../src/app.ts';
import { PrismaClient } from '../src/generated/prisma/client.ts';
import { sendDueEmails } from '../src/worker/emails.ts';
import { backgroundDone, testInbox } from '../src/lib/email.ts';
import { codeFor, stepAt } from '../src/modules/auth/totp.ts';

export const ORIGIN = 'http://localhost:5174';
export const PASSWORD = 'maize kettle orbit';
export const app = createApp();

// Test data need not survive a crash, so do not wait for the disk.
const FAST = '-c TimeZone=UTC -c synchronous_commit=off';

/** Connects as the owner of the tables, which sees every company. For setup and checks only. */
export const admin = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.MIGRATE_DATABASE_URL, options: FAST }),
});

export async function resetDb() {
  await backgroundDone();
  testInbox.length = 0;
  // On nearly empty tables this is much faster than TRUNCATE.
  await admin.$transaction([
    admin.auditLog.deleteMany(),
    admin.userRole.deleteMany(),
    admin.company.deleteMany(),
    admin.rateLimit.deleteMany(),
  ]);
}

export const forgetAttempts = () => admin.rateLimit.deleteMany();

export const newClient = () => request.agent(app).set('Origin', ORIGIN);
export type Client = ReturnType<typeof newClient>;

/** Sends what is waiting, as the worker would. */
export async function sendAll() {
  await backgroundDone();
  while ((await sendDueEmails()) > 0);
}

export async function inbox(email: string) {
  await sendAll();
  return testInbox.filter((m) => m.to === email);
}

/** The token in the newest email to this address. */
export async function linkFor(email: string) {
  // Notifications have no token in them.
  const text = (await inbox(email)).findLast((m) => m.text.includes('#'))?.text ?? '';
  const token = /#(\S+)/.exec(text)?.[1];
  if (!token) throw new Error(`No link was sent to ${email}`);
  return token;
}

/** Moves the last used code out of the way, so a test need not wait 30 seconds for the next one. */
export const freshCode = async (email: string, secret: string) => {
  await admin.user.update({ where: { email }, data: { totpLastStep: 0 } });
  return codeFor(secret, stepAt(Date.now()));
};

export async function setUpTwoFactor(client: Client) {
  const { body: setup } = await client.post('/api/v1/auth/two-factor/setup').expect(200);
  const { body } = await client
    .post('/api/v1/auth/two-factor/enable')
    .send({ code: codeFor(setup.secret, stepAt(Date.now())) })
    .expect(200);
  return { secret: setup.secret as string, codes: body.codes as string[] };
}

export async function signIn(email: string, password = PASSWORD) {
  const client = newClient();
  const { body } = await client.post('/api/v1/auth/sign-in').send({ email, password }).expect(200);
  return { client, next: body.next as Me['next'] };
}

/** Signs up a company the way a real owner does, up to a working session. */
export async function signUpOwner(companyName: string, email: string, name = `${companyName} Owner`) {
  await newClient().post('/api/v1/auth/sign-up').send({ name, email, companyName, password: PASSWORD }).expect(204);
  await newClient()
    .post('/api/v1/auth/verify-email')
    .send({ token: await linkFor(email) })
    .expect(204);
  const { client, next } = await signIn(email);
  expect(next).toBe('set_up_two_factor');
  const { secret, codes } = await setUpTwoFactor(client);
  return { client, secret, codes, email };
}

export async function roleId(client: Client, builtIn: BuiltInRole) {
  const { body } = await client.get('/api/v1/roles').expect(200);
  return (body as RoleView[]).find((r) => r.builtIn === builtIn)!.id;
}

/** Invites someone, accepts for them, and returns their working session. */
export async function addUser(owner: Client, builtIn: BuiltInRole, email = `${builtIn}@example.com`) {
  const roleIds = [await roleId(owner, builtIn)];
  const { body } = await owner.post('/api/v1/users').send({ name: `Test ${builtIn}`, email, roleIds }).expect(200);
  await newClient()
    .post('/api/v1/auth/password')
    .send({ token: await linkFor(email), password: PASSWORD })
    .expect(204);
  const { client, next } = await signIn(email);
  if (next === 'set_up_two_factor') await setUpTwoFactor(client);
  return { client, id: body.id as string, email };
}

export async function findUser(client: Client, email: string) {
  const { body } = await client.get('/api/v1/users').query({ search: email }).expect(200);
  return (body as Page<UserView>).items[0]!;
}

export const TODAY = todayIn('Africa/Nairobi');

const PLACES = { branchId: '', departmentId: '', jobTitleId: '', managerId: '' };

/** Adds an employee record, without a login unless `userId` names one. Returns its ID. */
export async function addEmployee(
  hr: Client,
  { userId, ...input }: { legalName: string; userId?: string } & Partial<NewEmployeeInput>,
) {
  const { body } = await hr
    .post('/api/v1/employees')
    .send({
      staffNumber: randomUUID().slice(0, 8),
      workEmail: '',
      employmentType: 'permanent',
      startDate: '2024-01-15',
      probationEnd: '',
      invite: false,
      ...PLACES,
      ...input,
    })
    .expect(200);
  const id = body.id as string;
  if (userId) await hr.post(`/api/v1/employees/${id}/login`).send({ userId }).expect(204);
  return id;
}

/** Someone who can sign in and has an employee record. */
export async function addStaff(owner: Client, builtIn: BuiltInRole, name: string, more: Partial<NewEmployeeInput> = {}) {
  const user = await addUser(owner, builtIn, `${name.toLowerCase()}@alpha.example`);
  await admin.user.update({ where: { id: user.id }, data: { name } });
  const employeeId = await addEmployee(owner, { legalName: name, userId: user.id, ...more });
  await forgetAttempts();
  return { ...user, employeeId };
}

/** A small file that really is what it says. */
export const PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF');
export const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

export async function uploadDocument(client: Client, employeeId: string, query: Record<string, string>) {
  return client
    .post(`/api/v1/employees/${employeeId}/documents`)
    .query({ fileName: 'my id.pdf', ...query })
    .set('Content-Type', 'application/pdf')
    .send(PDF);
}

export async function documentTypeId(client: Client, name: string) {
  const { body } = await client.get('/api/v1/document-types').expect(200);
  return (body as DocumentTypeView[]).find((t) => t.name === name)!.id;
}
