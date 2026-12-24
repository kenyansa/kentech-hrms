import { randomUUID } from 'node:crypto';
import { formatDays, addDays, addMonths, hasBalance, type HalfDay, type LeaveRules, monthsEnd } from '@hrms/shared';
import { Prisma } from '../../generated/prisma/client.ts';
import { formatDate, fromDate, toDate, toDateOrNull } from '../../lib/dates.ts';
import type { Tx } from '../../lib/db.ts';
import { decrypt, encrypt } from '../../lib/encryption.ts';
import { ApiError, type ErrorCode } from '../../lib/errors.ts';
import type { Context } from '../../lib/route.ts';
import type { Current } from '../auth/session.ts';
import { holidaysFor, type LeavePerson, loadPeople, portionsOf, type Request, waiting } from './book.ts';
import { tellAboutLeave } from './notices.ts';
import {
  type Book,
  countDays,
  type Entry,
  lastDate,
  lowestFrom,
  missingRows,
  type Policy,
  policyOn,
  type Portion,
  project,
} from './rules.ts';

interface Who {
  company: { id: string };
  today: string;
}

export const noteContext = (requestId: string) => `leave_request:${requestId}:note`;
export const readNote = ({ id, note }: { id: string; note: string | null }) =>
  note === null ? null : decrypt(note, noteContext(id));
export const packNote = (requestId: string, note: string) => (note ? encrypt(note, noteContext(requestId)) : null);

/** Nobody changes their own leave, except an owner, who may have nobody else to do it. */
export function refuseSelf(me: Current, employeeId: string) {
  if (me.employee?.id === employeeId && !me.isOwner) throw new ApiError(409, 'not_yourself');
}

const totalOf = (portions: Portion[]) => portions.reduce((sum, p) => sum + p.days, 0);

const toRow = (companyId: string, employeeId: string, typeId: string, entry: Entry) => ({
  companyId,
  employeeId,
  typeId,
  kind: entry.kind,
  item: entry.item,
  sequence: entry.sequence,
  days: entry.days,
  policyId: entry.policyId,
  date: toDate(entry.date),
  expiresOn: toDateOrNull(entry.expiresOn),
});

/**
 * Brings the ledger of these people up to date, and locks their balances until the transaction
 * ends. Everything that adds to a ledger starts here, so that changes to one person take turns.
 * It can run any number of times: days are only added if they are missing.
 */
export async function settleLeave(tx: Tx, { company, today }: Who, employeeIds: string[]) {
  // Always in the same order, so two runs cannot wait for each other.
  await tx.$queryRaw`SELECT id FROM employee WHERE id = ANY(${employeeIds}::uuid[]) ORDER BY id FOR UPDATE`;
  const people = await loadPeople(tx, company.id, employeeIds, today);
  const rows: Prisma.LeaveLedgerCreateManyInput[] = [];
  for (const person of people.values()) {
    for (const [typeId, book] of person.books) {
      const missing = missingRows(book, today);
      book.posted.push(...missing);
      rows.push(...missing.map((entry) => toRow(company.id, person.id, typeId, entry)));
    }
  }
  if (rows.length > 0) await tx.leaveLedger.createMany({ data: rows });
  await tx.employee.updateMany({
    where: { id: { in: employeeIds }, leaveOpenFrom: { lt: toDate(today) } },
    data: { leaveOpenFrom: toDate(today) },
  });
  for (const { books } of people.values()) {
    for (const book of books.values()) if (book.person.openFrom < today) book.person.openFrom = today;
  }
  return people;
}

export const settleOne = async (tx: Tx, who: Who, employeeId: string) =>
  (await settleLeave(tx, who, [employeeId])).get(employeeId)!;

export interface Asked {
  startsOn: string;
  endsOn: string;
  half: HalfDay | null;
}

export async function countFor(tx: Tx, person: LeavePerson, policy: Pick<LeaveRules, 'unit'>, asked: Asked, month: number) {
  const holidays = await holidaysFor(tx, person.branchId, asked.startsOn, asked.endsOn);
  return countDays(asked, policy.unit, { workDays: person.workDays, holidays }, month);
}

export interface Checked {
  policy: Policy;
  book: Book;
  portions: Portion[];
  days: number;
  /** Why the leave cannot be taken, if it cannot. */
  problem: { code: ErrorCode; field?: string } | null;
}

/** Whether enough days are left, now and at every later booking. */
export function enoughDays(person: LeavePerson, typeId: string, policy: Policy, portions: Portion[], exceptId?: string) {
  if (!hasBalance(policy.earned) || portions.length === 0) return true;
  const book = person.books.get(typeId)!;
  const extra = [...waiting(person, typeId, exceptId), ...portions];
  const lowest = lowestFrom(project(book, lastDate(book, extra), extra), portions[0]!.date);
  return lowest >= -Math.round(policy.overdraw * 100);
}

