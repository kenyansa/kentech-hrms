import {
  type EmployeeStatus,
  type JobChangeInput,
  type JobFieldName,
  type JobOnDate,
  NEXT_STATUSES,
  type StatusChangeInput,
  todayIn,
} from '@hrms/shared';
import type { Employee, Prisma } from '../../generated/prisma/client.ts';
import { recordChange } from '../../lib/audit.ts';
import { fromDate, toDate, toDateOrNull } from '../../lib/dates.ts';
import type { Tx } from '../../lib/db.ts';
import { ApiError } from '../../lib/errors.ts';
import type { Context } from '../../lib/route.ts';
import { endLeave, settleLeave } from '../leave/service.ts';
import { requireAnOwner } from '../users/service.ts';

// Branch, department, job title, manager and status change by adding dated entries. The employee
// row holds today's values, so lists are quick; the entries say what was true on any date.

const COLUMNS = {
  status: 'status',
  branch: 'branchId',
  department: 'departmentId',
  job_title: 'jobTitleId',
  manager: 'managerId',
} as const satisfies Record<JobFieldName, keyof Employee>;
export const JOB_FIELDS = Object.keys(COLUMNS) as JobFieldName[];

export const displayName = (e: { legalName: string; preferredName: string | null }) => e.preferredName ?? e.legalName;

/** Changes to reporting lines take turns, so two at once cannot form a loop. */
export const lockCompany = ({ tx, me }: Pick<Context, 'tx' | 'me'>) =>
  tx.$queryRaw`SELECT id FROM company WHERE id = ${me.company.id}::uuid FOR UPDATE`;

/** The first entries, dated from the start date. */
export function firstEntries(employee: Employee, changedById: string | null): Prisma.JobHistoryCreateManyInput[] {
  return JOB_FIELDS.filter((field) => employee[COLUMNS[field]] !== null).map((field) => ({
    companyId: employee.companyId,
    employeeId: employee.id,
    field,
    effectiveDate: employee.startDate,
    newValue: employee[COLUMNS[field]],
    changedById,
  }));
}

/**
 * Checks that a change may take effect on this date: not before they started, not in the future,
 * and not before a change already recorded for the same field.
 */
async function checkDate(tx: Tx, employee: Employee, fields: JobFieldName[], date: string, today: string) {
  const start = fromDate(employee.startDate);
  // Someone who has not started yet can still be changed, from their start date.
  const latest = start > today ? start : today;
  if (date < start || date > latest) throw new ApiError(400, 'date_not_allowed', 'effectiveDate');
  const later = await tx.jobHistory.count({
    where: { employeeId: employee.id, field: { in: fields }, effectiveDate: { gt: toDate(date) } },
  });
  if (later > 0) throw new ApiError(409, 'later_change', 'effectiveDate');
}

async function refuseLoop(tx: Tx, employeeIds: string[]) {
  const [loop] = await tx.$queryRaw<{ found: boolean }[]>`
    WITH RECURSIVE above AS (
      SELECT id AS start, manager_id FROM employee WHERE id = ANY(${employeeIds}::uuid[])
      UNION SELECT a.start, e.manager_id FROM above a JOIN employee e ON e.id = a.manager_id
    ) SELECT EXISTS (SELECT FROM above WHERE manager_id = start) AS found`;
  if (loop?.found) throw new ApiError(409, 'reporting_loop', 'managerId');
}

/** Checks that chosen places and people exist, are in use and still work here. */
export async function checkPlaces(
  tx: Tx,
  { branchId, departmentId, jobTitleId, managerId }: Partial<Record<(typeof COLUMNS)[JobFieldName], string | null>>,
) {
  const open = (id: string) => ({ where: { id, archivedAt: null }, select: { id: true } });
  const missing = async (id: string | null | undefined, find: (id: string) => Promise<unknown>) =>
    Boolean(id) && !(await find(id!));
  if (
    (await missing(branchId, (id) => tx.branch.findFirst(open(id)))) ||
    (await missing(departmentId, (id) => tx.department.findFirst(open(id)))) ||
    (await missing(jobTitleId, (id) => tx.jobTitle.findFirst(open(id)))) ||
    (await missing(managerId, (id) => tx.employee.findFirst({ where: { id, status: { not: 'exited' } } })))
  ) {
    throw new ApiError(404, 'not_found');
  }
}

const isSelf = ({ me, id }: Context) => me.employee?.id === id;

/** Nobody changes their own job, except an owner, who may have nobody else to do it. */
function refuseSelf(context: Context) {
  if (isSelf(context) && !context.me.isOwner) throw new ApiError(409, 'not_yourself');
}

