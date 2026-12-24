import { addDays, formatDays, todayIn } from '@hrms/shared';
import { formatDate, fromDate, toDate } from '../lib/dates.ts';
import { companiesForDailyJobs, type Tx, withCompany } from '../lib/db.ts';
import { safeError } from '../lib/errors.ts';
import { deleteFile } from '../lib/files.ts';
import { findApprovers, loadRequests } from '../modules/approvals/engine.ts';
import { remind } from '../modules/approvals/notices.ts';
import { countDays, fromHundredths, project } from '../modules/leave/rules.ts';
import { settleLeave } from '../modules/leave/service.ts';
import { hrUsers, notify } from '../modules/notifications/notify.ts';
import { planAgain } from '../modules/reports/schedules.ts';
import { displayName } from '../modules/people/job.ts';

// Everything here can run twice without harm: leave is only added if it is missing, and a reminder
// has a key that is told once. So a run that fails half way is simply run again.

interface Company {
  id: string;
  today: string;
}
type Job = (company: Company) => Promise<void>;

const DAY_MS = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * DAY_MS);
const daysUntil = (date: Date, today: string) => Math.round((date.getTime() - toDate(today).getTime()) / DAY_MS);

/** The first time for a company, this writes every year its people have worked. So a few at a time. */
const AT_ONCE = 50;

/** Adds leave that was earned, expires what is too old, and warns about days that expire soon. */
const leave: Job = async ({ id: companyId, today }) => {
  const employees = await withCompany(companyId, (tx) =>
    tx.employee.findMany({ where: { status: { notIn: ['exited', 'invited'] } }, select: { id: true, userId: true }, orderBy: { id: 'asc' } }),
  );
  for (let i = 0; i < employees.length; i += AT_ONCE) {
    const some = employees.slice(i, i + AT_ONCE);
    await withCompany(companyId, async (tx) => {
      const people = await settleLeave(
        tx,
        { company: { id: companyId }, today },
        some.map((e) => e.id),
      );
      const types = new Map((await tx.leaveType.findMany()).map((type) => [type.id, type.name]));
      for (const { id, userId } of some) {
        if (!userId) continue;
        for (const [typeId, book] of people.get(id)!.books) {
          // Yearly leave that is not carried over runs out each year for everyone. That is not news.
          const carried = book.policies.some((p) => p.carryOver !== 'none');
          for (const lot of project(book, today).lots) {
            if (!carried || !lot.expiresOn || lot.left <= 0 || lot.expiresOn > addDays(today, 30)) continue;
            const days = formatDays(fromHundredths(lot.left));
            await notify(tx, companyId, [userId], {
              text: `${days} of your ${types.get(typeId)!.toLowerCase()} can be used until ${formatDate(lot.expiresOn)}.`,
              path: '/app/leave',
              key: `leave-expires:${typeId}:${lot.expiresOn}`,
              email: { subject: 'Some of your leave expires soon' },
            });
          }
        }
      }
    });
  }
};

/** Reminds approvers after 2 working days, and tells HR after 5. */
const approvals: Job = ({ id: companyId, today }) =>
  withCompany(companyId, async (tx) => {
    const requests = await loadRequests(tx, { state: 'pending' });
    if (requests.length === 0) return;
    const { timeZone } = await tx.company.findUniqueOrThrow({ where: { id: companyId } });
    const schedule = await tx.workSchedule.findFirstOrThrow({ where: { isDefault: true } });
    const holidays = await tx.holiday.findMany({ where: { branchId: null } });
    const calendar = { workDays: schedule.workDays, holidays: new Set(holidays.map((h) => fromDate(h.date))) };
    const who = await findApprovers(tx, requests, today);
    const hr = await hrUsers(tx);
    for (const request of requests) {
      const from = addDays(todayIn(timeZone, request.waitingSince), 1);
      if (from > today) continue;
      const waited = countDays({ startsOn: from, endsOn: today, half: null }, 'working_days', calendar, 1);
      const days = waited.reduce((sum, part) => sum + part.days, 0) / 100;
      const { approvers, standIns } = who.get(request.id)!;
      if (days >= 2) await remind(tx, request, [...approvers, ...standIns.keys()], 2);
      if (days >= 5) await remind(tx, request, hr.filter((id) => id !== request.requesterId), 5);
    }
  });

