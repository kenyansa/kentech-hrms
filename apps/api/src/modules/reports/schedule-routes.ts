import {
  type HomeFigures,
  cellText,
  type PauseReason,
  type PersonRef,
  reportScheduleInput,
  schedulePauseInput,
  type ScheduleRow,
  type ScheduleRun,
} from '@hrms/shared';
import { z } from 'zod';
import { ApiError } from '../../lib/errors.ts';
import { type Context, route } from '../../lib/route.ts';
import { mayRun, runReport } from './engine.ts';
import { planner, recipientsFor, removeSchedules, sourceOf, withRecipients } from './schedules.ts';
import { resolve } from './source.ts';
import { STANDARD_REPORTS } from './standard.ts';

/** Checks a schedule as if it ran now, so that it does not fail at seven in the morning. */
async function readSchedule({ tx, me, req }: Context) {
  const { report, period, filters, recipientIds, ...timing } = reportScheduleInput.parse(req.body);
  const { name, definition } = await resolve(tx, me, { report, period, filters });
  if (!mayRun(me, definition)) throw new ApiError(403, 'forbidden');
  const able = new Set((await recipientsFor(tx, definition)).map((person) => person.id));
  const recipients = [...new Set(recipientIds)];
  if (!recipients.every((id) => able.has(id))) throw new ApiError(409, 'recipient_access', 'recipientIds');
  return {
    name,
    recipients,
    data: {
      ...timing,
      standardKey: report.kind === 'standard' ? report.key : null,
      savedId: report.kind === 'saved' ? report.id : null,
      changes: { ...(period && { period }), ...(filters && { filters }) },
      nextRunAt: (await planner(tx, me.company.id))(timing),
      pauseReason: null,
    },
  };
}
const setRecipients = async ({ tx, me }: Context, scheduleId: string, userIds: string[]) => {
  await tx.scheduleRecipient.deleteMany({ where: { scheduleId } });
  await tx.scheduleRecipient.createMany({ data: userIds.map((userId) => ({ companyId: me.company.id, scheduleId, userId })) });
};

/** Figures for the home page. Each is a standard report, so it always agrees with what it opens. */
const FIGURES: { report: string; label: string; column?: string }[] = [
  { report: 'headcount_branch', label: 'People', column: 'closing' },
  { report: 'claims_to_pay', label: 'Claims to pay', column: 'approved' },
  { report: 'leave_away', label: 'Away this week' },
  { report: 'documents_waiting', label: 'Documents to check' },
  { report: 'documents_expiring', label: 'Documents expiring in 60 days' },
  { report: 'joiners', label: 'Joining this month' },
  { report: 'leavers', label: 'Leaving this month' },
  { report: 'endings_probation', label: 'Probation ending in 60 days' },
];
const standard = (key: string) => STANDARD_REPORTS.find((r) => r.key === key)!.definition;

