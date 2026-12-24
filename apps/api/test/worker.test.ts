import { randomUUID } from 'node:crypto';
import { addDays, type ReportExport } from '@hrms/shared';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { config } from '../src/config.ts';
import { toDate } from '../src/lib/dates.ts';
import { withCompany } from '../src/lib/db.ts';
import { letter, queueEmails, testInbox } from '../src/lib/email.ts';
import { notify } from '../src/modules/notifications/notify.ts';
import { runDailyJobs } from '../src/worker/daily.ts';
import { sendDueEmails } from '../src/worker/emails.ts';
import { addStaff, admin, type Client, documentTypeId, forgetAttempts, inbox, resetDb, sendAll, signUpOwner, TODAY, uploadDocument } from './helpers.ts';

type Staff = Awaited<ReturnType<typeof addStaff>>;
let owner: Client;
let hr: Staff;
let manager: Staff;
let jane: Staff;
let companyId: string;
const DAY = 86_400_000;

beforeAll(async () => {
  await resetDb();
  owner = (await signUpOwner('Alpha', 'owner@alpha.example')).client;
  hr = await addStaff(owner, 'hr_admin', 'Hawa');
  manager = await addStaff(owner, 'manager', 'Musa');
  jane = await addStaff(owner, 'employee', 'Jane', { managerId: manager.employeeId });
  companyId = (await admin.company.findFirstOrThrow()).id;
  await sendAll();
});
beforeEach(() => forgetAttempts());
afterEach(() => vi.restoreAllMocks());
afterAll(() => admin.$disconnect());

const queue = (subject: string) =>
  withCompany(companyId, (tx) => queueEmails(tx, companyId, [letter({ name: 'Jane', email: 'jane@alpha.example' }, subject, 'Hello.', config.WEB_ORIGIN)]));
const outbox = (subject: string) => admin.emailOutbox.findFirstOrThrow({ where: { subject } });
const told = async (who: Staff, text: string) => admin.notification.count({ where: { userId: who.id, text: { contains: text } } });
const forgetRuns = () => admin.jobRun.deleteMany();

describe('emails', () => {
  it('are sent once by two workers, and forget what they said', async () => {
    await queue('Once');
    expect((await outbox('Once')).body).not.toContain('Hello');
    await Promise.all([sendDueEmails(), sendDueEmails()]);
    expect(testInbox.filter((m) => m.subject === 'Once')).toHaveLength(1);
    expect(await outbox('Once')).toMatchObject({ body: null, attempts: 1 });
  });

  it('are not sent if the change they tell of is undone', async () => {
    await expect(
      withCompany(companyId, async (tx) => {
        await queueEmails(tx, companyId, [letter({ name: 'Jane', email: 'jane@alpha.example' }, 'Undone', 'No.', config.WEB_ORIGIN)]);
        throw new Error('stop');
      }),
    ).rejects.toThrow('stop');
    await sendAll();
    expect(testInbox.some((m) => m.subject === 'Undone')).toBe(false);
  });

  it('are tried again later, and given up in the end', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const fail = vi.spyOn(testInbox, 'push').mockImplementation(() => {
      throw new Error('mail server away');
    });
    await queue('Late');
    for (let attempt = 1; attempt <= 8; attempt++) {
      await admin.emailOutbox.updateMany({ where: { subject: 'Late' }, data: { sendAt: new Date() } });
      await sendDueEmails();
      expect((await outbox('Late')).attempts).toBe(attempt);
      if (attempt === 1) {
        // Not due yet, so nothing happens.
        await sendDueEmails();
        expect(await outbox('Late')).toMatchObject({ attempts: 1, failedAt: null });
      }
    }
    expect(await outbox('Late')).toMatchObject({ sentAt: null, body: null });
    expect((await outbox('Late')).failedAt).not.toBeNull();
    fail.mockRestore();
  });
});

describe('notifications', () => {
  it('are told once for each key, and not to people who were shut out', async () => {
    const news = { text: 'Something', path: '/app', key: 'thing:1' };
    for (let i = 0; i < 2; i++) await withCompany(companyId, (tx) => notify(tx, companyId, [jane.id, jane.id, null], news));
    expect(await told(jane, 'Something')).toBe(1);
    await admin.user.update({ where: { id: jane.id }, data: { disabledAt: new Date() } });
    await withCompany(companyId, (tx) => notify(tx, companyId, [jane.id], { ...news, key: 'thing:2' }));
    expect(await told(jane, 'Something')).toBe(1);
    await admin.user.update({ where: { id: jane.id }, data: { disabledAt: null } });
  });

  it('can be read, and their emails turned off, apart from the important ones', async () => {
    await jane.client.put('/api/v1/me/email-settings').send({ emailUpdates: false }).expect(204);
    const before = (await inbox('jane@alpha.example')).length;
    await withCompany(companyId, (tx) => notify(tx, companyId, [jane.id], { text: 'Quiet', path: '/app' }));
    expect(await inbox('jane@alpha.example')).toHaveLength(before);
    await withCompany(companyId, (tx) => notify(tx, companyId, [jane.id], { text: 'Loud', path: '/app', always: true }));
    expect(await inbox('jane@alpha.example')).toHaveLength(before + 1);
    expect((await jane.client.get('/api/v1/me/notifications').expect(200)).body).toMatchObject({ unread: 3, total: 3 });
    await jane.client.post('/api/v1/me/notifications/read').expect(204);
    expect((await jane.client.get('/api/v1/me/notifications').expect(200)).body.unread).toBe(0);
    const theirs = (await hr.client.get('/api/v1/me/notifications').expect(200)).body as { items: { text: string }[] };
    expect(theirs.items.map((n) => n.text)).not.toContain('Loud');
    await jane.client.put('/api/v1/me/email-settings').send({ emailUpdates: true }).expect(204);
  });
});

