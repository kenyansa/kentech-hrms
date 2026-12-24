import { nextRun, type PauseReason, type PersonRef, type ReportDefinition, type ReportSource, type Timing } from '@hrms/shared';
import type { Prisma } from '../../generated/prisma/client.ts';
import { recordChange } from '../../lib/audit.ts';
import { fromDate } from '../../lib/dates.ts';
import { companiesWithSchedules, type Tx, withCompany } from '../../lib/db.ts';
import { ApiError, safeError } from '../../lib/errors.ts';
import type { Context } from '../../lib/route.ts';
import { activeUsers, type Current, currentFor } from '../auth/session.ts';
import { hrUsers, notify } from '../notifications/notify.ts';
import { checkDefinition, mayRun } from './engine.ts';
import { resolve } from './source.ts';

export const withRecipients = {
  saved: { select: { name: true } },
  recipients: { include: { user: { select: { id: true, name: true } } }, orderBy: { user: { name: 'asc' } } },
} as const satisfies Prisma.ReportScheduleInclude;
type Schedule = Prisma.ReportScheduleGetPayload<{ include: typeof withRecipients }>;

export const sourceOf = ({ standardKey, savedId, changes }: Schedule): ReportSource => ({
  report: savedId ? { kind: 'saved', id: savedId } : { kind: 'standard', key: standardKey! },
  ...(changes as Pick<ReportSource, 'period' | 'filters'>),
});

/** Finds when schedules run next, by the working days of the whole company. */
export async function planner(tx: Tx, companyId: string) {
  const { timeZone } = await tx.company.findUniqueOrThrow({ where: { id: companyId } });
  const { workDays } = await tx.workSchedule.findFirstOrThrow({ where: { isDefault: true } });
  const holidays = new Set((await tx.holiday.findMany({ where: { branchId: null } })).map((h) => fromDate(h.date)));
  const isWorkingDay = (date: string) => workDays.includes(new Date(date).getUTCDay() || 7) && !holidays.has(date);
  return (timing: Timing, after = new Date()) => nextRun(timing, after, timeZone, isWorkingDay);
}

/** Plans everything that is still to come again. */
export async function planAgain(tx: Tx, companyId: string) {
  const plan = await planner(tx, companyId);
  for (const schedule of await tx.reportSchedule.findMany({ where: { nextRunAt: { gt: new Date() } } })) {
    const nextRunAt = plan(schedule);
    if (nextRunAt?.getTime() !== schedule.nextRunAt!.getTime()) await tx.reportSchedule.update({ where: { id: schedule.id }, data: { nextRunAt } });
  }
}

const canGet = (person: Current, definition: ReportDefinition) => Boolean(person.grants['report.run']) && mayRun(person, definition);

/** Who may be sent a report: people who could run it themselves. */
export const recipientsFor = async (tx: Tx, definition: ReportDefinition): Promise<PersonRef[]> =>
  (await activeUsers(tx)).filter((person) => canGet(person, definition)).map(({ id, name }) => ({ id, name }));

/** Deletes schedules, with what they have not started to make. Finished files stay for their usual week. */
export async function removeSchedules(tx: Tx, ids: string[]) {
  await tx.reportRun.deleteMany({ where: { scheduleId: { in: ids }, state: 'waiting', attempts: 0 } });
  await tx.reportRun.updateMany({ where: { scheduleId: { in: ids } }, data: { scheduleId: null } });
  await tx.reportSchedule.deleteMany({ where: { id: { in: ids } } });
}

/** A saved report is going, and every schedule of it with it. Their owners are told. */
export async function stopSchedulesOf({ tx, me }: Context, savedId: string) {
  const schedules = await tx.reportSchedule.findMany({ where: { savedId }, include: withRecipients });
  for (const { id, ownerId, saved } of schedules.filter((s) => s.ownerId !== me.id)) {
    await notify(tx, me.company.id, [ownerId], {
      text: `“${saved!.name}” is no longer sent, because ${me.name} deleted the report.`,
      path: '/app/reports/schedules',
      key: `schedule-gone:${id}`,
      email: { subject: 'A scheduled report has stopped' },
    });
  }
  await removeSchedules(tx, schedules.map((s) => s.id));
}

