import { addDays, type EmployeeStatus, type JobOnDate, type Permission, type ReportDefinition } from '@hrms/shared';
import { STATUS } from '@hrms/shared/labels';
import type { Employee } from '../../generated/prisma/client.ts';
import { fromDate, toDate } from '../../lib/dates.ts';
import type { Tx } from '../../lib/db.ts';
import type { Current } from '../auth/session.ts';
import { displayName, jobsOn } from '../people/job.ts';
import { departmentsWithin, employeesFor } from '../people/scope.ts';

/** One run of a report, by one person. */
export interface Run {
  tx: Tx;
  me: Current;
  definition: ReportDefinition;
  from: string | null;
  to: string | null;
  /** The date that departments, branches and statuses are taken from: the end of the period, or today. */
  on: string;
}

/** Someone as they were on the report's date. */
export interface Staff {
  e: Employee;
  name: string;
  status: EmployeeStatus;
  onLeave: boolean;
  branch: string | null;
  department: string | null;
  jobTitle: string | null;
  manager: string | null;
  /** Whether the person running the report may see this one's private details. */
  open: boolean;
}

const names = (rows: { id: string; name: string }[]) => new Map(rows.map((row) => [row.id, row.name]));

/** Everyone the person may run reports about and whose data of this kind they may see. */
export const coveredBy = async ({ tx, me }: Pick<Run, 'tx' | 'me'>, permission: Permission) => ({
  AND: [await employeesFor(tx, me, 'report.run'), await employeesFor(tx, me, permission)],
});

/** The people a report is about, after its filters. */
export async function staffFor(run: Run, permission: Permission): Promise<Map<string, Staff>> {
  const { tx, me, on } = run;
  const { filters } = run.definition;
  const employees = await tx.employee.findMany({
    where: {
      ...(await coveredBy(run, permission)),
      ...(filters.employmentTypes.length > 0 && { employmentType: { in: filters.employmentTypes } }),
    },
    orderBy: [{ legalName: 'asc' }, { id: 'asc' }],
  });
  const ids = employees.map((e) => e.id);
  const jobs = await jobsOn(tx, on, ids);
  const branches = names(await tx.branch.findMany());
  const departments = names(await tx.department.findMany());
  const titles = names(await tx.jobTitle.findMany());
  const managers = names((await tx.employee.findMany()).map((e) => ({ id: e.id, name: displayName(e) })));
  const away = new Set(
    (
      await tx.leaveRequest.findMany({
        where: { state: 'approved', startsOn: { lte: toDate(on) }, endsOn: { gte: toDate(on) } },
        select: { employeeId: true },
      })
    ).map((r) => r.employeeId),
  );
  const open = new Set(
    (await tx.employee.findMany({ where: await employeesFor(tx, me, 'employee.read_sensitive'), select: { id: true } })).map((e) => e.id),
  );
  const inDepartments = new Set<string>();
  for (const id of filters.departmentIds) for (const each of await departmentsWithin(tx, id)) inDepartments.add(each);

  const chosen = (ids: string[] | Set<string>, id: string | null) => {
    const set = new Set(ids);
    return set.size === 0 || (id !== null && set.has(id));
  };
  const staff = new Map<string, Staff>();
  for (const e of employees) {
    // Someone who starts later has no entries yet, so they are shown as they will be.
    const job: JobOnDate = jobs.get(e.id) ?? {
      status: e.status,
      branch: e.branchId,
      department: e.departmentId,
      job_title: e.jobTitleId,
      manager: e.managerId,
    };
    const status = (job.status ?? e.status) as EmployeeStatus;
    const onLeave = away.has(e.id) && status !== 'exited';
    if (
      !(filters.departmentIds.length === 0 || (job.department !== null && inDepartments.has(job.department))) ||
      !chosen(filters.branchIds, job.branch) ||
      !chosen(filters.jobTitleIds, job.job_title) ||
      !chosen(filters.managerIds, job.manager) ||
      !(filters.statuses.length === 0 || filters.statuses.includes(status) || (onLeave && filters.statuses.includes('on_leave')))
    ) {
      continue;
    }
    const nameOf = (map: Map<string, string>, id: string | null) => (id === null ? null : (map.get(id) ?? null));
    staff.set(e.id, {
      e,
      name: displayName(e),
      status,
      onLeave,
      branch: nameOf(branches, job.branch),
      department: nameOf(departments, job.department),
      jobTitle: nameOf(titles, job.job_title),
      manager: nameOf(managers, job.manager),
      open: open.has(e.id),
    });
  }
  return staff;
}

export const statusText = ({ status, onLeave }: Staff) => (onLeave ? 'On leave' : STATUS[status]);

const working = (status: string | null | undefined) => status !== null && status !== undefined && status !== 'exited' && status !== 'invited';

export interface Movement {
  id: string;
  name: string;
  opening: number;
  joined: number;
  left: number;
  closing: number;
  approved: number | null;
}

/** How the number of people changed over the period, for each department or branch. */
export async function movements(run: Run, field: 'department' | 'branch'): Promise<Movement[]> {
  const { tx, me, on } = run;
  // Filters by place and status would hide the very people who joined or left it.
  const staff = await staffFor({ ...run, definition: { ...run.definition, filters: { ...run.definition.filters, statuses: [] } } }, 'employee.read');
  const ids = [...staff.keys()];
  const from = run.from ?? on;
  const before = await jobsOn(tx, addDays(from, -1), ids);
  const after = await jobsOn(tx, on, ids);
  // The approved number is for the whole company, so it means nothing beside part of the people.
  const everyone = (['report.run', 'employee.read'] as const).every((p) => me.grants[p]?.includes('company'));
  const places =
    field === 'department'
      ? (await tx.department.findMany()).map((d) => ({ id: d.id, name: d.name, approved: everyone && !d.archivedAt ? d.approvedHeadcount : null }))
      : (await tx.branch.findMany()).map((b) => ({ id: b.id, name: b.name, approved: null }));
  const rows = new Map<string | null, Movement>(
    [...places, { id: '', name: 'None', approved: null }].map((p) => [p.id || null, { ...p, opening: 0, joined: 0, left: 0, closing: 0 }]),
  );
  for (const [id, { e }] of staff) {
    const [old, now] = [before.get(id), after.get(id)];
    const start = fromDate(e.startDate);
    if (working(old?.status)) rows.get(old![field])!.opening++;
    if (working(now?.status)) rows.get(now![field])!.closing++;
    if (working(now?.status) && start >= from && start <= on) rows.get(now![field])!.joined++;
    if (now?.status === 'exited' && e.lastDay && fromDate(e.lastDay) >= from && fromDate(e.lastDay) <= on) rows.get(now[field])!.left++;
  }
  return [...rows.values()]
    .filter((row) => row.opening + row.joined + row.left + row.closing > 0 || row.approved !== null)
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** People who left, for every hundred who worked here on average. In hundredths of a percent. */
export function turnover(rows: Pick<Movement, 'opening' | 'closing' | 'left'>[]) {
  const sum = (key: 'opening' | 'closing' | 'left') => rows.reduce((total, row) => total + row[key], 0);
  const average = (sum('opening') + sum('closing')) / 2;
  return average === 0 ? null : Math.round((sum('left') / average) * 10_000);
}
