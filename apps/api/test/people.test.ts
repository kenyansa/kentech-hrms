import {
  addDays,
  type EmployeeView,
  type FamilyView,
  type JobHistoryEntry,
  type JobOnDate,
  type Organisation, type Page } from '@hrms/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { backgroundDone, testInbox } from '../src/lib/email.ts';
import {
  addEmployee,
  addStaff,
  admin,
  type Client,
  forgetAttempts,
  linkFor,
  newClient,
  PASSWORD,
  resetDb,
  signIn,
  signUpOwner,
  TODAY,
} from './helpers.ts';

let owner: Client;
let hr: Awaited<ReturnType<typeof addStaff>>;
let manager: Awaited<ReturnType<typeof addStaff>>;
let member: Awaited<ReturnType<typeof addStaff>>;
let other: Awaited<ReturnType<typeof addStaff>>;
let org: Organisation;

const lastMonth = addDays(TODAY, -30);

beforeAll(async () => {
  await resetDb();
  owner = (await signUpOwner('Alpha', 'owner@alpha.example')).client;
  for (const name of ['Nairobi', 'Mombasa']) await owner.post('/api/v1/branches').send({ name }).expect(204);
  for (const name of ['Sales', 'Finance']) {
    await owner.post('/api/v1/departments').send({ name, parentId: '', approvedHeadcount: null }).expect(204);
  }
  org = (await owner.get('/api/v1/organisation').expect(200)).body as Organisation;
  hr = await addStaff(owner, 'hr_admin', 'Hawa');
  manager = await addStaff(owner, 'manager', 'Musa');
  const sales = { departmentId: departmentId('Sales'), managerId: manager.employeeId };
  member = await addStaff(owner, 'employee', 'Mercy', sales);
  other = await addStaff(owner, 'employee', 'Omar');
});
beforeEach(() => forgetAttempts());
afterAll(() => admin.$disconnect());

const departmentId = (name: string) => org.departments.find((d) => d.name === name)!.id;
const view = async (client: Client, id: string) =>
  (await client.get(`/api/v1/employees/${id}`).expect(200)).body as EmployeeView;

const job = (e: EmployeeView, more: object) => ({
  effectiveDate: TODAY,
  reason: 'Reorganisation',
  branchId: e.branch?.id ?? '',
  departmentId: e.department?.id ?? '',
  jobTitleId: e.jobTitle?.id ?? '',
  managerId: e.manager?.id ?? '',
  ...more,
});
const status = (more: object) => ({
  effectiveDate: TODAY,
  reason: 'As agreed',
  leavingReason: '',
  lastDay: '',
  leavingNotes: '',
  newManagerId: '',
  ...more,
});
const errorOf = (reply: { body: { error?: { code: string } } }) => reply.body.error?.code;

describe('who can see whom', () => {
  it('lets a manager see their team, and everyone see themselves', async () => {
    const names = async (client: Client) =>
      ((await client.get('/api/v1/employees').expect(200)).body as Page<{ name: string }>).items.map((e) => e.name);
    expect(await names(manager.client)).toEqual(['Mercy', 'Musa']);
    expect(await names(member.client)).toEqual(['Mercy']);
    expect(await names(hr.client)).toEqual(['Hawa', 'Mercy', 'Musa', 'Omar']);
  });

  it('includes people further down the line, not only direct reports', async () => {
    const below = await addEmployee(owner, { legalName: 'Zuri', managerId: member.employeeId });
    await manager.client.get(`/api/v1/employees/${below}`).expect(200);
  });

  it('answers 404 for anyone outside the scope', async () => {
    await manager.client.get(`/api/v1/employees/${other.employeeId}`).expect(404);
    await member.client.get(`/api/v1/employees/${manager.employeeId}`).expect(404);
    await member.client.get(`/api/v1/employees/${other.employeeId}/history`).expect(404);
  });

  it('shows everyone the directory, with work details only', async () => {
    const { body, text } = await member.client.get('/api/v1/directory').expect(200);
    expect((body as Page<unknown>).total).toBe(5);
    expect(text).not.toMatch(/staffNumber|dateOfBirth|status|personalEmail/);
    // Searching must not reveal what the directory does not show.
    const { staffNumber } = await view(hr.client, other.employeeId);
    const search = await member.client.get('/api/v1/directory').query({ search: staffNumber }).expect(200);
    expect((search.body as Page<unknown>).total).toBe(0);
  });
});

