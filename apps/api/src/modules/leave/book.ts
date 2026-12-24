import type { LeaveRules, PayBand } from '@hrms/shared';
import type { EmployeeStatus, LeaveLedger, LeavePolicy, LeaveRequest, LeaveRequestYear } from '../../generated/prisma/client.ts';
import { fromDate, fromDateOrNull, toDate } from '../../lib/dates.ts';
import type { Tx } from '../../lib/db.ts';
import { type Book, type Entry, fromHundredths, type Group, type Person, type Policy, toHundredths } from './rules.ts';

// Reads what rules.ts needs from the database.

/** The rules of a policy as columns. */
export const policyColumns = (rules: LeaveRules) => ({
  ...rules,
  days: toHundredths(rules.days),
  carryMax: rules.carryOver === 'limited' ? toHundredths(rules.carryMax ?? 0) : null,
  carryMonths: rules.carryOver === 'none' ? null : rules.carryMonths,
  overdraw: toHundredths(rules.overdraw),
});

export const rulesOf = (p: LeavePolicy): LeaveRules => ({
  days: fromHundredths(p.days),
  unit: p.unit,
  earned: p.earned,
  joiners: p.joiners,
  payBands: p.payBands as unknown as PayBand[],
  minServiceMonths: p.minServiceMonths,
  sex: p.sex,
  carryOver: p.carryOver,
  carryMax: p.carryMax === null ? null : fromHundredths(p.carryMax),
  carryMonths: p.carryMonths,
  overdraw: fromHundredths(p.overdraw),
  halfDays: p.halfDays,
  noticeDays: p.noticeDays,
  documentAfter: p.documentAfter,
  approval: p.approval,
});

export type Request = LeaveRequest & { years: LeaveRequestYear[] };

export const portionsOf = (request: Pick<Request, 'years'>) =>
  request.years
    .map((y) => ({ yearStart: fromDate(y.yearStart), date: fromDate(y.date), days: y.days }))
    .sort((a, b) => a.date.localeCompare(b.date));

export interface LeavePerson {
  id: string;
  sex: 'female' | 'male' | null;
  startDate: string;
  /** Known once they are on notice or have left. */
  lastDay: string | null;
  status: EmployeeStatus;
  branchId: string | null;
  managerId: string | null;
  workDays: number[];
  /** By type. */
  books: Map<string, Book>;
  /** Pending and approved, by type. */
  requests: Map<string, Request[]>;
}

export const toEntry = (row: LeaveLedger): Entry => ({
  kind: row.kind,
  days: row.days,
  date: fromDate(row.date),
  expiresOn: fromDateOrNull(row.expiresOn),
  item: row.item,
  sequence: row.sequence,
  policyId: row.policyId,
});

function groupBy<T>(rows: T[], key: (row: T) => string) {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const group = groups.get(key(row));
    if (group) group.push(row);
    else groups.set(key(row), [row]);
  }
  return groups;
}

export async function loadPolicies(tx: Tx) {
  const rows = await tx.leavePolicy.findMany({ orderBy: { version: 'asc' } });
  const firsts = new Map<string, string | null>();
  for (const p of rows) if (!firsts.has(p.seriesId)) firsts.set(p.seriesId, fromDateOrNull(p.startsOn));
  const policies = rows.map(
    (p): Policy & { typeId: string } => ({
      ...rulesOf(p),
      id: p.id,
      typeId: p.typeId,
      seriesId: p.seriesId,
      version: p.version,
      startsOn: fromDateOrNull(p.startsOn),
      seriesStartsOn: firsts.get(p.seriesId)!,
      ended: p.ended,
      priority: p.priority,
      branchId: p.branchId,
      departmentId: p.departmentId,
      employmentType: p.employmentType,
    }),
  );
  return groupBy(policies, (p) => p.typeId);
}

/** Everything about the leave of these people. */
export async function loadPeople(tx: Tx, companyId: string, employeeIds: string[], today: string) {
  const company = await tx.company.findUniqueOrThrow({ where: { id: companyId } });
  const types = await tx.leaveType.findMany({ select: { id: true } });
  const policies = await loadPolicies(tx);
  const mine = { where: { employeeId: { in: employeeIds } } };
  const employees = await tx.employee.findMany({ where: { id: { in: employeeIds } } });
  const statuses = groupBy(
    await tx.jobHistory.findMany({
      where: { ...mine.where, field: 'status' },
      orderBy: [{ effectiveDate: 'asc' }, { createdAt: 'asc' }],
    }),
    (row) => row.employeeId,
  );
  const ledger = groupBy(await tx.leaveLedger.findMany(mine), (row) => `${row.employeeId}:${row.typeId}`);
  const requests = groupBy(
    await tx.leaveRequest.findMany({
      where: { ...mine.where, state: { in: ['pending', 'approved'] } },
      include: { years: true },
      orderBy: { startsOn: 'asc' },
    }),
    (row) => row.employeeId,
  );
  const parents = new Map((await tx.department.findMany()).map((d) => [d.id, d.parentId]));
  const within = (departmentId: string | null) => {
    const ids: string[] = [];
    for (let id = departmentId; id && !ids.includes(id); id = parents.get(id) ?? null) ids.push(id);
    return ids;
  };
  const schedules = await tx.workSchedule.findMany();
  const usual = schedules.find((s) => s.isDefault)!;

  const people = new Map<string, LeavePerson>();
  for (const e of employees) {
    const history = (statuses.get(e.id) ?? []).map((row) => ({
      date: fromDate(row.effectiveDate),
      status: row.newValue as EmployeeStatus,
    }));
    const lastDay = fromDateOrNull(e.lastDay);
    // They earn nothing after a last day that is already known.
    if (e.status === 'notice' && lastDay && lastDay >= today) history.push({ date: lastDay, status: 'exited' });
    const person: Person = {
      startDate: fromDate(e.startDate),
      openFrom: fromDate(e.leaveOpenFrom),
      statuses: history,
      suspendedEarns: company.suspendedEarnsLeave,
    };
    const group: Group = {
      branchId: e.branchId,
      departmentIds: within(e.departmentId),
      employmentType: e.employmentType,
    };
    people.set(e.id, {
      id: e.id,
      sex: e.sex,
      startDate: person.startDate,
      lastDay,
      status: e.status,
      branchId: e.branchId,
      managerId: e.managerId,
      workDays: (schedules.find((s) => s.id === e.workScheduleId) ?? usual).workDays,
      books: new Map(
        types.map(({ id }) => [
          id,
          {
            person,
            group,
            policies: policies.get(id) ?? [],
            month: company.leaveYearStartMonth,
            posted: (ledger.get(`${e.id}:${id}`) ?? []).map(toEntry),
          },
        ]),
      ),
      requests: groupBy(requests.get(e.id) ?? [], (r) => r.typeId),
    });
  }
  return people;
}

/** Days that wait for approval, which are held back from the balance. */
export const waiting = (person: LeavePerson, typeId: string, exceptId?: string) =>
  (person.requests.get(typeId) ?? [])
    .filter((r) => r.state === 'pending' && r.id !== exceptId)
    .flatMap((r) => portionsOf(r));

/** The holidays a branch keeps between two dates. */
export async function holidaysFor(tx: Tx, branchId: string | null, from: string, to: string) {
  const rows = await tx.holiday.findMany({
    where: {
      date: { gte: toDate(from), lte: toDate(to) },
      AND: { OR: [{ branchId: null }, ...(branchId ? [{ branchId }] : [])] },
    },
  });
  return new Set(rows.map((h) => fromDate(h.date)));
}