/** Checks leave against the policy. `byHr` skips the rules that HR may decide to waive. */
export async function checkLeave(
  tx: Tx,
  { today }: Who,
  person: LeavePerson,
  typeId: string,
  asked: Asked,
  { exceptId, byHr = false }: { exceptId?: string; byHr?: boolean } = {},
): Promise<Checked> {
  const { startsOn, endsOn, half } = asked;
  // Also keeps the work below small, whatever dates arrive.
  const earliest = byHr ? person.startDate : addDays(today, -60);
  if (startsOn < earliest || endsOn > addMonths(today, 24)) throw new ApiError(400, 'leave_dates', 'startsOn');
  const type = await tx.leaveType.findUnique({ where: { id: typeId } });
  const book = person.books.get(typeId);
  const policy = book && policyOn(book.policies, book.group, startsOn);
  if (!type?.isActive || !policy) throw new ApiError(409, 'leave_not_offered', 'typeId');

  const portions = await countFor(tx, person, policy, asked, book.month);
  const days = totalOf(portions);
  const tooLong =
    policy.earned === 'per_event' &&
    (policy.unit === 'calendar_months'
      ? endsOn > monthsEnd(startsOn, policy.days)
      : days > Math.round(policy.days * 100));
  const overlaps = [...person.requests.values()].flat().some((r) => {
    if (r.id === exceptId || fromDate(r.startsOn) > endsOn || fromDate(r.endsOn) < startsOn) return false;
    // A morning and an afternoon of the same day fit together.
    return r.half === null || half === null || r.half === half;
  });
  const checks: [boolean, ErrorCode, string?][] = [
    [startsOn < person.startDate || (person.lastDay !== null && endsOn > person.lastDay), 'outside_employment', 'startsOn'],
    [half !== null && !policy.halfDays, 'no_half_days', 'half'],
    [days === 0, 'no_working_days', 'startsOn'],
    [overlaps, 'overlapping_leave', 'startsOn'],
    [
      !byHr &&
        ((policy.sex !== null && person.sex !== policy.sex) ||
          startsOn < addMonths(person.startDate, policy.minServiceMonths)),
      'not_eligible',
      'typeId',
    ],
    [!byHr && policy.noticeDays > 0 && startsOn < addDays(today, policy.noticeDays), 'too_little_notice', 'startsOn'],
    [tooLong, 'leave_too_long', 'endsOn'],
    [!enoughDays(person, typeId, policy, portions, exceptId), 'insufficient_balance'],
  ];
  const found = checks.find(([wrong]) => wrong);
  return { policy, book, portions, days, problem: found ? { code: found[1], field: found[2] } : null };
}

export const refuse = ({ problem }: Pick<Checked, 'problem'>) => {
  if (problem) throw new ApiError(409, problem.code, problem.field);
};

export const needsDocument = ({ policy, days }: Pick<Checked, 'policy' | 'days'>) =>
  policy.documentAfter !== null && days > policy.documentAfter * 100;

export const yearRows = (companyId: string, portions: Portion[]) =>
  portions.map((p) => ({ companyId, yearStart: toDate(p.yearStart), date: toDate(p.date), days: p.days }));

/** Replaces the days of a request, and charges or returns the difference if it is approved. */
export async function setPortions(
  tx: Tx,
  { companyId, actorId, reason = null }: { companyId: string; actorId: string | null; reason?: string | null },
  request: Pick<Request, 'id' | 'employeeId' | 'typeId' | 'policyId'>,
  portions: Portion[],
  { charge }: { charge: boolean },
) {
  await tx.leaveRequestYear.deleteMany({ where: { requestId: request.id } });
  await tx.leaveRequestYear.createMany({
    data: yearRows(companyId, portions).map((row) => ({ ...row, requestId: request.id })),
  });
  await tx.leaveRequest.update({ where: { id: request.id }, data: { days: totalOf(portions) } });
  if (charge) await chargeLeave(tx, { companyId, actorId, reason }, request, portions);
}

/** Adds rows until the ledger has charged exactly these days for a request. */
export async function chargeLeave(
  tx: Tx,
  { companyId, actorId, reason = null }: { companyId: string; actorId: string | null; reason?: string | null },
  request: Pick<Request, 'id' | 'employeeId' | 'typeId' | 'policyId'>,
  portions: Portion[],
) {
  const policy = await tx.leavePolicy.findUniqueOrThrow({ where: { id: request.policyId } });
  if (!hasBalance(policy.earned)) return;
  const { employeeId, typeId } = request;
  const prefix = `taken:${request.id}:`;
  const posted = await tx.leaveLedger.findMany({
    where: { employeeId, typeId, item: { startsWith: prefix } },
    orderBy: { sequence: 'asc' },
  });
  const years = new Set([...portions.map((p) => p.yearStart), ...posted.map((row) => row.item.slice(prefix.length))]);
  const rows = [...years].flatMap((year): Prisma.LeaveLedgerCreateManyInput[] => {
    const before = posted.filter((row) => row.item === prefix + year);
    const portion = portions.find((p) => p.yearStart === year);
    const days = -(portion?.days ?? 0) - before.reduce((sum, row) => sum + row.days, 0);
    if (days === 0) return [];
    return [
      {
        companyId,
        employeeId,
        typeId,
        policyId: request.policyId,
        kind: days < 0 ? 'taken' : 'returned',
        days,
        // One date for all rows of a request and year, so that they cancel out on every day.
        date: before[0]?.date ?? toDate(portion!.date),
        item: prefix + year,
        sequence: before.length,
        reason,
        createdById: actorId,
      },
    ];
  });
  if (rows.length > 0) await tx.leaveLedger.createMany({ data: rows });
}