describe('sensitive details', () => {
  it('are encrypted, masked, and logged when shown in full', async () => {
    const id = other.employeeId;
    await hr.client.put(`/api/v1/employees/${id}/sensitive`).send({ kraPin: 'a012345678z' }).expect(204);
    expect((await admin.employee.findUniqueOrThrow({ where: { id } })).kraPin).toMatch(/^v1\./);
    expect((await view(hr.client, id)).sensitive).toMatchObject({ kraPin: '••••78Z', payment: null });
    const { body } = await hr.client.post(`/api/v1/employees/${id}/reveal`).send({ field: 'kraPin' }).expect(200);
    expect(body).toEqual({ value: 'A012345678Z' });
    expect(await admin.auditLog.count({ where: { action: 'employee.sensitive_viewed', entityId: id } })).toBe(1);
  });

  it('are hidden from the person’s manager', async () => {
    expect((await view(manager.client, member.employeeId)).sensitive).toBeNull();
    await manager.client.post(`/api/v1/employees/${member.employeeId}/reveal`).send({ field: 'kraPin' }).expect(404);
  });

  it('tell the employee when their payment details change, without saying what they are', async () => {
    const details = { payment: 'M-Pesa 0700123456' };
    await hr.client.put(`/api/v1/employees/${other.employeeId}/sensitive`).send(details).expect(204);
    await backgroundDone();
    const email = testInbox.findLast((m) => m.to === other.email)!;
    expect(email.subject).toMatch(/payment details have changed/);
    expect(email.text).not.toContain('0700123456');
  });

  it('never reach the audit log', async () => {
    const entries = await admin.auditLog.findMany();
    expect(JSON.stringify(entries)).not.toMatch(/0700123456|A012345678Z/);
  });
});

describe('HR', () => {
  it('cannot change their own record or job directly', async () => {
    const own = await view(hr.client, hr.employeeId);
    expect(own).toMatchObject({ isMe: true, canEdit: false });
    const id = hr.employeeId;
    const replies = [
      await hr.client.put(`/api/v1/employees/${id}/sensitive`).send({ payment: 'Mine' }),
      await hr.client.put(`/api/v1/employees/${id}`).send({ legalName: 'New Name' }),
      await hr.client.post(`/api/v1/employees/${id}/job`).send(job(own, { branchId: org.branches[0]!.id })),
      await hr.client.post(`/api/v1/employees/${id}/status`).send(status({ status: 'suspended' })),
    ];
    expect(replies.map(errorOf)).toEqual(Array(4).fill('not_yourself'));
  });

  it('is told when a staff number is taken', async () => {
    const { staffNumber } = await view(hr.client, other.employeeId);
    const reply = await hr.client.put(`/api/v1/employees/${member.employeeId}`).send({ staffNumber }).expect(409);
    expect(reply.body.error).toMatchObject({ code: 'staff_number_taken', fields: { staffNumber: expect.any(String) } });
  });
});

