import { type HomeFigures, NO_FILTERS, type PersonRef, type ReportResult, type ScheduleRow, type ScheduleRun, todayIn } from '@hrms/shared';
import ExcelJS from 'exceljs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { testInbox } from '../src/lib/email.ts';
import { runExports } from '../src/modules/reports/exports.ts';
import { runSchedules } from '../src/modules/reports/schedules.ts';
import { runDailyJobs } from '../src/worker/daily.ts';
import { addEmployee, addStaff, admin, type Client, forgetAttempts, inbox, resetDb, roleId, sendAll, signUpOwner } from './helpers.ts';

type Staff = Awaited<ReturnType<typeof addStaff>>;
let owner: Client;
let ownerId: string;
let hr: Staff;
let manager: Staff;
let mercy: Staff;

beforeAll(async () => {
  await resetDb();
  owner = (await signUpOwner('Alpha', 'owner@alpha.example')).client;
  ownerId = (await admin.user.findFirstOrThrow()).id;
  hr = await addStaff(owner, 'hr_admin', 'Hawa');
  manager = await addStaff(owner, 'manager', 'Musa');
  mercy = await addStaff(owner, 'employee', 'Mercy', { managerId: manager.employeeId });
  await addEmployee(owner, { legalName: 'Otieno Elsewhere' });
});
beforeEach(async () => {
  await forgetAttempts();
  await sendAll();
  testInbox.length = 0;
  await admin.emailOutbox.deleteMany();
  await admin.reportRun.deleteMany();
  await admin.reportSchedule.deleteMany();
});
afterAll(() => admin.$disconnect());

const base = { frequency: 'daily', weekday: 1, monthDay: 1, time: '07:00', format: 'xlsx' };
const employees = { report: { kind: 'standard', key: 'employees' } };
const plan = async (client: Client, recipientIds: string[], more: object = {}) => {
  const { body } = await client.post('/api/v1/reports/schedules').send({ ...base, ...employees, recipientIds, ...more }).expect(200);
  return body.id as string;
};
const PLAIN = { dataset: 'employees', period: { name: 'today' }, filters: NO_FILTERS, dateField: null, conditions: [], groupBy: null, summary: false, sort: null };
const save = async (client: Client, name: string, columns: string[], more: object = {}) => {
  const definition = { ...PLAIN, columns, ...more };
  const { body } = await client.post('/api/v1/reports/saved').send({ name, definition, roleIds: [] }).expect(200);
  return { report: { kind: 'saved', id: body.id as string } };
};
const list = async (client: Client) => (await client.get('/api/v1/reports/schedules').expect(200)).body as ScheduleRow[];
/** Moves a schedule into the past and does what the worker does. */
async function comeDue(id: string) {
  await admin.reportSchedule.update({ where: { id }, data: { nextRunAt: new Date(Date.now() - 60_000) } });
  await runSchedules();
  await runExports();
  await sendAll();
}
async function cellsOf(content: Buffer) {
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(content as unknown as ArrayBuffer);
  const cells: string[] = [];
  book.getWorksheet('Report')!.eachRow((row) => row.eachCell((cell) => void cells.push(cell.text)));
  return cells;
}

it('emails each recipient a file with only what they may see', async () => {
  const id = await plan(hr.client, [hr.id, manager.id]);
  const [row] = await list(hr.client);
  expect(row).toMatchObject({ id, name: 'Employee list', paused: null, recipients: [{ name: 'Hawa' }, { name: 'Musa' }] });
  expect(new Date(row!.nextRunAt!).toISOString()).toMatch(/T04:00:00/);
  await comeDue(id);

  const [toHr] = await inbox('hawa@alpha.example');
  const [toManager] = await inbox('musa@alpha.example');
  expect(toHr).toMatchObject({ subject: 'Employee list', attachment: { name: `Employee list ${todayIn('Africa/Nairobi')}.xlsx` } });
  const all = await cellsOf(toHr!.attachment!.content);
  const team = await cellsOf(toManager!.attachment!.content);
  expect(all).toEqual(expect.arrayContaining(['Mercy', 'Hawa', 'Otieno Elsewhere']));
  expect(team).toContain('Mercy');
  for (const other of ['Hawa', 'Otieno Elsewhere']) expect(team).not.toContain(other);

  // Each file is in the log, and the owner sees that it arrived but not what was in it.
  const { id: companyId } = await admin.company.findFirstOrThrow();
  expect(await admin.auditLog.count({ where: { companyId, action: 'report.sent', actorId: null } })).toBe(2);
  const { body } = await hr.client.get(`/api/v1/reports/schedules/${id}/runs`).expect(200);
  expect((body as ScheduleRun[]).map((r) => [r.to, r.state]).sort()).toEqual([['Hawa', 'ready'], ['Musa', 'ready']]);
  // The copy in the app is only for the person it was made for.
  const theirs = await admin.reportRun.findFirstOrThrow({ where: { userId: manager.id } });
  await hr.client.get(`/api/v1/reports/exports/${theirs.id}/file`).expect(404);
  await manager.client.get(`/api/v1/reports/exports/${theirs.id}/file`).expect(200);
});

