import { NO_FILTERS } from '@hrms/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { routes } from '../src/app.ts';
import type { Resource, Route } from '../src/lib/route.ts';
import {
  addEmployee,
  addUser,
  admin,
  app,
  type Client,
  forgetAttempts,
  newClient,
  PASSWORD,
  resetDb,
  signIn,
  signUpOwner,
  uploadDocument,
} from './helpers.ts';
import request from 'supertest';

// Reads the list of routes itself, so a new route is checked here without anyone adding it.
// A new kind of record needs one line in `ids`: TypeScript asks for it.

let alpha: Client;
let beta: Client;
let powerless: Client;
let ids: Record<Resource, string>;

beforeAll(async () => {
  await resetDb();
  alpha = (await signUpOwner('Alpha', 'owner@alpha.example')).client;
  beta = (await signUpOwner('Beta', 'owner@beta.example')).client;
  const member = await addUser(alpha, 'employee', 'member@alpha.example');
  ids = await oneOfEach(member.id);

  const person = await addUser(alpha, 'employee', 'powerless@alpha.example');
  await admin.userRole.deleteMany({ where: { userId: person.id } });
  powerless = person.client;
});
beforeEach(() => forgetAttempts());
afterAll(() => admin.$disconnect());

/** One record of every kind in the first company. */
async function oneOfEach(user: string): Promise<Record<Resource, string>> {
  const { companyId } = await admin.user.findUniqueOrThrow({ where: { id: user } });
  const own = { companyId, name: 'Alpha thing' };
  const employee = await addEmployee(alpha, { legalName: 'Alpha Person', userId: user });
  const ofPerson = { ...own, employeeId: employee, relationship: 'Sister', phone: '0700 000 000' };
  const version = await admin.workflowVersion.findFirstOrThrow({ where: { companyId } });
  const type = await admin.documentType.findFirstOrThrow({ where: { companyId } });
  const upload = await uploadDocument(alpha, employee, { typeId: type.id });
  const [branch, department, jobTitle, schedule, holiday, contact, relative, standIn, approval] = await Promise.all([
    admin.branch.create({ data: own }),
    admin.department.create({ data: own }),
    admin.jobTitle.create({ data: own }),
    admin.workSchedule.create({ data: { ...own, workDays: [1] } }),
    admin.holiday.create({ data: { ...own, date: new Date('2026-12-25') } }),
    admin.emergencyContact.create({ data: ofPerson }),
    admin.relatedPerson.create({ data: ofPerson }),
    admin.approverStandIn.create({
      data: {
        companyId,
        userId: user,
        standInId: (await admin.user.findUniqueOrThrow({ where: { email: 'owner@alpha.example' } })).id,
        startsOn: new Date('2026-01-01'),
        endsOn: new Date('2026-01-02'),
      },
    }),
    admin.approvalRequest.create({
      data: { companyId, kind: 'profile_change', subjectId: employee, requesterId: user, versionId: version.id, step: 1 },
    }),
  ]);
  const leaveType = await admin.leaveType.findFirstOrThrow({ where: { companyId } });
  const leavePolicy = await admin.leavePolicy.findFirstOrThrow({ where: { companyId, typeId: leaveType.id } });
  const ofLeave = { companyId, typeId: leaveType.id, days: 100, date: new Date('2026-01-01') };
  const leaveBatch = await admin.leaveGrantBatch.create({ data: { ...ofLeave, reason: 'Alpha', people: 1, createdById: user } });
  const leaveRequest = await admin.leaveRequest.create({
    data: {
      companyId,
      employeeId: employee,
      typeId: leaveType.id,
      policyId: leavePolicy.id,
      startsOn: new Date('2026-12-01'),
      endsOn: new Date('2026-12-31'),
      days: 100,
      state: 'approved',
      requestedById: user,
    },
  });
  const category = await admin.expenseCategory.create({ data: own });
  const claim = await admin.claim.create({
    data: { companyId, employeeId: employee, title: 'Alpha trip', purpose: 'Alpha', state: 'approved', total: 100, approvedTotal: 100, createdById: user },
  });
  const claimLine = await admin.claimLine.create({
    data: { companyId, claimId: claim.id, categoryId: category.id, date: new Date('2026-12-01'), amount: 100, description: 'Alpha bus' },
  });
  const paymentBatch = await admin.paymentBatch.create({ data: { companyId, createdById: user } });
  const payment = await admin.payment.create({ data: { companyId, batchId: paymentBatch.id, employeeId: employee, amount: 100 } });
  const definition = { dataset: 'employees', columns: ['employee'], period: { name: 'today' }, filters: NO_FILTERS };
  const savedReport = await admin.savedReport.create({ data: { companyId, ownerId: user, name: 'Alpha report', definition } });
  const reportRun = await admin.reportRun.create({ data: { companyId, userId: user, name: 'Alpha report', definition, format: 'xlsx' } });
  const role = await admin.role.create({ data: own });
  const mySchedule = await admin.reportSchedule.create({
    data: { companyId, ownerId: user, savedId: savedReport.id, format: 'pdf', frequency: 'daily', weekday: 1, monthDay: 1, time: '07:00' },
  });
  return {
    role: role.id,
    mySchedule: mySchedule.id,
    mySavedReport: savedReport.id,
    reportExport: reportRun.id,
    expenseCategory: category.id,
    claim: claim.id,
    myClaim: claim.id,
    claimLine: claimLine.id,
    myClaimLine: claimLine.id,
    paymentBatch: paymentBatch.id,
    payment: payment.id,
    user,
    leaveType: leaveType.id,
    leavePolicy: leavePolicy.id,
    leaveBatch: leaveBatch.id,
    leaveRequest: leaveRequest.id,
    myLeaveRequest: leaveRequest.id,
    employee,
    editableEmployee: employee,
    document: upload.body.id as string,
    documentType: type.id,
    branch: branch.id,
    department: department.id,
    jobTitle: jobTitle.id,
    schedule: schedule.id,
    holiday: holiday.id,
    contact: contact.id,
    relative: relative.id,
    standIn: standIn.id,
    approval: approval.id,
  };
}

