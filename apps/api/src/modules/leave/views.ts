import { addMonths, hasBalance, type LeaveBalance, type LeaveRequestRow, type LedgerRow } from '@hrms/shared';
import type { Prisma } from '../../generated/prisma/client.ts';
import { fromDate, toDate } from '../../lib/dates.ts';
import type { Tx } from '../../lib/db.ts';
import { displayName } from '../people/job.ts';
import { type LeavePerson, portionsOf, toEntry, waiting } from './book.ts';
import { balanceOf, fromHundredths, missingRows, mostFrom, paySplit, policyOn, type Portion, project, yearStart } from './rules.ts';

/** Names of others who share a manager with someone, or manage them, and are away on these days. */
export async function awayWith(tx: Tx, employeeId: string, from: string, to: string) {
  const { managerId } = await tx.employee.findUniqueOrThrow({ where: { id: employeeId } });
  const requests = await tx.leaveRequest.findMany({
    where: {
      state: 'approved',
      startsOn: { lte: toDate(to) },
      endsOn: { gte: toDate(from) },
      employeeId: { not: employeeId },
      employee: { OR: [{ managerId: employeeId }, ...(managerId ? [{ managerId }, { id: managerId }] : [])] },
    },
    include: { employee: true },
    orderBy: { startsOn: 'asc' },
  });
  return [...new Set(requests.map((r) => displayName(r.employee)))];
}

const sum = (portions: { days: number }[]) => portions.reduce((total, p) => total + p.days, 0);

/** Each kind of leave that is open to someone, as it stands on a date. */
export function balancesOf(person: LeavePerson, types: { id: string; name: string }[], date: string): LeaveBalance[] {
  return types.flatMap((type): LeaveBalance[] => {
    const book = person.books.get(type.id)!;
    const policy = policyOn(book.policies, book.group, date);
    // Someone whose sex is not recorded is shown both, and asked to complete their record.
    if (!policy || (policy.sex !== null && person.sex !== null && policy.sex !== person.sex)) return [];
    const year = yearStart(date, book.month);
    const requests = person.requests.get(type.id) ?? [];
    const approved = requests.filter((r) => r.state === 'approved').flatMap(portionsOf);
    const pending = waiting(person, type.id);
    const kept = hasBalance(policy.earned);
    const now = project(book, date);
    const expiring = now.lots
      .filter((lot) => lot.expiresOn !== null)
      .sort((a, b) => a.expiresOn!.localeCompare(b.expiresOn!));
    return [
      {
        type: { id: type.id, name: type.name },
        unit: policy.unit,
        earned: policy.earned,
        entitlement: policy.days,
        halfDays: policy.halfDays,
        noticeDays: policy.noticeDays,
        documentAfter: policy.documentAfter,
        balance: kept ? fromHundredths(balanceOf(now)) : null,
        booked: fromHundredths(sum(approved.filter((p) => p.date > date))),
        pending: fromHundredths(sum(pending)),
        available: kept ? fromHundredths(mostFrom(book, date, pending)) : null,
        carried: fromHundredths(expiring.reduce((total, lot) => total + lot.left, 0)),
        expiresOn: expiring[0]?.expiresOn ?? null,
        takenThisYear: fromHundredths(sum(approved.filter((p) => p.yearStart === year && p.date <= date))),
      },
    ];
  });
}

/** Days split by rate of pay, counting those of the same kind taken earlier in each leave year. */
export function payFor(person: LeavePerson, typeId: string, policyId: string, portions: Portion[], exceptId?: string) {
  const { payBands } = person.books.get(typeId)!.policies.find((p) => p.id === policyId)!;
  const others = (person.requests.get(typeId) ?? []).filter((r) => r.id !== exceptId && r.state === 'approved');
  const byRate = new Map<number, number>();
  for (const portion of portions) {
    const before = sum(
      others.flatMap(portionsOf).filter((p) => p.yearStart === portion.yearStart && p.date < portion.date),
    );
    for (const { percent, days } of paySplit(payBands, before, portion.days)) {
      byRate.set(percent, (byRate.get(percent) ?? 0) + days);
    }
  }
  return [...byRate].map(([percent, days]) => ({ percent, days: fromHundredths(days) }));
}

export const byYear = (portions: Portion[]) =>
  portions.map((p) => ({ year: p.yearStart, days: fromHundredths(p.days) }));

export const withNames = { type: true, employee: true, policy: true } as const;
export const toRequestRow = (r: Prisma.LeaveRequestGetPayload<{ include: typeof withNames }>): LeaveRequestRow => ({
  id: r.id,
  employee: { id: r.employee.id, name: displayName(r.employee) },
  type: { id: r.type.id, name: r.type.name },
  startsOn: fromDate(r.startsOn),
  endsOn: fromDate(r.endsOn),
  half: r.half,
  days: fromHundredths(r.days),
  unit: r.policy.unit,
  state: r.state,
  createdAt: r.createdAt.toISOString(),
});

/** Every row of one ledger, newest first, with days that are due but not written yet. */
export async function ledgerOf(tx: Tx, person: LeavePerson, typeId: string, today: string): Promise<LedgerRow[]> {
  const rows = await tx.leaveLedger.findMany({
    where: { employeeId: person.id, typeId },
    include: { createdBy: { select: { name: true } } },
    orderBy: [{ date: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
  });
  const all = [
    ...rows.map((row) => ({ ...toEntry(row), id: row.id, reason: row.reason, by: row.createdBy?.name ?? null })),
    ...missingRows(person.books.get(typeId)!, today).map((entry) => ({
      ...entry,
      id: `${entry.item}:${entry.sequence}`,
      reason: null,
      by: null,
    })),
  ].sort((a, b) => a.date.localeCompare(b.date));
  let balance = 0;
  return all
    .map(({ id, date, kind, days, expiresOn, reason, by }) => {
      balance += days;
      return { id, date, kind, days: fromHundredths(days), balance: fromHundredths(balance), expiresOn, reason, by };
    })
    .reverse();
}

/** The balance after everything booked, for lists of many people. */
export function lineFor(person: LeavePerson, typeId: string, date: string) {
  const book = person.books.get(typeId)!;
  const approved = (person.requests.get(typeId) ?? []).filter((r) => r.state === 'approved').flatMap(portionsOf);
  const pending = waiting(person, typeId);
  return {
    balance: fromHundredths(balanceOf(project(book, date))),
    booked: fromHundredths(sum(approved.filter((p) => p.date > date))),
    pending: fromHundredths(sum(pending)),
    available: fromHundredths(mostFrom(book, date, pending)),
  };
}

/** The first and last day of the month a date is in, unless told otherwise. */
export const monthOf = (date: string) => {
  const first = `${date.slice(0, 7)}-01`;
  return { from: first, to: fromDate(new Date(toDate(addMonths(first, 1)).getTime() - 86_400_000)) };
};