/** Tells people and HR about documents that expire within 60, 30 and 7 days. */
const documents: Job = ({ id: companyId, today }) =>
  withCompany(companyId, async (tx) => {
    const expiring = await tx.document.findMany({
      where: {
        status: 'verified',
        replacedAt: null,
        expiresOn: { gte: toDate(today), lte: toDate(addDays(today, 60)) },
        employee: { status: { not: 'exited' } },
      },
      include: { employee: true, type: true },
    });
    const hr = expiring.length > 0 ? await hrUsers(tx) : [];
    for (const { id, employee, type, expiresOn } of expiring) {
      // After a pause, only the nearest reminder is sent, not all that were missed.
      const reached = [7, 30, 60].find((days) => daysUntil(expiresOn!, today) <= days)!;
      const news = { key: `document:${id}:${reached}`, email: { subject: 'A document expires soon' } };
      const when = formatDate(fromDate(expiresOn!));
      if (type.visibility !== 'hr_only') {
        await notify(tx, companyId, [employee.userId], {
          ...news,
          text: `Your ${type.name} expires on ${when}. Upload a new one.`,
          path: '/app/profile/documents',
        });
      }
      await notify(
        tx,
        companyId,
        hr.filter((user) => user !== employee.userId),
        {
          ...news,
          text: `${type.name} of ${displayName(employee)} expires on ${when}.`,
          path: `/app/people/${employee.id}/documents`,
        },
      );
    }
  });

/** Tells the manager and HR when a probation or contract ends within 30 days. */
const endings: Job = ({ id: companyId, today }) =>
  withCompany(companyId, async (tx) => {
    const soon = { gte: toDate(today), lte: toDate(addDays(today, 30)) };
    const people = await tx.employee.findMany({
      where: { status: { not: 'exited' }, OR: [{ status: 'probation', probationEnd: soon }, { contractEnd: soon }] },
      include: { manager: { select: { userId: true } } },
    });
    const hr = people.length > 0 ? await hrUsers(tx) : [];
    const within = (date: Date | null) => date !== null && date >= soon.gte && date <= soon.lte;
    for (const person of people) {
      const about = [
        ...(person.status === 'probation' && within(person.probationEnd) ? [['Probation', person.probationEnd!] as const] : []),
        ...(within(person.contractEnd) ? [['The contract', person.contractEnd!] as const] : []),
      ];
      for (const [what, date] of about) {
        const day = fromDate(date);
        await notify(
          tx,
          companyId,
          [person.manager?.userId, ...hr].filter((user) => user !== person.userId),
          {
            text: `${what} of ${displayName(person)} ends on ${formatDate(day)}.`,
            path: `/app/people/${person.id}`,
            key: `${what}:${person.id}:${day}`,
            email: { subject: `${what === 'Probation' ? 'A probation' : 'A contract'} ends soon` },
          },
        );
      }
    }
  });

/** Deletes what is no longer needed. Never HR records. */
const tidy: Job = async ({ id: companyId }) => {
  const old = await withCompany(companyId, async (tx: Tx) => {
    await tx.session.deleteMany({ where: { expiresAt: { lt: new Date() } } });
    await tx.emailLink.deleteMany({ where: { expiresAt: { lt: new Date() } } });
    await tx.emailOutbox.deleteMany({ where: { createdAt: { lt: ago(30) }, OR: [{ sentAt: { not: null } }, { failedAt: { not: null } }] } });
    await tx.notification.deleteMany({ where: { createdAt: { lt: ago(180) }, readAt: { not: null } } });
    const runs = await tx.reportRun.findMany({ where: { createdAt: { lt: ago(7) }, storageKey: { not: null } } });
    await tx.reportRun.updateMany({ where: { id: { in: runs.map((run) => run.id) } }, data: { storageKey: null } });
    await tx.reportRun.deleteMany({ where: { createdAt: { lt: ago(90) }, storageKey: null } });
    return runs;
  });
  for (const { storageKey } of old) await deleteFile(storageKey!);
};

/** Works out the next runs again, because holidays, working days or the time zone may have changed. */
const schedules: Job = ({ id: companyId }) => withCompany(companyId, (tx) => planAgain(tx, companyId));

const JOBS: Record<string, Job> = { schedules, leave, approvals, documents, endings, tidy };

/**
 * Runs each daily job once for each company and day, in the company's own time zone. Called every
 * minute, so days missed while the server was off are caught up as soon as it is back. Returns how
 * many failed.
 */
export async function runDailyJobs(now = new Date()) {
  let failed = 0;
  for (const { id, timeZone } of await companiesForDailyJobs()) {
    const today = todayIn(timeZone, now);
    const day = toDate(today);
    const runs = await withCompany(id, (tx) => tx.jobRun.findMany({ where: { day } }));
    const done = new Set(runs.map((run) => run.job));
    for (const [job, run] of Object.entries(JOBS)) {
      if (done.has(job)) continue;
      try {
        await run({ id, today });
        await withCompany(id, (tx) => tx.jobRun.createMany({ data: [{ companyId: id, job, day }], skipDuplicates: true }));
      } catch (err) {
        failed++;
        // One company's trouble does not stop the others. It is tried again in a minute.
        console.error(JSON.stringify({ level: 'error', job, companyId: id, error: safeError(err) }));
      }
    }
  }
  return failed;
}