export const scheduleRoutes = [
  route('get', '/reports/figures', 'report.run', async ({ tx, me }): Promise<HomeFigures> => {
    const run = (key: string) => runReport(tx, me, standard(key), { full: false });
    const figures = [];
    for (const { report, label, column } of FIGURES) {
      if (!mayRun(me, standard(report))) continue;
      const { rows, columns, totals } = await run(report);
      const at = columns.findIndex((c) => c.key === column);
      const type = columns[at]?.type;
      const value = type ? cellText(totals[at] ?? 0, type) : String(rows.length);
      figures.push({ report, label, value: type === 'money' ? `${me.company.currency} ${value}` : value });
    }
    if (!mayRun(me, standard('claims_by_category'))) return { figures, spending: null };
    const { groups, columns } = await run('claims_by_category');
    const amount = columns.findIndex((c) => c.key === 'amount');
    const spending = groups
      .map((group) => ({ name: group.name, cents: Number(group.totals[amount] ?? 0) }))
      .sort((a, b) => b.cents - a.cents)
      .map(({ name, cents }) => ({ name, amount: cellText(cents, 'money') }));
    return { figures, spending };
  }),

  /** Who could be sent this report. */
  route('get', '/reports/recipients', 'report.schedule', async ({ tx, me, req }): Promise<PersonRef[]> => {
    const { standard: key, saved: id } = z.object({ standard: z.string().max(60).optional(), saved: z.uuid().optional() }).parse(req.query);
    if (!key && !id) return [];
    const { definition } = await resolve(tx, me, { report: id ? { kind: 'saved', id } : { kind: 'standard', key: key! } });
    if (!mayRun(me, definition)) throw new ApiError(403, 'forbidden');
    return recipientsFor(tx, definition);
  }),

  route('get', '/reports/schedules', 'report.schedule', async ({ tx, me }): Promise<ScheduleRow[]> => {
    const schedules = await tx.reportSchedule.findMany({ where: { ownerId: me.id }, include: withRecipients, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
    return schedules.map((s) => {
      const { report, period, filters } = sourceOf(s);
      const { id, format, frequency, weekday, monthDay, time } = s;
      return {
        id,
        name: s.saved?.name ?? STANDARD_REPORTS.find((r) => r.key === s.standardKey)?.name ?? 'A report that is gone',
        report,
        period,
        filters,
        format,
        frequency,
        weekday,
        monthDay,
        time,
        recipients: s.recipients.map((r) => r.user),
        nextRunAt: s.nextRunAt?.toISOString() ?? null,
        paused: s.pauseReason as PauseReason | null,
      };
    });
  }),
  route('post', '/reports/schedules', 'report.schedule', async (context) => {
    const { tx, me, audit } = context;
    const { name, recipients, data } = await readSchedule(context);
    const { id } = await tx.reportSchedule.create({ data: { ...data, companyId: me.company.id, ownerId: me.id } });
    await setRecipients(context, id, recipients);
    await audit({ action: 'schedule.created', entity: 'schedule', entityId: id, after: { name, frequency: data.frequency, recipients } });
    return { id };
  }),
  route(
    'put',
    '/reports/schedules/:id',
    'report.schedule',
    async (context) => {
      const { tx, id, audit } = context;
      const { name, recipients, data } = await readSchedule(context);
      await tx.reportSchedule.update({ where: { id }, data });
      await setRecipients(context, id, recipients);
      await audit({ action: 'schedule.changed', entity: 'schedule', entityId: id, after: { name, frequency: data.frequency, recipients } });
    },
    'mySchedule',
  ),
  route(
    'put',
    '/reports/schedules/:id/pause',
    'report.schedule',
    async ({ tx, me, id, req, audit }) => {
      const { paused } = schedulePauseInput.parse(req.body);
      const schedule = await tx.reportSchedule.findUniqueOrThrow({ where: { id } });
      const data = paused ? { nextRunAt: null, pauseReason: 'by_owner' } : { nextRunAt: (await planner(tx, me.company.id))(schedule), pauseReason: null };
      await tx.reportSchedule.update({ where: { id }, data });
      await audit({ action: paused ? 'schedule.paused' : 'schedule.resumed', entity: 'schedule', entityId: id });
    },
    'mySchedule',
  ),
  route(
    'delete',
    '/reports/schedules/:id',
    'report.schedule',
    async ({ tx, id, audit }) => {
      await removeSchedules(tx, [id]);
      await audit({ action: 'schedule.deleted', entity: 'schedule', entityId: id });
    },
    'mySchedule',
  ),
  /** Its last runs. Only whether each went well: what is in them is for the people who got them. */
  route(
    'get',
    '/reports/schedules/:id/runs',
    'report.schedule',
    async ({ tx, id }): Promise<ScheduleRun[]> => {
      const runs = await tx.reportRun.findMany({
        where: { scheduleId: id },
        include: { user: { select: { name: true } } },
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        take: 50,
      });
      return runs.map((r) => ({ id: r.id, at: r.createdAt.toISOString(), to: r.user.name, state: r.state }));
    },
    'mySchedule',
  ),
];