describe('daily jobs', () => {
  it('add leave that was earned, once, whatever happens', async () => {
    const rows = () => admin.leaveLedger.count({ where: { employeeId: jane.employeeId } });
    await forgetRuns();
    await runDailyJobs();
    const after = await rows();
    expect(after).toBeGreaterThan(0);
    expect(await admin.jobRun.count({ where: { companyId } })).toBe(5);
    await forgetRuns();
    await Promise.all([runDailyJobs(), runDailyJobs()]);
    expect(await rows()).toBe(after);
  });

  it('use the day in the company’s own time zone', async () => {
    await forgetRuns();
    // 22:30 in London is already tomorrow in Nairobi.
    await runDailyJobs(new Date('2027-03-04T22:30:00Z'));
    expect((await admin.jobRun.findFirstOrThrow()).day).toEqual(toDate('2027-03-05'));
    await forgetRuns();
  });

  it('remind approvers after two working days and tell HR after five', async () => {
    const start = { startsOn: addDays(TODAY, 60), endsOn: addDays(TODAY, 66), half: '', note: '', fileId: '' };
    const { id: typeId } = await admin.leaveType.findFirstOrThrow({ where: { name: 'Annual leave' } });
    await jane.client.post('/api/v1/leave/requests').set('Idempotency-Key', randomUUID()).send({ typeId, ...start }).expect(200);
    const emails = await inbox('musa@alpha.example');
    expect(emails.at(-1)!.subject).toBe('A request waits for you');
    // The kind of leave can be private, so an email never names it.
    expect(emails.at(-1)!.text).not.toMatch(/annual/i);
    const waited = async (days: number) => {
      await admin.approvalRequest.updateMany({ data: { waitingSince: new Date(Date.now() - days * DAY) } });
      await forgetRuns();
      await runDailyJobs();
      return [await told(manager, 'working days for a decision'), await told(hr, 'working days for a decision')];
    };
    expect(await waited(0)).toEqual([0, 0]);
    expect(await waited(30)).toEqual([1, 1]);
    await forgetRuns();
    await runDailyJobs();
    expect([await told(manager, 'working days for a decision'), await told(hr, 'working days for a decision')]).toEqual([1, 1]);
  });

  it('warn about documents, probation and contracts that end soon', async () => {
    const typeId = await documentTypeId(owner, 'National ID or passport');
    await uploadDocument(hr.client, jane.employeeId, { typeId });
    await admin.document.updateMany({ data: { status: 'verified', expiresOn: toDate(addDays(TODAY, 20)) } });
    await admin.employee.update({ where: { id: jane.employeeId }, data: { contractEnd: toDate(addDays(TODAY, 10)) } });
    for (let i = 0; i < 2; i++) {
      await forgetRuns();
      await runDailyJobs();
    }
    expect([await told(jane, 'expires on'), await told(hr, 'expires on'), await told(manager, 'expires on')]).toEqual([1, 1, 0]);
    expect([await told(jane, 'contract of'), await told(hr, 'contract of'), await told(manager, 'contract of')]).toEqual([0, 1, 1]);
    // Closer to the day, a new reminder.
    await admin.document.updateMany({ data: { expiresOn: toDate(addDays(TODAY, 5)) } });
    await forgetRuns();
    await runDailyJobs();
    expect(await told(jane, 'expires on')).toBe(2);
  });

  it('delete old report files and old emails', async () => {
    const { body } = await hr.client.post('/api/v1/reports/exports').send({ report: { kind: 'standard', key: 'employees' }, format: 'pdf' }).expect(200);
    const old = new Date(Date.now() - 31 * DAY);
    await admin.reportRun.updateMany({ data: { createdAt: old } });
    await admin.emailOutbox.updateMany({ where: { subject: 'Once' }, data: { createdAt: old } });
    await forgetRuns();
    await runDailyJobs();
    await hr.client.get(`/api/v1/reports/exports/${body.id}/file`).expect(404);
    const { items } = (await hr.client.get('/api/v1/reports/exports').expect(200)).body as { items: ReportExport[] };
    expect(items[0]).toMatchObject({ state: 'deleted' });
    expect(await admin.emailOutbox.count({ where: { subject: 'Once' } })).toBe(0);
  });

  it('carry on with other companies when one fails', async () => {
    await signUpOwner('Beta', 'owner@beta.example');
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await admin.workSchedule.updateMany({ where: { companyId }, data: { isDefault: false } });
    await forgetRuns();
    await runDailyJobs();
    const beta = await admin.company.findFirstOrThrow({ where: { name: 'Beta' } });
    expect(await admin.jobRun.count({ where: { companyId: beta.id } })).toBe(5);
    expect(await admin.jobRun.count({ where: { companyId, job: 'approvals' } })).toBe(0);
    await admin.workSchedule.updateMany({ where: { companyId }, data: { isDefault: true } });
  });
});