const call = (client: Client, { method, path, resource }: Route) => {
  const url = `/api/v1${path.replace(':id', resource ? ids[resource] : '')}`;
  return client[method](url).send(method === 'get' ? undefined : {});
};

const label = (route: Route) => `${route.method.toUpperCase()} ${route.path}`;
const named = (list: Route[]) => list.map((route) => [label(route), route] as const);

const closed = routes.filter((r) => r.access !== 'public');
const needsPermission = closed.filter((r) => r.access !== 'password' && r.access !== 'signed-in');

it('knows which routes are public', () => {
  // Making a route public should be a deliberate change to this list.
  expect(routes.filter((r) => r.access === 'public').map(label).sort()).toEqual([
    'POST /auth/forgotten-password',
    'POST /auth/link',
    'POST /auth/password',
    'POST /auth/sign-in',
    'POST /auth/sign-up',
    'POST /auth/verification-email',
    'POST /auth/verify-email',
  ]);
});

it.each(named(closed))('%s refuses someone without a session', async (_name, route) => {
  const { status, body } = await call(newClient(), route);
  expect([status, body.error?.code]).toEqual([401, 'not_signed_in']);
});

it.each(named(closed.filter((r) => r.access !== 'password')))(
  '%s refuses someone who has not given their second factor',
  async (_name, route) => {
    const { client, next } = await signIn('owner@alpha.example', PASSWORD);
    expect(next).toBe('enter_code');
    const { status, body } = await call(client, route);
    expect([status, body.error?.code]).toEqual([401, 'not_signed_in']);
  },
);

it.each(named(needsPermission))('%s refuses someone without the permission', async (_name, route) => {
  const { status, body } = await call(powerless, route);
  expect([status, body.error?.code]).toEqual([403, 'forbidden']);
});

it.each(named(closed.filter((r) => r.resource)))(
  '%s hides records from another company',
  async (_name, route) => {
    const { status, body } = await call(beta, route);
    expect([status, body.error?.code]).toEqual([404, 'not_found']);
  },
);

describe('reading from another company', () => {
  it.each(named(closed.filter((r) => r.method === 'get' && !r.resource)))(
    '%s shows nothing of the first company',
    async (_name, route) => {
      const { status, text } = await call(beta, route);
      expect(status).toBe(200);
      expect(text.toLowerCase()).not.toContain('alpha');
      for (const id of Object.values(ids)) expect(text).not.toContain(id);
    },
  );
});

it.each(named(routes.filter((r) => r.method !== 'get')))('%s refuses other websites', async (_name, route) => {
  for (const origin of [undefined, 'https://evil.example']) {
    const url = `/api/v1${route.path.replace(':id', ids.user)}`;
    const sent = request(app)[route.method](url);
    const { status, body } = await (origin ? sent.set('Origin', origin) : sent).send({});
    expect([status, body.error?.code]).toEqual([403, 'bad_origin']);
  }
});