export async function changeJob(context: Context, input: JobChangeInput) {
  const { tx, me, id, audit } = context;
  refuseSelf(context);
  await lockCompany(context);
  const employee = await tx.employee.findUniqueOrThrow({ where: { id } });
  if (employee.status === 'exited') throw new ApiError(409, 'wrong_status');
  const changed = JOB_FIELDS.filter(
    (field): field is Exclude<JobFieldName, 'status'> =>
      field !== 'status' && employee[COLUMNS[field]] !== input[COLUMNS[field]],
  );
  if (changed.length === 0) throw new ApiError(409, 'nothing_changed');
  await checkDate(tx, employee, changed, input.effectiveDate, me.today);
  const values = Object.fromEntries(changed.map((field) => [COLUMNS[field], input[COLUMNS[field]]]));
  await checkPlaces(tx, values);
  // What they earned so far was under the policy for their old place.
  await settleLeave(tx, me, [id]);
  if (input.managerId === id) throw new ApiError(409, 'reporting_loop', 'managerId');
  await tx.employee.update({ where: { id }, data: values });
  if (changed.includes('manager')) await refuseLoop(tx, [id]);
  await tx.jobHistory.createMany({
    data: changed.map((field) => ({
      companyId: me.company.id,
      employeeId: id,
      field,
      effectiveDate: toDate(input.effectiveDate),
      oldValue: employee[COLUMNS[field]],
      newValue: input[COLUMNS[field]],
      reason: input.reason,
      changedById: me.id,
    })),
  });
  await audit({
    action: 'employee.job_changed',
    entity: 'employee',
    entityId: id,
    after: { changed, from: input.effectiveDate, reason: input.reason },
  });
}

/** Gives a leaver's team to someone else, dated the day the leaver goes. */
async function handOverTeam({ tx, me, id, audit }: Context, leaver: Employee, newManagerId: string | null, date: string) {
  const team = await tx.employee.findMany({ where: { managerId: id } });
  if (team.length === 0) return;
  if (!newManagerId || newManagerId === id) throw new ApiError(400, 'needs_new_manager', 'newManagerId');
  await checkPlaces(tx, { managerId: newManagerId });
  for (const member of team) {
    // If one of the team takes over, they report to the leaver's own manager.
    const managerId = member.id === newManagerId ? leaver.managerId : newManagerId;
    await tx.employee.update({ where: { id: member.id }, data: { managerId } });
    const [last] = await tx.jobHistory.findMany({
      where: { employeeId: member.id, field: 'manager' },
      orderBy: { effectiveDate: 'desc' },
      take: 1,
    });
    const start = last && last.effectiveDate > member.startDate ? last.effectiveDate : member.startDate;
    await tx.jobHistory.create({
      data: {
        companyId: me.company.id,
        employeeId: member.id,
        field: 'manager',
        // Never before the entry it replaces.
        effectiveDate: start > toDate(date) ? start : toDate(date),
        oldValue: id,
        newValue: managerId,
        reason: `${displayName(leaver)} left`,
        changedById: me.id,
      },
    });
  }
  await refuseLoop(
    tx,
    team.map((member) => member.id),
  );
  await audit({
    action: 'employee.team_handed_over',
    entity: 'employee',
    entityId: id,
    after: { people: team.length, newManagerId },
  });
}

