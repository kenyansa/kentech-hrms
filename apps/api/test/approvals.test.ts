import { addDays, type ApprovalRow, type ApprovalView, type EmployeeView, type Page } from '@hrms/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addEmployee, addStaff, admin, type Client, forgetAttempts, resetDb, roleId, signUpOwner, TODAY } from './helpers.ts';

type Staff = Awaited<ReturnType<typeof addStaff>>;
let owner: Client;
let hr: Staff;
let manager: Staff;
let member: Staff;
let deputy: Staff;

beforeAll(async () => {
  await resetDb();
  owner = (await signUpOwner('Alpha', 'owner@alpha.example')).client;
  hr = await addStaff(owner, 'hr_admin', 'Hawa');
  manager = await addStaff(owner, 'manager', 'Musa');
  member = await addStaff(owner, 'employee', 'Mercy', { managerId: manager.employeeId });
  deputy = await addStaff(owner, 'employee', 'Dalia');
});
beforeEach(() => forgetAttempts());
afterAll(() => admin.$disconnect());

/** The manager first, then HR. */
const useTwoSteps = async () => {
  const step = { roleId: '', userId: '', minimum: null };
  const steps = [
    { ...step, approver: 'line_manager' },
    { ...step, approver: 'role', roleId: await roleId(owner, 'hr_admin') },
  ];
  await owner.put('/api/v1/workflows/profile_change').send({ steps }).expect(204);
};

const ask = (who: Staff, changes: object) => who.client.put('/api/v1/me/profile-change').send(changes);
const inbox = async (client: Client) =>
  ((await client.get('/api/v1/approvals').expect(200)).body as Page<ApprovalRow>).items;
const mine = async (who: Staff) =>
  ((await who.client.get('/api/v1/approvals?view=mine').expect(200)).body as Page<ApprovalRow>).items[0]!;
const open = async (client: Client, id: string) =>
  (await client.get(`/api/v1/approvals/${id}`).expect(200)).body as ApprovalView;
const decide = (client: Client, id: string, step: number, decision: string, comment = '') =>
  client.post(`/api/v1/approvals/${id}/decision`).send({ decision, comment, step });
const nameOf = async (who: Staff) =>
  ((await who.client.get(`/api/v1/employees/${who.employeeId}`).expect(200)).body as EmployeeView).legalName;

describe('with two steps', () => {
  beforeAll(useTwoSteps);

  it('goes from the manager to HR, and changes the record only at the end', async () => {
    await ask(member, { legalName: 'Mercy Wanjiku' }).expect(204);
    const { id, waitingFor } = await mine(member);
    expect(waitingFor).toEqual(['Musa']);
    expect(await inbox(hr.client)).toEqual([]);
    // HR may look, but it is not their turn.
    await decide(hr.client, id, 1, 'approved').expect(403);

    await decide(manager.client, id, 1, 'approved').expect(204);
    expect(await nameOf(member)).toBe('Mercy');
    expect((await inbox(hr.client)).map((r) => r.id)).toEqual([id]);
    await decide(hr.client, id, 2, 'approved', 'Seen the deed poll').expect(204);
    expect(await nameOf(member)).toBe('Mercy Wanjiku');
    const { state, actions } = await open(member.client, id);
    expect(state).toBe('approved');
    expect(actions.map((a) => [a.action, a.by, a.comment])).toEqual([
      ['submitted', 'Mercy Wanjiku', null],
      ['approved', 'Musa', null],
      ['approved', 'Hawa', 'Seen the deed poll'],
    ]);
  });

  it('can be returned, corrected and sent round again from the start', async () => {
    await ask(member, { nationality: 'Kenyaa' }).expect(204);
    const { id } = await mine(member);
    await decide(manager.client, id, 1, 'approved').expect(204);
    await decide(hr.client, id, 2, 'returned').expect(400);
    await decide(hr.client, id, 2, 'returned', 'Check the spelling').expect(204);
    const { body } = await member.client.get('/api/v1/me/profile-change').expect(200);
    expect(body.request).toMatchObject({ state: 'returned', comment: 'Check the spelling', changes: { nationality: 'Kenyaa' } });
    await ask(member, { nationality: 'Kenyan' }).expect(204);
    expect((await mine(member)).waitingFor).toEqual(['Musa']);
    await decide(manager.client, id, 1, 'approved').expect(204);
    await decide(hr.client, id, 2, 'approved').expect(204);
    expect(await admin.employee.findUniqueOrThrow({ where: { id: member.employeeId } })).toMatchObject({ nationality: 'Kenyan' });
  });

  it('can be rejected, which changes nothing and allows a new request', async () => {
    await ask(member, { legalName: 'Queen' }).expect(204);
    const { id } = await mine(member);
    await ask(member, { legalName: 'Another' }).expect(409);
    await decide(manager.client, id, 1, 'rejected', 'Not your name').expect(204);
    expect(await nameOf(member)).toBe('Mercy Wanjiku');
    await decide(manager.client, id, 1, 'approved').expect(409);
    await ask(member, { sex: 'female' }).expect(204);
    await member.client.post(`/api/v1/approvals/${(await mine(member)).id}/withdrawal`).expect(204);
  });

  it('counts one decision when two arrive together', async () => {
    await ask(member, { dateOfBirth: '1990-01-01' }).expect(204);
    const { id } = await mine(member);
    const replies = await Promise.all([
      decide(manager.client, id, 1, 'approved'),
      decide(manager.client, id, 1, 'rejected', 'No, wait'),
    ]);
    expect(replies.map((r) => r.status).sort()).toEqual([204, 409]);
    await admin.approvalRequest.update({ where: { id }, data: { state: 'withdrawn' } });
  });

  it('hides sensitive values from a manager and shows them to HR, which is logged', async () => {
    await ask(member, { payment: 'M-Pesa 0722000111' }).expect(204);
    const { id, summary } = await mine(member);
    expect(summary).toBe('Bank account or M-Pesa number');
    expect((await open(manager.client, id)).details[0]).toMatchObject({ from: 'Hidden', to: 'Hidden' });
    await decide(manager.client, id, 1, 'approved').expect(204);
    expect((await open(hr.client, id)).details[0]).toMatchObject({ from: null, to: 'M-Pesa 0722000111' });
    expect(
      await admin.auditLog.count({ where: { action: 'employee.sensitive_viewed', entityId: member.employeeId } }),
    ).toBe(1);
    const { changes } = await admin.profileChange.findFirstOrThrow({ orderBy: { createdAt: 'desc' } });
    expect(changes).toMatch(/^v1\./);
    await decide(hr.client, id, 2, 'approved').expect(204);
  });

  it('finishes on the workflow it started with', async () => {
    await ask(member, { nationality: 'Ugandan' }).expect(204);
    const { id } = await mine(member);
    const steps = [{ approver: 'role', roleId: await roleId(owner, 'owner'), userId: '', minimum: null }];
    await owner.put('/api/v1/workflows/profile_change').send({ steps }).expect(204);
    await decide(manager.client, id, 1, 'approved').expect(204);
    await decide(hr.client, id, 2, 'approved').expect(204);
    await useTwoSteps();
  });
});