describe('job history', () => {
  it('keeps the old department for dates before a transfer', async () => {
    const id = member.employeeId;
    const before = await view(hr.client, id);
    const transfer = job(before, { departmentId: departmentId('Finance'), effectiveDate: lastMonth });
    await hr.client.post(`/api/v1/employees/${id}/job`).send(transfer).expect(204);
    expect((await view(hr.client, id)).department?.name).toBe('Finance');

    const on = async (date: string) => {
      const { job: then } = (await hr.client.get(`/api/v1/employees/${id}/job`).query({ on: date }).expect(200)).body as {
        job: JobOnDate | null;
      };
      return then?.department;
    };
    expect(await on(addDays(lastMonth, -1))).toBe('Sales');
    expect(await on(lastMonth)).toBe('Finance');
    expect(await on(TODAY)).toBe('Finance');
    expect(await on('2020-01-01')).toBeUndefined();

    const history = (await hr.client.get(`/api/v1/employees/${id}/history`).expect(200)).body as JobHistoryEntry[];
    expect(history[0]).toMatchObject({
      field: 'department',
      effectiveDate: lastMonth,
      from: 'Sales',
      to: 'Finance',
      reason: 'Reorganisation',
      changedBy: 'Hawa',
    });
  });

  it('refuses dates in the future, before the start, or before a recorded change', async () => {
    const id = member.employeeId;
    const now = await view(hr.client, id);
    const move = (effectiveDate: string) =>
      hr.client
        .post(`/api/v1/employees/${id}/job`)
        .send(job(now, { departmentId: departmentId('Sales'), effectiveDate }));
    expect(errorOf(await move(addDays(TODAY, 1)))).toBe('date_not_allowed');
    expect(errorOf(await move('2020-01-01'))).toBe('date_not_allowed');
    expect(errorOf(await move(addDays(lastMonth, -1)))).toBe('later_change');
  });

  it('refuses a loop in the reporting line, even from two changes at once', async () => {
    const boss = await view(owner, manager.employeeId);
    const loop = await hr.client
      .post(`/api/v1/employees/${manager.employeeId}/job`)
      .send(job(boss, { managerId: member.employeeId }));
    expect(errorOf(loop)).toBe('reporting_loop');

    const [a, b] = [await addEmployee(owner, { legalName: 'Aa' }), await addEmployee(owner, { legalName: 'Bb' })];
    const replies = await Promise.all([
      owner.post(`/api/v1/employees/${a}/job`).send(job(await view(owner, a), { managerId: b })),
      owner.post(`/api/v1/employees/${b}/job`).send(job(await view(owner, b), { managerId: a })),
    ]);
    expect(replies.map((r) => r.status).sort()).toEqual([204, 409]);
  });
});

describe('leaving', () => {
  it('needs someone to take over the team, then ends access and keeps the record', async () => {
    const boss = await addStaff(owner, 'manager', 'Lina');
    const [first, second] = [
      await addEmployee(owner, { legalName: 'First', managerId: boss.employeeId }),
      await addEmployee(owner, { legalName: 'Second', managerId: boss.employeeId }),
    ];
    const leave = (more = {}) =>
      hr.client
        .post(`/api/v1/employees/${boss.employeeId}/status`)
        .send(status({ status: 'exited', leavingReason: 'resignation', ...more }));
    expect(errorOf(await leave())).toBe('needs_new_manager');
    await boss.client.get('/api/v1/me').expect(200);

    // One of the team takes over, so they no longer report to anyone in it.
    await leave({ newManagerId: first }).expect(204);
    expect((await view(owner, second)).manager?.name).toBe('First');
    expect((await view(owner, first)).manager).toBeNull();
    await boss.client.get('/api/v1/me').expect(401);
    await newClient().post('/api/v1/auth/sign-in').send({ email: boss.email, password: PASSWORD }).expect(401);
    expect(await view(hr.client, boss.employeeId)).toMatchObject({ status: 'exited', lastDay: TODAY });

    // Rehiring gives access back and keeps the first period in the history.
    await hr.client.post(`/api/v1/employees/${boss.employeeId}/status`).send(status({ status: 'active' })).expect(204);
    await signIn(boss.email);
    expect(await view(hr.client, boss.employeeId)).toMatchObject({ startDate: TODAY, leavingReason: null });
    const past = await hr.client.get(`/api/v1/employees/${boss.employeeId}/job`).query({ on: lastMonth }).expect(200);
    expect(past.body.job.status).toBe('active');
  });

  it('only allows the steps in the plan', async () => {
    const id = await addEmployee(owner, { legalName: 'Steps', probationEnd: addDays(TODAY, 10) });
    const go = (next: string) => hr.client.post(`/api/v1/employees/${id}/status`).send(status({ status: next }));
    expect((await view(owner, id)).status).toBe('probation');
    expect(errorOf(await go('suspended'))).toBe('wrong_status');
    await go('active').expect(204);
    expect(errorOf(await go('probation'))).toBe('wrong_status');
  });

  it('cannot remove the last owner', async () => {
    const boss = await admin.user.findUniqueOrThrow({ where: { email: 'owner@alpha.example' } });
    const id = await addEmployee(owner, { legalName: 'Olive', userId: boss.id });
    const leave = status({ status: 'exited', leavingReason: 'other' });
    expect(errorOf(await hr.client.post(`/api/v1/employees/${id}/status`).send(leave))).toBe('owner_only');
    expect(errorOf(await owner.post(`/api/v1/employees/${id}/status`).send(leave))).toBe('last_owner');
    await owner.get('/api/v1/me').expect(200);
  });
});