export async function changeStatus(context: Context, input: StatusChangeInput) {
  const { tx, me, id, audit } = context;
  refuseSelf(context);
  await lockCompany(context);
  const employee = await tx.employee.findUniqueOrThrow({
    where: { id },
    include: { user: { include: { roles: { include: { role: true } } } } },
  });
  // As with disabling, only an owner can end an owner's access.
  if (employee.user?.roles.some((r) => r.role.builtIn === 'owner') && !me.isOwner) {
    throw new ApiError(403, 'owner_only');
  }
  if (!NEXT_STATUSES[employee.status].includes(input.status)) throw new ApiError(409, 'wrong_status', 'status');
  await checkDate(tx, employee, ['status'], input.effectiveDate, me.today);

  const leaving = input.status === 'notice' || input.status === 'exited';
  const rehired = employee.status === 'exited';
  const effectiveDate = toDate(input.effectiveDate);
  if (input.status === 'exited') await handOverTeam(context, employee, input.newManagerId, input.effectiveDate);
  if (rehired && employee.managerId) {
    const manager = await tx.employee.findUniqueOrThrow({ where: { id: employee.managerId } });
    if (manager.status === 'exited') {
      await tx.employee.update({ where: { id }, data: { managerId: null } });
      await tx.jobHistory.create({
        data: {
          companyId: me.company.id,
          employeeId: id,
          field: 'manager',
          effectiveDate,
          oldValue: employee.managerId,
          reason: 'Their manager has left',
          changedById: me.id,
        },
      });
    }
  }
  await tx.employee.update({
    where: { id },
    data: {
      status: input.status,
      leavingReason: leaving ? input.leavingReason : null,
      leavingNotes: leaving ? input.leavingNotes : null,
      noticeDate: input.status === 'notice' ? effectiveDate : leaving ? employee.noticeDate : null,
      // Someone who has left was last here on the day the change takes effect.
      lastDay: input.status === 'exited' ? effectiveDate : leaving ? toDateOrNull(input.lastDay) : null,
      // A rehire starts again. The first period stays in the history.
      // Months that were passed over may count now, such as when a suspension ends.
      leaveOpenFrom: employee.leaveOpenFrom < effectiveDate ? employee.leaveOpenFrom : effectiveDate,
      ...(rehired && { startDate: effectiveDate, probationEnd: null, contractEnd: null }),
    },
  });
  await tx.jobHistory.create({
    data: {
      companyId: me.company.id,
      employeeId: id,
      field: 'status',
      effectiveDate,
      oldValue: employee.status,
      newValue: input.status,
      reason: input.reason,
      changedById: me.id,
    },
  });
  if (employee.userId && (input.status === 'exited' || input.status === 'suspended')) {
    // Access is checked on every request as well; this only tidies up.
    const company = await tx.company.findUniqueOrThrow({ where: { id: me.company.id } });
    if (input.status === 'exited' || !company.suspendedCanSignIn) {
      await tx.session.deleteMany({ where: { userId: employee.userId } });
      await tx.emailLink.deleteMany({ where: { userId: employee.userId } });
    }
    await requireAnOwner(tx, me.company.id);
  }
  if (input.status === 'exited') await endLeave(context, id, input.effectiveDate);
  await audit({
    action: rehired ? 'employee.rehired' : 'employee.status_changed',
    entity: 'employee',
    entityId: id,
    before: { status: employee.status, startDate: fromDate(employee.startDate) },
    after: { status: input.status, from: input.effectiveDate, reason: input.reason },
  });
}

/** An invited person has joined: they are now on probation or active, from their start date. */
export async function startEmployment(tx: Tx, user: { id: string; companyId: string }) {
  const employee = await tx.employee.findFirst({
    where: { userId: user.id, status: 'invited' },
    include: { company: true },
  });
  if (!employee) return;
  const today = todayIn(employee.company.timeZone);
  const status: EmployeeStatus =
    employee.probationEnd && fromDate(employee.probationEnd) >= today ? 'probation' : 'active';
  await tx.employee.update({ where: { id: employee.id }, data: { status, leaveOpenFrom: employee.startDate } });
  await tx.jobHistory.create({
    data: {
      companyId: user.companyId,
      employeeId: employee.id,
      field: 'status',
      effectiveDate: employee.startDate,
      oldValue: 'invited',
      newValue: status,
      reason: 'Accepted their invitation',
      changedById: user.id,
    },
  });
  await recordChange(
    tx,
    { companyId: user.companyId, actorId: user.id },
    { action: 'employee.joined', entity: 'employee', entityId: employee.id, after: { status } },
  );
}

/** The value of each job field on a date, as stored. Missing people had not started. */
export async function jobsOn(tx: Tx, date: string, employeeIds: string[]) {
  const rows = await tx.$queryRaw<{ employee_id: string; field: JobFieldName; new_value: string | null }[]>`
    SELECT DISTINCT ON (employee_id, field) employee_id::text, field::text, new_value
    FROM job_history
    WHERE employee_id = ANY(${employeeIds}::uuid[]) AND effective_date <= ${date}::date
    ORDER BY employee_id, field, effective_date DESC, created_at DESC`;
  const jobs = new Map<string, JobOnDate>();
  for (const row of rows) {
    const job =
      jobs.get(row.employee_id) ?? { status: null, branch: null, department: null, job_title: null, manager: null };
    job[row.field] = row.new_value;
    jobs.set(row.employee_id, job);
  }
  return jobs;
}

/** Turns stored IDs into names. Archived places and people who left keep theirs. */
export async function nameJobValues(tx: Tx, values: { field: JobFieldName; value: string | null }[]) {
  const ids = (field: JobFieldName) => ({
    where: { id: { in: values.flatMap((v) => (v.field === field && v.value ? [v.value] : [])) } },
  });
  const named = [
    ...(await tx.branch.findMany(ids('branch'))),
    ...(await tx.department.findMany(ids('department'))),
    ...(await tx.jobTitle.findMany(ids('job_title'))),
    ...(await tx.employee.findMany(ids('manager'))).map((e) => ({ id: e.id, name: displayName(e) })),
  ];
  const names = new Map(named.map(({ id, name }) => [id, name]));
  return (field: JobFieldName, value: string | null) =>
    value === null ? null : field === 'status' ? value : (names.get(value) ?? null);
}
