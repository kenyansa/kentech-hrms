import { randomUUID } from 'node:crypto';
import {
  addDays,
  type ApprovalRow,
  type ApprovalView,
  type AwayEntry,
  type GrantPreviewRow,
  type LeaveBalance,
  type LeaveQuote,
  type LeaveRequestView,
  type LeaveSetup,
  type LedgerRow,
  STARTING_LEAVE,
} from '@hrms/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { toDate } from '../src/lib/dates.ts';
import { withCompany } from '../src/lib/db.ts';
import { settleLeave } from '../src/modules/leave/service.ts';
import { addEmployee, addStaff, admin, type Client, forgetAttempts, PDF, resetDb, signUpOwner, TODAY } from './helpers.ts';

type Staff = Awaited<ReturnType<typeof addStaff>>;
let owner: Client;
let hr: Staff;
let manager: Staff;
let member: Staff;
let peer: Staff;
let companyId: string;
const types: Record<string, string> = {};

/** The first Monday of February next year, so no test crosses the end of a leave year. */
const year = Number(TODAY.slice(0, 4)) + 1;
const MONDAY = [1, 2, 3, 4, 5, 6, 7].map((d) => `${year}-02-0${d}`).find((d) => new Date(d).getUTCDay() === 1)!;
const week = (n: number, day = 0) => addDays(MONDAY, n * 7 + day);

beforeAll(async () => {
  await resetDb();
  owner = (await signUpOwner('Alpha', 'owner@alpha.example')).client;
  hr = await addStaff(owner, 'hr_admin', 'Hawa');
  manager = await addStaff(owner, 'manager', 'Musa');
  member = await addStaff(owner, 'employee', 'Mercy', { managerId: manager.employeeId });
  peer = await addStaff(owner, 'employee', 'Peter', { managerId: manager.employeeId });
  companyId = (await admin.company.findFirstOrThrow()).id;
  for (const { id, name } of await admin.leaveType.findMany()) types[name.split(' ')[0]!.toLowerCase()] = id;
});
beforeEach(() => forgetAttempts());
afterAll(() => admin.$disconnect());

const leave = (type: string, startsOn: string, endsOn = startsOn, more: object = {}) => ({
  typeId: types[type],
  startsOn,
  endsOn,
  half: '',
  ...more,
});
const post = (client: Client, path: string, body: object, key: string = randomUUID()) =>
  client.post(`/api/v1${path}`).set('Idempotency-Key', key).send(body);
const ask = (who: Staff, body: object, key?: string) => post(who.client, '/leave/requests', { note: '', fileId: '', ...body }, key);
const quote = async (who: Staff, body: object) =>
  (await who.client.post('/api/v1/leave/quote').send(body).expect(200)).body as LeaveQuote;
const balances = async (client: Client, employeeId: string, on = TODAY) =>
  (await client.get(`/api/v1/employees/${employeeId}/leave`).query({ on }).expect(200)).body as LeaveBalance[];
const balance = async (who: { employeeId: string }, type: string, on = TODAY) =>
  (await balances(hr.client, who.employeeId, on)).find((b) => b.type.id === types[type])!;
const view = async (client: Client, id: string) =>
  (await client.get(`/api/v1/leave/requests/${id}`).expect(200)).body as LeaveRequestView;
const approvalOf = async (id: string) => (await admin.approvalRequest.findFirstOrThrow({ where: { subjectId: id } })).id;
const decide = async (client: Client, id: string, decision = 'approved', step = 1, comment = '') =>
  client.post(`/api/v1/approvals/${await approvalOf(id)}/decision`).send({ decision, step, comment });
/** Asks and has the manager approve. */
const book = async (who: Staff, body: object) => {
  const { body: made } = await ask(who, body).expect(200);
  expect((await decide(manager.client, made.id)).status).toBe(204);
  return made.id as string;
};
const cancel = (client: Client, id: string) => client.post(`/api/v1/leave/requests/${id}/cancellation`).send({ reason: 'Plans changed' });
const away = async (client: Client, from: string, to = from) =>
  (await client.get('/api/v1/leave/away').query({ from, to }).expect(200)).body as AwayEntry[];