it('sends once, however many workers there are and however long the server was off', async () => {
  const id = await plan(hr.client, [hr.id]);
  await admin.reportSchedule.update({ where: { id }, data: { nextRunAt: new Date(Date.now() - 5 * 86_400_000) } });
  await Promise.all([runSchedules(), runSchedules(), runSchedules()]);
  await Promise.all([runExports(), runExports()]);
  expect(await inbox('hawa@alpha.example')).toHaveLength(1);
  const { nextRunAt } = await admin.reportSchedule.findUniqueOrThrow({ where: { id } });
  expect(nextRunAt!.getTime()).toBeGreaterThan(Date.now());
});

describe('private details', () => {
  it.each([
    ['a private column', ['employee', 'nationalId'], {}],
    ['a condition on a private field', ['employee'], { conditions: [{ field: 'nationalId', kind: 'not_empty', value: '' }] }],
  ])('sends a link in place of a file with %s', async (_name, columns, more) => {
    const id = await plan(hr.client, [hr.id], await save(hr.client, `Private ${columns.length}`, columns, more));
    await comeDue(id);
    const [email] = await inbox('hawa@alpha.example');
    expect(email!.attachment).toBeUndefined();
    expect(email!.text).toContain('/app/reports/files');
  });

  it('never attaches kinds of leave or the audit log', async () => {
    for (const key of ['leave_taken', 'audit']) {
      testInbox.length = 0;
      await comeDue(await plan(owner, [ownerId], { report: { kind: 'standard', key } }));
      const [email] = await inbox('owner@alpha.example');
      expect(email!.text, key).toContain('/app/reports/files');
      expect(email!.attachment, key).toBeUndefined();
    }
  });
});

describe('who can send and who can receive', () => {
  it('offers only people who could run the report themselves', async () => {
    const { body } = await hr.client.get('/api/v1/reports/recipients?standard=employees').expect(200);
    const names = (body as PersonRef[]).map((p) => p.name);
    expect(names).toEqual(expect.arrayContaining(['Hawa', 'Musa']));
    expect(names).not.toContain('Mercy');
    const refused = await hr.client.post('/api/v1/reports/schedules').send({ ...base, ...employees, recipientIds: [mercy.id] }).expect(409);
    expect(refused.body.error).toMatchObject({ code: 'recipient_access', fields: { recipientIds: expect.any(String) } });
  });

  it('keeps a schedule to the person who made it', async () => {
    const id = await plan(hr.client, [hr.id]);
    expect(await list(owner)).toEqual([]);
    await owner.put(`/api/v1/reports/schedules/${id}/pause`).send({ paused: true }).expect(404);
    await owner.delete(`/api/v1/reports/schedules/${id}`).expect(404);
    await manager.client.get('/api/v1/reports/schedules').expect(403);
  });

  it('leaves out someone who has lost access, and tells the owner once', async () => {
    const id = await plan(hr.client, [hr.id, manager.id]);
    const role = await admin.userRole.findFirstOrThrow({ where: { userId: manager.id } });
    await admin.userRole.delete({ where: { id: role.id } });
    await comeDue(id);
    await comeDue(id);
    expect(await inbox('musa@alpha.example')).toEqual([]);
    const told = (await inbox('hawa@alpha.example')).filter((m) => m.text.includes('no longer sent to Musa'));
    expect(told).toHaveLength(1);
    await admin.userRole.create({ data: role });
  });

  it('stops when its owner may no longer send reports', async () => {
    const second = await addStaff(owner, 'hr_admin', 'Zuri');
    const id = await plan(second.client, [hr.id]);
    await owner.put(`/api/v1/users/${second.id}/roles`).send({ roleIds: [await roleId(owner, 'employee')] }).expect(204);
    await comeDue(id);
    expect(await admin.reportSchedule.findUniqueOrThrow({ where: { id } })).toMatchObject({ nextRunAt: null, pauseReason: 'no_access' });
    expect(await admin.reportRun.count()).toBe(0);
    const [told] = await inbox('hawa@alpha.example');
    expect(told!.text).toContain('because Zuri may no longer send it');
  });
});