/** Someone who left, or lost access, must not go on sending company data. */
async function pause(tx: Tx, schedule: Schedule & { companyId: string }, name: string, reason: PauseReason) {
  const { id, companyId, ownerId } = schedule;
  await tx.reportSchedule.update({ where: { id }, data: { nextRunAt: null, pauseReason: reason } });
  const { name: owner } = await tx.user.findUniqueOrThrow({ where: { id: ownerId } });
  const why = reason === 'no_access' ? 'may no longer send it' : 'has to check it, because the report has changed';
  const news = { path: '/app/reports/schedules', email: { subject: 'A scheduled report has stopped' }, key: `schedule-paused:${id}:${Date.now()}` };
  await notify(tx, companyId, [ownerId], { ...news, text: `“${name}” is no longer sent on a schedule. Check it and turn it on again.` });
  await notify(
    tx,
    companyId,
    (await hrUsers(tx)).filter((user) => user !== ownerId),
    { ...news, path: '/app/reports', text: `“${name}” is no longer sent on a schedule, because ${owner} ${why}.` },
  );
  await recordChange(tx, { companyId, actorId: null }, { action: 'schedule.paused', entity: 'schedule', entityId: id, after: { name, reason } });
}

/** Starts one report for each recipient. The next run is planned in the same transaction, so none is made twice. */
async function start(tx: Tx, schedule: Schedule & { companyId: string }) {
  const { id, companyId, ownerId } = schedule;
  const owner = await currentFor(tx, ownerId);
  let found;
  try {
    if (!owner?.grants['report.schedule'] || !owner.grants['report.run']) throw new ApiError(403, 'forbidden');
    found = await resolve(tx, owner, sourceOf(schedule));
    checkDefinition(found.definition);
    if (!mayRun(owner, found.definition)) throw new ApiError(403, 'forbidden');
  } catch (err) {
    if (!(err instanceof ApiError)) throw err;
    return pause(tx, schedule, schedule.saved?.name ?? found?.name ?? 'A report', err.code === 'report_fields' ? 'report_changed' : 'no_access');
  }
  const { name, definition } = found;
  const left: string[] = [];
  for (const { user } of schedule.recipients) {
    const person = await currentFor(tx, user.id);
    if (person && canGet(person, definition)) {
      await tx.reportRun.create({ data: { companyId, userId: user.id, scheduleId: id, name, definition, format: schedule.format } });
    } else left.push(user.name);
  }
  if (left.length > 0) {
    await notify(tx, companyId, [ownerId], {
      text: `“${name}” is no longer sent to ${left.join(', ')}, who may not see it.`,
      path: '/app/reports/schedules',
      key: `schedule-left:${id}:${left.join()}`,
      email: { subject: 'A scheduled report reaches fewer people' },
    });
  }
  // From now and not from the last time, so that a day without the server is made up for once.
  await tx.reportSchedule.update({ where: { id }, data: { nextRunAt: (await planner(tx, companyId))(schedule) } });
}

/** Starts every schedule that is due. `runExports` then makes the files and sends them. */
export async function runSchedules() {
  for (const companyId of await companiesWithSchedules()) {
    try {
      let more = true;
      while (more) {
        more = await withCompany(companyId, async (tx) => {
          const [due] = await tx.$queryRaw<{ id: string }[]>`
            SELECT id::text FROM report_schedule WHERE next_run_at <= now()
            ORDER BY next_run_at LIMIT 1 FOR UPDATE SKIP LOCKED`;
          if (!due) return false;
          await start(tx, await tx.reportSchedule.findUniqueOrThrow({ where: { id: due.id }, include: withRecipients }));
          return true;
        });
      }
    } catch (err) {
      // Tried again in a moment. The other companies go on.
      console.error(JSON.stringify({ level: 'error', job: 'schedules', companyId, error: safeError(err) }));
    }
  }
}