it('suspends access unless the company allows it', async () => {
  const person = await addStaff(owner, 'employee', 'Sefu');
  await hr.client.post(`/api/v1/employees/${person.employeeId}/status`).send(status({ status: 'suspended' })).expect(204);
  await person.client.get('/api/v1/me').expect(401);
  const settings = (await owner.get('/api/v1/company').expect(200)).body as object;
  await owner.put('/api/v1/company').send({ ...settings, suspendedCanSignIn: true }).expect(204);
  await signIn(person.email);
  await owner.put('/api/v1/company').send(settings).expect(204);
});

it('invites a new employee, who starts work by accepting', async () => {
  const workEmail = 'nia@alpha.example';
  const id = await addEmployee(hr.client, { legalName: 'Nia', workEmail, invite: true, probationEnd: addDays(TODAY, 60) });
  expect((await view(hr.client, id)).status).toBe('invited');
  await newClient()
    .post('/api/v1/auth/password')
    .send({ token: await linkFor(workEmail), password: PASSWORD })
    .expect(204);
  const { client } = await signIn(workEmail);
  expect((await client.get('/api/v1/me').expect(200)).body.employeeId).toBe(id);
  expect((await view(client, id)).status).toBe('probation');
});

describe('family', () => {
  const person = { relationship: 'Child', phone: '', isNextOfKin: false, isDependant: true };

  it('keeps every submitted list of beneficiaries, and only accepts exactly 100%', async () => {
    const url = `/api/v1/employees/${member.employeeId}`;
    for (const [name, dateOfBirth] of [
      ['Tatu', '1990-05-01'],
      ['Juma', addDays(TODAY, -3000)],
    ]) {
      await member.client.post(`${url}/relatives`).send({ ...person, name, dateOfBirth }).expect(204);
    }
    const { people } = (await member.client.get(`${url}/family`).expect(200)).body;
    const submit = (first: number, second: number, guardianName = 'Tatu') =>
      member.client.post(`${url}/beneficiaries`).send({
        shares: [
          { personId: people[0].id, share: first, guardianName: '', guardianPhone: '' },
          { personId: people[1].id, share: second, guardianName, guardianPhone: '' },
        ],
      });
    await submit(5900, 4000).expect(400);
    expect(errorOf(await submit(6000, 4000, ''))).toBe('guardian_needed');
    await submit(6000, 4000).expect(204);
    await submit(5000, 5000).expect(204);
    // Someone removed later stays in the lists that name them.
    await member.client.delete(`/api/v1/relatives/${people[0].id}`).expect(204);
    const after = (await member.client.get(`${url}/family`).expect(200)).body as FamilyView;
    expect(after.beneficiaries.map((b) => b.version)).toEqual([2, 1]);
    expect(after.beneficiaries[1]!.shares[0]).toMatchObject({ name: 'Tatu', share: 6000 });
    expect(after.people).toHaveLength(1);
  });

  it('is private from managers and colleagues, and only the person or HR can change it', async () => {
    const url = `/api/v1/employees/${member.employeeId}`;
    await manager.client.get(`${url}/family`).expect(404);
    await other.client.get(`${url}/family`).expect(404);
    const contact = { name: 'Dad', relationship: 'Father', phone: '0711 222 333' };
    await other.client.post(`${url}/contacts`).send(contact).expect(404);
    await manager.client.post(`${url}/contacts`).send(contact).expect(404);
    await hr.client.post(`${url}/contacts`).send(contact).expect(204);
    const { contacts } = (await member.client.get(`${url}/family`).expect(200)).body;
    await other.client.delete(`/api/v1/contacts/${contacts[0].id}`).expect(404);
    await member.client.delete(`/api/v1/contacts/${contacts[0].id}`).expect(204);
  });
});