const open = { state: { in: ['pending', 'approved'] } } satisfies Prisma.LeaveRequestWhereInput;

/** Takes approved leave off the calendar and gives its days back. */
export async function cancelLeave({ tx, me }: Context, request: Request, reason: string) {
  const who = { companyId: me.company.id, actorId: me.id, reason: reason || 'Cancelled' };
  await chargeLeave(tx, who, request, []);
  await tx.leaveRequest.update({ where: { id: request.id }, data: { state: 'cancelled' } });
  await settleOne(tx, me, request.employeeId);
}

export async function shortenLeave({ tx, me }: Context, person: LeavePerson, request: Request, endsOn: string, reason: string) {
  const policy = await tx.leavePolicy.findUniqueOrThrow({ where: { id: request.policyId } });
  const month = person.books.get(request.typeId)!.month;
  const portions = await countFor(tx, person, policy, { startsOn: fromDate(request.startsOn), endsOn, half: request.half }, month);
  await tx.leaveRequest.update({ where: { id: request.id }, data: { endsOn: toDate(endsOn) } });
  await setPortions(tx, { companyId: me.company.id, actorId: me.id, reason }, request, portions, { charge: true });
  await settleOne(tx, me, request.employeeId);
}

/** Someone leaves: leave after their last day is given back, so what is left can be paid out. */
export async function endLeave(context: Context, employeeId: string, lastDay: string) {
  const { tx, me } = context;
  const person = await settleOne(tx, me, employeeId);
  const later = await tx.leaveRequest.findMany({
    where: { employeeId, state: 'approved', endsOn: { gt: toDate(lastDay) } },
    include: { years: true },
  });
  for (const request of later) {
    if (fromDate(request.startsOn) > lastDay) await cancelLeave(context, request, 'They left');
    else await shortenLeave(context, person, request, lastDay, 'They left');
  }
}

/** Counts leave again after holidays were added or removed. Returns how many requests changed. */
export async function recountLeave({ tx, me, audit }: Context, dates: string[]) {
  const touched = await tx.leaveRequest.findMany({
    where: {
      ...open,
      policy: { unit: 'working_days' },
      OR: dates.map((date) => ({ startsOn: { lte: toDate(date) }, endsOn: { gte: toDate(date) } })),
    },
  });
  if (dates.length === 0 || touched.length === 0) return 0;
  const people = await settleLeave(tx, me, [...new Set(touched.map((r) => r.employeeId))]);
  // Read again now that they are locked.
  const requests = await tx.leaveRequest.findMany({
    where: { ...open, id: { in: touched.map((r) => r.id) } },
    include: { years: true, policy: true },
  });
  const who = { companyId: me.company.id, actorId: me.id, reason: 'Holidays changed' };
  let changed = 0;
  for (const request of requests) {
    const person = people.get(request.employeeId)!;
    const asked = { startsOn: fromDate(request.startsOn), endsOn: fromDate(request.endsOn), half: request.half };
    const portions = await countFor(tx, person, request.policy, asked, person.books.get(request.typeId)!.month);
    if (JSON.stringify(portions) === JSON.stringify(portionsOf(request))) continue;
    await setPortions(tx, who, request, portions, { charge: request.state === 'approved' });
    await audit({
      action: 'leave.recounted',
      entity: 'leave',
      entityId: request.id,
      before: { days: request.days / 100 },
      after: { days: totalOf(portions) / 100 },
    });
    await tellAboutLeave(
      { tx, me },
      [request.employeeId],
      request.typeId,
      (type) => `Holidays changed, so your ${type} from ${formatDate(asked.startsOn)} now uses ${formatDays(totalOf(portions) / 100)}.`,
      `/app/leave/requests/${request.id}`,
    );
    changed++;
  }
  if (changed > 0) await settleLeave(tx, me, [...new Set(requests.map((r) => r.employeeId))]);
  return changed;
}

/** Adds one row that a person decided on. */
export const addEntry = (
  tx: Tx,
  companyId: string,
  row: Omit<Prisma.LeaveLedgerCreateManyInput, 'companyId' | 'item'> & { item?: string },
) => tx.leaveLedger.create({ data: { item: `adjustment:${randomUUID()}`, ...row, companyId } });