it('pauses, resumes, changes and deletes', async () => {
  const id = await plan(hr.client, [hr.id]);
  const url = `/api/v1/reports/schedules/${id}`;
  await hr.client.put(`${url}/pause`).send({ paused: true }).expect(204);
  expect((await list(hr.client))[0]).toMatchObject({ nextRunAt: null, paused: 'by_owner' });
  await runSchedules();
  expect(await admin.reportRun.count()).toBe(0);
  await hr.client.put(`${url}/pause`).send({ paused: false }).expect(204);
  await hr.client.put(url).send({ ...base, ...employees, frequency: 'weekly', weekday: 5, format: 'pdf', recipientIds: [manager.id] }).expect(204);
  expect((await list(hr.client))[0]).toMatchObject({ frequency: 'weekly', weekday: 5, format: 'pdf', recipients: [{ name: 'Musa' }], paused: null });
  await comeDue(id);
  // Due, but not made yet: deleting the schedule also stops that one.
  await admin.reportSchedule.update({ where: { id }, data: { nextRunAt: new Date(0) } });
  await runSchedules();
  expect(await admin.reportRun.count({ where: { state: 'waiting' } })).toBe(1);
  await hr.client.delete(url).expect(204);
  expect(await admin.reportRun.count({ where: { state: 'waiting' } })).toBe(0);
  expect(await list(hr.client)).toEqual([]);
  // What was already sent can still be opened.
  expect(await admin.reportRun.count({ where: { userId: manager.id, state: 'ready' } })).toBe(1);
  await hr.client.post('/api/v1/reports/schedules').send({ ...base, ...employees, recipientIds: [hr.id], frequency: 'monthly', monthDay: 31 }).expect(400);
});

it('stops the schedules of a saved report that is deleted, and tells their owner', async () => {
  const { report } = await save(owner, 'Shared list', ['employee']);
  const roleIds = [await roleId(owner, 'hr_admin')];
  const definition = { ...PLAIN, columns: ['employee'] };
  await owner.put(`/api/v1/reports/saved/${report.id}`).send({ name: 'Shared list', definition, roleIds }).expect(204);
  await plan(hr.client, [hr.id], { report });
  await owner.delete(`/api/v1/reports/saved/${report.id}`).expect(204);
  expect(await list(hr.client)).toEqual([]);
  expect((await inbox('hawa@alpha.example')).some((m) => m.text.includes('“Shared list” is no longer sent'))).toBe(true);
});

it('plans again when the time zone changes', async () => {
  const id = await plan(hr.client, [hr.id]);
  await admin.company.updateMany({ data: { timeZone: 'Europe/London' } });
  await admin.jobRun.deleteMany();
  expect(await runDailyJobs()).toBe(0);
  const { nextRunAt } = await admin.reportSchedule.findUniqueOrThrow({ where: { id } });
  await admin.company.updateMany({ data: { timeZone: 'Africa/Nairobi' } });
  expect(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', timeStyle: 'short' }).format(nextRunAt!)).toBe('07:00');
});

it('shows figures that match the reports they open, for the same people', async () => {
  for (const client of [owner, hr.client, manager.client]) {
    const { figures } = (await client.get('/api/v1/reports/figures').expect(200)).body as HomeFigures;
    const people = figures.find((f) => f.report === 'headcount_branch')!;
    const { body } = await client.post('/api/v1/reports/run').send({ report: { kind: 'standard', key: 'employees' }, pageSize: 100 }).expect(200);
    expect(people.value).toBe(String((body as ReportResult).total));
  }
  await mercy.client.get('/api/v1/reports/figures').expect(403);
});