it('gives a new company the starting policies and workflows', async () => {
  const { body } = await hr.client.get('/api/v1/leave/setup').expect(200);
  const setup = body as LeaveSetup;
  expect(setup.types.map((t) => [t.name, t.isActive])).toEqual(STARTING_LEAVE.map((t) => [t.name, t.isActive]));
  for (const [i, type] of setup.types.entries()) expect(type.policies[0]).toMatchObject(STARTING_LEAVE[i]!.rules);
});

describe('asking for leave', () => {
  it('goes to the manager, then changes the balance and the calendar', async () => {
    const before = await balance(member, 'annual', week(0));
    const asked = leave('annual', week(0), week(0, 4));
    const quoted = await quote(member, asked);
    expect(quoted).toMatchObject({ days: 5, before: before.available, after: before.available! - 5, problem: null, approvers: ['Musa'], away: [] });

    const { body } = await ask(member, { ...asked, note: 'Family visit' }).expect(200);
    expect(await balance(member, 'annual', week(0))).toMatchObject({ pending: 5, available: before.available! - 5, balance: before.balance });
    expect(await away(manager.client, week(0))).toEqual([]);

    const { body: inbox } = await manager.client.get('/api/v1/approvals').expect(200);
    expect((inbox.items as ApprovalRow[])[0]).toMatchObject({ kind: 'leave', requester: 'Mercy' });
    expect((inbox.items as ApprovalRow[])[0]!.summary).toMatch(/^Annual leave, .* \(5 days\)$/);
    const { body: opened } = await manager.client.get(`/api/v1/approvals/${await approvalOf(body.id)}`).expect(200);
    const details = Object.fromEntries((opened as ApprovalView).details.map((d) => [d.label, d.to]));
    expect(details).toMatchObject({ Leave: 'Annual leave', Length: '5 days', 'Also away then': 'Nobody in the team', Message: 'Family visit' });

    expect((await decide(manager.client, body.id)).status).toBe(204);
    expect(await balance(member, 'annual', week(0))).toMatchObject({ pending: 0, balance: before.balance! - 5, available: before.available! - 5 });
    expect((await view(member.client, body.id)).state).toBe('approved');
    // The people beside them see that they are away, not why.
    expect(await away(peer.client, week(0))).toMatchObject([{ employee: { name: 'Mercy' }, type: null }]);
    expect(await away(manager.client, week(0))).toMatchObject([{ type: 'Annual leave' }]);
    expect((await quote(peer, asked)).away).toEqual(['Mercy']);

    await cancel(member.client, body.id).expect(204);
    expect(await balance(member, 'annual', week(0))).toEqual(before);
    expect(await away(manager.client, week(0))).toEqual([]);
  });

  it('L9: accepts one of two requests that together ask for too much', async () => {
    expect((await balance(member, 'compassionate', week(0))).available).toBe(5);
    const replies = await Promise.all([
      ask(member, leave('compassionate', week(1), week(1, 3))),
      ask(member, leave('compassionate', week(2), week(2, 3))),
    ]);
    expect(replies.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(replies.find((r) => r.status === 409)!.body.error.code).toBe('insufficient_balance');
    const id = replies.find((r) => r.status === 200)!.body.id as string;
    await member.client.post(`/api/v1/approvals/${await approvalOf(id)}/withdrawal`).expect(204);
    expect((await view(member.client, id)).state).toBe('withdrawn');
    expect((await balance(member, 'compassionate', week(0))).available).toBe(5);
  });

  it('refuses overlapping days, even when asked twice at once', async () => {
    const replies = await Promise.all([
      ask(member, leave('annual', week(3), week(3, 2))),
      ask(member, leave('compassionate', week(3, 2), week(3, 3))),
    ]);
    expect(replies.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(replies.find((r) => r.status === 409)!.body.error.code).toBe('overlapping_leave');
    // The database refuses it by itself too.
    const row = await admin.leaveRequest.findFirstOrThrow({ where: { state: 'pending' } });
    const { id: _id, idempotencyKey: _key, createdAt: _createdAt, ...copy } = row;
    await expect(admin.leaveRequest.create({ data: copy })).rejects.toThrow();
    await member.client.post(`/api/v1/approvals/${await approvalOf(row.id)}/withdrawal`).expect(204);
  });

  it('lets a morning and an afternoon of one day be asked for separately', async () => {
    const morning = await book(member, leave('annual', week(3), week(3), { half: 'morning' }));
    await ask(member, leave('annual', week(3), week(3), { half: 'morning' })).expect(409);
    const afternoon = await book(member, leave('annual', week(3), week(3), { half: 'afternoon' }));
    expect((await view(member.client, morning)).days).toBe(0.5);
    for (const id of [morning, afternoon]) await cancel(member.client, id).expect(204);
  });

  it('does not send the same request twice when the browser tries again', async () => {
    const key = randomUUID();
    const first = await ask(member, leave('annual', week(4)), key).expect(200);
    const second = await ask(member, leave('annual', week(4)), key).expect(200);
    expect(second.body).toEqual(first.body);
    await member.client.post('/api/v1/leave/requests').send(leave('annual', week(5))).expect(400);
    // A returned request can be corrected and sent again, and holds no days until then.
    expect((await decide(manager.client, first.body.id, 'returned', 1, 'Take Tuesday instead')).status).toBe(204);
    expect((await balance(member, 'annual')).pending).toBe(0);
    expect((await view(member.client, first.body.id)).approvalComment).toBe('Take Tuesday instead');
    const again = { ...leave('annual', week(4, 1)), note: '', fileId: '' };
    await peer.client.put(`/api/v1/leave/requests/${first.body.id}`).send(again).expect(404);
    await member.client.put(`/api/v1/leave/requests/${first.body.id}`).send(again).expect(204);
    expect((await decide(manager.client, first.body.id, 'rejected', 1, 'Stock take')).status).toBe(204);
    expect((await view(member.client, first.body.id)).state).toBe('rejected');
    expect((await balance(member, 'annual')).pending).toBe(0);
  });

  it('checks the policy: eligibility, notice, length, half days and working days', async () => {
    const problem = async (who: Staff, body: object) => (await ask(who, body).expect(409)).body.error.code as string;
    const start = week(6);
    // Mercy's record does not say female yet.
    expect(await problem(member, leave('maternity', start))).toBe('not_eligible');
    await admin.employee.update({ where: { id: member.employeeId }, data: { sex: 'female' } });
    expect(await problem(member, leave('maternity', addDays(TODAY, 3)))).toBe('too_little_notice');
    expect(await problem(member, leave('maternity', start, addDays(start, 120)))).toBe('leave_too_long');
    expect(await problem(member, leave('compassionate', start, start, { half: 'morning' }))).toBe('no_half_days');
    expect(await problem(member, leave('annual', week(6, 5), week(6, 6)))).toBe('no_working_days');
    expect(await problem(member, leave('study', start))).toBe('leave_not_offered');
    expect(await problem(member, leave('sick', start))).toBe('document_needed');
    const names = (await balances(member.client, member.employeeId)).map((b) => b.type.name);
    expect(names).toContain('Maternity leave');
    expect(names).not.toContain('Paternity leave');
  });

  it('sends unpaid leave to HR after the manager', async () => {
    const { body } = await ask(member, leave('unpaid', week(7))).expect(200);
    expect((await decide(manager.client, body.id)).status).toBe(204);
    expect((await view(member.client, body.id)).state).toBe('pending');
    expect((await decide(hr.client, body.id, 'approved', 2)).status).toBe(204);
    expect(await view(member.client, body.id)).toMatchObject({ state: 'approved', pay: [{ percent: 0, days: 1 }] });
    await cancel(member.client, body.id).expect(204);
  });

  it('does not approve leave whose days have gone since it was asked for', async () => {
    const { body } = await ask(member, leave('compassionate', week(1), week(1, 4))).expect(200);
    const less = { typeId: types.compassionate, kind: 'adjustment', days: -1, date: week(0), expiresOn: '', reason: 'Correction' };
    await post(hr.client, `/employees/${member.employeeId}/leave/adjustments`, less).expect(204);
    const reply = await decide(manager.client, body.id);
    expect([reply.status, reply.body.error.code]).toEqual([409, 'insufficient_balance']);
    expect((await view(member.client, body.id)).state).toBe('pending');
    await post(hr.client, `/employees/${member.employeeId}/leave/adjustments`, { ...less, days: 1 }).expect(204);
    expect((await decide(manager.client, body.id)).status).toBe(204);
    await cancel(member.client, body.id).expect(204);
  });
});

describe('a medical certificate', () => {
  it('can be opened by its owner and HR, but not by the manager', async () => {
    const upload = await peer.client
      .post('/api/v1/leave/files')
      .query({ fileName: 'certificate.pdf' })
      .set('Content-Type', 'application/pdf')
      .send(PDF)
      .expect(200);
    const asked = leave('sick', week(8), week(8, 1), { fileId: upload.body.id, note: 'Secret illness' });
    // Nobody can attach someone else's file.
    await ask(member, asked).expect(404);
    const id = await book(peer, asked);
    expect(await view(manager.client, id)).toMatchObject({ hasDocument: true, canOpenDocument: false });
    await manager.client.get(`/api/v1/leave/requests/${id}/file`).expect(403);
    await peer.client.get(`/api/v1/leave/requests/${id}/file`).expect(200);
    await hr.client.get(`/api/v1/leave/requests/${id}/file`).expect(200);
    await member.client.get(`/api/v1/leave/requests/${id}`).expect(404);
    const { note } = await admin.leaveRequest.findUniqueOrThrow({ where: { id } });
    expect(note).toMatch(/^v1\./);
    expect(JSON.stringify(await admin.auditLog.findMany())).not.toContain('Secret illness');
    await cancel(peer.client, id).expect(204);
  });
});

describe('what HR does', () => {
  it('records leave, then shortens it, and the unused days return', async () => {
    const before = (await balance(peer, 'annual', week(9))).balance!;
    const path = `/employees/${peer.employeeId}/leave/requests`;
    await post(manager.client, path, leave('annual', week(9))).expect(403);
    const { body } = await post(hr.client, path, leave('annual', week(9), week(9, 4), { reason: 'Told us by phone' })).expect(200);
    expect((await balance(peer, 'annual', week(9))).balance).toBe(before - 5);
    const shorten = (endsOn: string) =>
      hr.client.post(`/api/v1/leave/requests/${body.id}/shortening`).send({ endsOn, reason: 'Came back early' });
    await shorten(week(9, 4)).expect(409);
    await shorten(week(9, 1)).expect(204);
    expect(await view(peer.client, body.id)).toMatchObject({ days: 2, endsOn: week(9, 1), state: 'approved' });
    expect((await balance(peer, 'annual', week(9))).balance).toBe(before - 2);
    await cancel(manager.client, body.id).expect(403);
    await cancel(hr.client, body.id).expect(204);
    expect((await balance(peer, 'annual', week(9))).balance).toBe(before);
  });

  it('cannot change their own leave', async () => {
    const adjustment = { typeId: types.annual, kind: 'adjustment', days: 10, date: TODAY, expiresOn: '', reason: 'Because' };
    await post(hr.client, `/employees/${hr.employeeId}/leave/adjustments`, adjustment).expect(409);
    await post(hr.client, `/employees/${hr.employeeId}/leave/requests`, leave('annual', week(9), week(9), { reason: 'For myself' })).expect(409);
    const grant = { typeId: types.annual, days: 2, date: TODAY, expiresOn: '', reason: 'Because', employeeIds: [hr.employeeId] };
    await post(hr.client, '/leave/grants', grant).expect(409);
  });

  it('sets an opening balance once, which replaces what was earned before', async () => {
    const id = await addEmployee(owner, { legalName: 'Olive' });
    const opening = { typeId: types.annual, kind: 'opening', days: 12.5, date: TODAY, expiresOn: '', reason: 'From the old system' };
    expect((await balance({ employeeId: id }, 'annual')).balance).toBeGreaterThan(20);
    await post(hr.client, `/employees/${id}/leave/adjustments`, opening).expect(204);
    expect((await balance({ employeeId: id }, 'annual')).balance).toBe(12.5);
    await post(hr.client, `/employees/${id}/leave/adjustments`, opening).expect(409);
    const { body } = await hr.client.get(`/api/v1/employees/${id}/leave/ledger`).query({ typeId: types.annual }).expect(200);
    expect((body as LedgerRow[])[0]!.balance).toBe(12.5);
    expect((body as LedgerRow[]).find((row) => row.kind === 'opening')).toMatchObject({ by: 'Hawa' });
  });

  it('counts leave again when a holiday is added inside it, and when it is removed', async () => {
    const id = await book(member, leave('annual', week(10), week(10, 4)));
    const before = (await balance(member, 'annual', week(10))).balance!;
    const { body } = await owner.post('/api/v1/holidays').send({ name: 'New day', date: week(10, 2), branchId: '' }).expect(200);
    expect(body).toEqual({ recounted: 1 });
    expect((await view(member.client, id)).days).toBe(4);
    expect((await balance(member, 'annual', week(10))).balance).toBe(before + 1);
    const holiday = await admin.holiday.findFirstOrThrow({ where: { name: 'New day' } });
    await owner.delete(`/api/v1/holidays/${holiday.id}`).expect(200);
    expect((await balance(member, 'annual', week(10))).balance).toBe(before);
    await cancel(member.client, id).expect(204);
  });
});

describe('a grant to many people', () => {
  const grant = { days: 2, date: TODAY, expiresOn: '', reason: 'Year-end thanks' };
  const everyone = { branchId: '', departmentId: '', employmentType: '' };
  const preview = async () =>
    (await hr.client.post('/api/v1/leave/grants/preview').send({ ...grant, ...everyone, typeId: types.annual }).expect(200))
      .body as GrantPreviewRow[];
  const all = async () => {
    const people = await admin.employee.findMany({ orderBy: { id: 'asc' } });
    return Promise.all(people.map(async (e) => (await balance({ employeeId: e.id }, 'annual')).balance!));
  };

  it('adds days to everyone, once, and reversing puts every balance back', async () => {
    const before = await all();
    const rows = await preview();
    expect(rows.length).toBe(before.length);
    expect(rows.every((r) => r.after === r.before + 2)).toBe(true);

    const body = { ...grant, typeId: types.annual, employeeIds: rows.map((r) => r.id) };
    const key = randomUUID();
    const sent = await Promise.all([1, 2].map(() => post(hr.client, '/leave/grants', body, key)));
    expect(sent.map((r) => r.status)).toEqual([200, 200]);
    expect(sent[0]!.body).toEqual(sent[1]!.body);
    expect(await all()).toEqual(before.map((b) => b + 2));

    const url = `/api/v1/leave/grants/${sent[0]!.body.id}/reversal`;
    const { body: effect } = await hr.client.get(url).expect(200);
    expect((effect as GrantPreviewRow[]).every((r) => r.after === r.before - 2)).toBe(true);
    const reversals = await Promise.all([hr.client.post(url), hr.client.post(url)]);
    expect(reversals.map((r) => r.status).sort()).toEqual([204, 409]);
    expect(await all()).toEqual(before);
  });

  it('gives nothing to anyone if one person is wrong', async () => {
    const before = await all();
    const employeeIds = [member.employeeId, randomUUID()];
    await post(hr.client, '/leave/grants', { ...grant, typeId: types.annual, employeeIds }).expect(404);
    await post(hr.client, '/leave/grants', { ...grant, typeId: types.unpaid, employeeIds: [member.employeeId] }).expect(409);
    await post(manager.client, '/leave/grants', { ...grant, typeId: types.annual, employeeIds: [member.employeeId] }).expect(403);
    expect(await all()).toEqual(before);
  });
});

describe('the ledger', () => {
  const settle = () => {
    const who = { company: { id: companyId, name: '', timeZone: '' }, today: TODAY };
    return withCompany(companyId, (tx) => settleLeave(tx, who, [member.employeeId]));
  };

  it('L10: gets each credit once, even when the job runs twice at the same moment', async () => {
    const mine = { where: { employeeId: member.employeeId } };
    // As if nothing had been credited for two months.
    await admin.leaveLedger.deleteMany({ where: { ...mine.where, kind: 'accrual', date: { gt: toDate(addDays(TODAY, -60)) } } });
    await admin.employee.update({ where: { id: member.employeeId }, data: { leaveOpenFrom: toDate(addDays(TODAY, -60)) } });
    const before = await admin.leaveLedger.count(mine);
    await Promise.all([settle(), settle()]);
    const after = await admin.leaveLedger.count(mine);
    expect(after).toBeGreaterThan(before);
    await settle();
    expect(await admin.leaveLedger.count(mine)).toBe(after);
  });

  it('adds up to the balance shown', async () => {
    await settle();
    const rows = await admin.leaveLedger.findMany({ where: { employeeId: member.employeeId, typeId: types.annual, date: { lte: toDate(TODAY) } } });
    expect(rows.reduce((sum, r) => sum + r.days, 0) / 100).toBe((await balance(member, 'annual')).balance);
  });

  it('cannot be changed or removed by the app', async () => {
    const change = withCompany(companyId, (tx) => tx.leaveLedger.updateMany({ data: { days: 0 } }));
    await expect(change).rejects.toThrow(/permission denied/);
    await expect(withCompany(companyId, (tx) => tx.leavePolicy.deleteMany())).rejects.toThrow(/permission denied/);
  });
});

describe('policies', () => {
  const setup = async () => (await hr.client.get('/api/v1/leave/setup').expect(200)).body as LeaveSetup;
  const input = {
    ...STARTING_LEAVE[0]!.rules,
    sex: '',
    branchId: '',
    departmentId: '',
    employmentType: '',
    priority: 0,
    startsOn: TODAY,
    legalReason: '',
  };

  it('change from a date with a new version, and warn when they give less than the law', async () => {
    const annual = (await setup()).types[0]!;
    const url = `/api/v1/leave/policies/${annual.policies[0]!.id}/versions`;
    const reply = await hr.client.post(url).send({ ...input, days: 15 }).expect(400);
    expect(reply.body.error.code).toBe('below_law');
    await hr.client.post(url).send({ ...input, startsOn: addDays(TODAY, -1) }).expect(400);
    const now = (await balance(member, 'annual')).balance;
    await hr.client.post(url).send({ ...input, days: 24, startsOn: addDays(TODAY, 1) }).expect(200);
    expect((await balance(member, 'annual')).balance).toBe(now);
    expect((await setup()).types[0]!.policies.map((p) => p.days)).toEqual([21, 24]);
    expect(await admin.leavePolicy.count({ where: { typeId: annual.id } })).toBe(2);
  });

  it('can cover one group, and stop', async () => {
    const extra = { ...input, employmentType: 'intern', days: 30, priority: 5, earned: 'yearly' };
    const { body } = await hr.client.post(`/api/v1/leave/types/${types.annual}/policies`).send(extra).expect(200);
    const intern = await addEmployee(owner, { legalName: 'Ian', employmentType: 'intern' });
    expect((await balance({ employeeId: intern }, 'annual')).entitlement).toBe(30);
    await hr.client.post(`/api/v1/leave/policies/${body.id}/end`).send({ startsOn: TODAY }).expect(204);
    expect((await balance({ employeeId: intern }, 'annual')).entitlement).toBe(21);
    await manager.client.get('/api/v1/leave/setup').expect(403);
  });

  it('do not change what someone earned before their kind of employment changed', async () => {
    const extra = { ...input, employmentType: 'casual', days: 36, priority: 5 };
    await hr.client.post(`/api/v1/leave/types/${types.annual}/policies`).send(extra).expect(200);
    await admin.leavePolicy.updateMany({ where: { employmentType: 'casual' }, data: { startsOn: toDate('2020-01-01') } });
    const employeeId = await addEmployee(owner, { legalName: 'Cate', startDate: addDays(TODAY, -100) });
    const { balance: earned } = await balance({ employeeId }, 'annual');
    expect(earned).toBe(5.25);
    await hr.client.put(`/api/v1/employees/${employeeId}`).send({ employmentType: 'casual' }).expect(204);
    expect(await balance({ employeeId }, 'annual')).toMatchObject({ balance: earned, entitlement: 36 });
  });

  it('keep the leave year once leave is recorded', async () => {
    await hr.client.put('/api/v1/leave/settings').send({ yearStartMonth: 7 }).expect(409);
  });
});

it('gives back leave booked after someone’s last day', async () => {
  const before = (await balance(peer, 'annual', TODAY)).balance;
  const id = await book(peer, leave('annual', week(11), week(11, 4)));
  await owner
    .post(`/api/v1/employees/${peer.employeeId}/status`)
    .send({
      status: 'exited',
      effectiveDate: TODAY,
      reason: 'Moving away',
      leavingReason: 'resignation',
      leavingNotes: '',
      lastDay: TODAY,
      newManagerId: '',
    })
    .expect(204);
  expect((await admin.leaveRequest.findUniqueOrThrow({ where: { id } })).state).toBe('cancelled');
  const [annual] = await balances(hr.client, peer.employeeId, week(11));
  expect(annual).toMatchObject({ booked: 0, balance: before });
});