describe('a stand-in', () => {
  const name = (startsOn: string, endsOn: string) =>
    manager.client.post('/api/v1/me/stand-ins').send({ standInId: deputy.id, startsOn, endsOn });

  it('can act only within their dates', async () => {
    await ask(member, { nationality: 'Kenyan' }).expect(204);
    const { id } = await mine(member);
    await name(addDays(TODAY, 1), addDays(TODAY, 5)).expect(204);
    expect(await inbox(deputy.client)).toEqual([]);
    await deputy.client.get(`/api/v1/approvals/${id}`).expect(404);
    await decide(deputy.client, id, 1, 'approved').expect(404);

    // As if the first day had come, then the last had passed.
    const move = (startsOn: string, endsOn: string) =>
      admin.approverStandIn.updateMany({ data: { startsOn: new Date(startsOn), endsOn: new Date(endsOn) } });
    await move(addDays(TODAY, -5), addDays(TODAY, -1));
    await decide(deputy.client, id, 1, 'approved').expect(404);
    await move(TODAY, TODAY);
    expect((await inbox(deputy.client)).map((r) => r.id)).toEqual([id]);
    await decide(deputy.client, id, 1, 'approved').expect(204);
    expect((await open(deputy.client, id)).actions.at(-1)).toMatchObject({ by: 'Dalia', onBehalfOf: 'Musa' });
    // They gain nothing else.
    await deputy.client.get(`/api/v1/employees/${member.employeeId}`).expect(404);
    await decide(hr.client, id, 2, 'approved').expect(204);
  });

  it('cannot decide their own request', async () => {
    await admin.employee.update({ where: { id: deputy.employeeId }, data: { managerId: manager.employeeId } });
    await ask(deputy, { nationality: 'Kenyan' }).expect(204);
    const request = await mine(deputy);
    expect((await open(deputy.client, request.id)).canDecide).toBe(false);
    await decide(deputy.client, request.id, 1, 'approved').expect(403);
    await deputy.client.post(`/api/v1/approvals/${request.id}/withdrawal`).expect(204);
  });
});

describe('when nobody is in a step', () => {
  it('goes to HR if there is no manager, and never to the person asking', async () => {
    await ask(manager, { nationality: 'Kenyan' }).expect(204);
    expect((await mine(manager)).waitingFor).toEqual(['Hawa']);
    // HR's own request goes to an owner, because no other HR admin exists.
    await ask(hr, { nationality: 'Kenyan' }).expect(204);
    const own = await mine(hr);
    expect(own.waitingFor).toEqual(['Alpha Owner']);
    await decide(hr.client, own.id, 1, 'approved').expect(403);
    await hr.client.post(`/api/v1/approvals/${own.id}/move`).send({ userId: deputy.id }).expect(409);
  });

  it('lets HR move a request to someone else, for that step only', async () => {
    const { id } = await mine(manager);
    await hr.client.post(`/api/v1/approvals/${id}/move`).send({ userId: manager.id }).expect(409);
    await hr.client.post(`/api/v1/approvals/${id}/move`).send({ userId: deputy.id }).expect(204);
    await decide(hr.client, id, 1, 'approved').expect(403);
    await decide(deputy.client, id, 1, 'approved').expect(204);
    expect((await mine(manager)).waitingFor).toEqual(['Hawa']);
  });

  it('lets an only owner decide their own, and marks it', async () => {
    await resetDb();
    owner = (await signUpOwner('Solo', 'owner@solo.example')).client;
    const user = await admin.user.findUniqueOrThrow({ where: { email: 'owner@solo.example' } });
    await addEmployee(owner, { legalName: 'Solo Owner', userId: user.id });
    await owner.put('/api/v1/me/profile-change').send({ nationality: 'Kenyan' }).expect(204);
    const [request] = await inbox(owner);
    await decide(owner, request!.id, 1, 'approved').expect(204);
    expect((await open(owner, request!.id)).actions.at(-1)).toMatchObject({ soleApprover: true });
  });
});
