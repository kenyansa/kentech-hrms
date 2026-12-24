import { randomUUID } from 'node:crypto';
import { formatDays,
  belowTheLaw,
  type GrantBatchView,
  type GrantPreviewRow,
  hasBalance,
  leaveGrantInput,
  leaveGrantPreviewInput,
  type LeaveLaw,
  type LeavePolicyView,
  leavePolicyEndInput,
  leavePolicyInput,
  type LeaveSetup,
  leaveSettingsInput,
  leaveTypeInput,
  type Page,
} from '@hrms/shared';
import type { LeavePolicy, Prisma } from '../../generated/prisma/client.ts';
import { fromDate, fromDateOrNull, toDate, toDateOrNull } from '../../lib/dates.ts';
import type { Tx } from '../../lib/db.ts';
import { ApiError, isUniqueViolation } from '../../lib/errors.ts';
import { readList } from '../../lib/list.ts';
import { type Context, retryKey, route } from '../../lib/route.ts';
import { displayName, lockCompany } from '../people/job.ts';
import { departmentsWithin, employeesFor } from '../people/scope.ts';
import { type LeavePerson, loadPeople, policyColumns, rulesOf } from './book.ts';
import { tellAboutLeave } from './notices.ts';
import { balanceOf, type Book, type Entry, fromHundredths, policyOn, project, toHundredths } from './rules.ts';
import { settleLeave } from './service.ts';

const uniqueName = (err: unknown) => {
  throw isUniqueViolation(err) ? new ApiError(409, 'name_taken', 'name') : err;
};

const policyView = (p: LeavePolicy): LeavePolicyView => ({
  ...rulesOf(p),
  id: p.id,
  seriesId: p.seriesId,
  branchId: p.branchId,
  departmentId: p.departmentId,
  employmentType: p.employmentType,
  priority: p.priority,
  startsOn: fromDateOrNull(p.startsOn),
  legalReason: p.legalReason,
});

/** Leaves out versions that a newer one has already replaced. */
function current(policies: LeavePolicy[], today: string) {
  const started = (p: LeavePolicy) => p.startsOn === null || fromDate(p.startsOn) <= today;
  return policies.filter((p) => {
    const newer = policies.filter((o) => o.seriesId === p.seriesId && o.version > p.version);
    const start = p.startsOn?.getTime() ?? 0;
    return !p.ended && !newer.some((o) => started(o) || (o.startsOn?.getTime() ?? 0) <= start);
  });
}

const leaveRecorded = async (tx: Tx) => (await tx.leaveLedger.count()) + (await tx.leaveRequest.count()) > 0;

async function nextVersion(tx: Tx, seriesId: string) {
  const { _max } = await tx.leavePolicy.aggregate({ where: { seriesId }, _max: { version: true } });
  return (_max.version ?? 0) + 1;
}

/** Adds a policy, or a new version of one. Credits already given stay as they are. */
async function savePolicy(context: Context, typeId: string, seriesId?: string) {
  const { tx, me, req, audit } = context;
  const { legalReason, startsOn, branchId, departmentId, employmentType, priority, ...rules } = leavePolicyInput.parse(req.body);
  if (startsOn < me.today) throw new ApiError(400, 'date_in_past', 'startsOn');
  await lockCompany(context);
  const type = await tx.leaveType.findUniqueOrThrow({ where: { id: typeId } });
  const below = belowTheLaw(type.law as LeaveLaw | null, rules);
  if (below.length > 0 && !legalReason) throw new ApiError(400, 'below_law', 'legalReason');
  const saved = await tx.leavePolicy.create({
    data: {
      companyId: me.company.id,
      typeId,
      seriesId: seriesId ?? randomUUID(),
      version: seriesId ? await nextVersion(tx, seriesId) : 1,
      startsOn: toDate(startsOn),
      branchId,
      departmentId,
      employmentType,
      priority,
      ...policyColumns(rules),
      legalReason: below.length > 0 ? legalReason : null,
      createdById: me.id,
    },
  });
  await audit({
    action: seriesId ? 'leave.policy_changed' : 'leave.policy_added',
    entity: 'leave',
    entityId: saved.id,
    after: { type: type.name, startsOn, days: rules.days, ...(below.length > 0 && { belowTheLaw: below, legalReason }) },
  });
  return { id: saved.id };
}

/** Their balance for a kind of leave on a date, with something added or left out. */
const balanceWith = (book: Book, posted: Entry[], date: string) =>
  fromHundredths(balanceOf(project({ ...book, posted }, date)));

const nameOrder = [{ legalName: 'asc' }, { id: 'asc' }] satisfies Prisma.EmployeeOrderByWithRelationInput[];

const mayGet = (person: LeavePerson, typeId: string, date: string) => {
  const book = person.books.get(typeId);
  const policy = book && policyOn(book.policies, book.group, date);
  return Boolean(policy && hasBalance(policy.earned)) && !['exited', 'invited'].includes(person.status);
};

/** What everyone in a batch had, or would have, without its days. */
async function withoutBatch({ tx, me, id }: Context): Promise<GrantPreviewRow[]> {
  const batch = await tx.leaveGrantBatch.findUniqueOrThrow({ where: { id } });
  const rows = await tx.leaveLedger.findMany({ where: { batchId: id, sequence: 0 }, include: { employee: true } });
  const ids = rows.map((row) => row.employeeId);
  const people = await loadPeople(tx, me.company.id, ids, me.today);
  const date = fromDate(batch.date) > me.today ? fromDate(batch.date) : me.today;
  return rows
    .map(({ employee }) => {
      const book = people.get(employee.id)!.books.get(batch.typeId)!;
      const without = book.posted.filter((e) => e.item !== `grant:${id}`);
      return {
        id: employee.id,
        name: displayName(employee),
        before: balanceWith(book, book.posted, date),
        after: balanceWith(book, without, date),
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

export const leaveSetupRoutes = [
  route('get', '/leave/setup', 'policy.manage', async ({ tx, me }): Promise<LeaveSetup> => {
    const company = await tx.company.findUniqueOrThrow({ where: { id: me.company.id } });
    const types = await tx.leaveType.findMany({
      orderBy: [{ position: 'asc' }, { name: 'asc' }],
      include: { policies: { orderBy: [{ priority: 'desc' }, { seriesId: 'asc' }, { version: 'asc' }] } },
    });
    return {
      yearStartMonth: company.leaveYearStartMonth,
      canChangeYear: !(await leaveRecorded(tx)),
      types: types.map((t) => ({
        id: t.id,
        name: t.name,
        law: t.law as LeaveLaw | null,
        isActive: t.isActive,
        policies: current(t.policies, me.today).map(policyView),
      })),
    };
  }),
  route('put', '/leave/settings', 'policy.manage', async (context) => {
    const { tx, me, req, audit } = context;
    const { yearStartMonth } = leaveSettingsInput.parse(req.body);
    await lockCompany(context);
    // Balances are kept by leave year, so moving it later would change days already used.
    if (await leaveRecorded(tx)) throw new ApiError(409, 'leave_year_fixed');
    await tx.company.update({ where: { id: me.company.id }, data: { leaveYearStartMonth: yearStartMonth } });
    await audit({ action: 'leave.year_changed', entity: 'leave', after: { yearStartMonth } });
  }),
  route('post', '/leave/types', 'policy.manage', async ({ tx, me, req, audit }) => {
    const data = leaveTypeInput.parse(req.body);
    const { id } = await tx.leaveType.create({ data: { companyId: me.company.id, ...data } }).catch(uniqueName);
    await audit({ action: 'leave.type_added', entity: 'leave', entityId: id, after: data });
    return { id };
  }),
  route(
    'put',
    '/leave/types/:id',
    'policy.manage',
    async ({ tx, id, req, audit }) => {
      const data = leaveTypeInput.parse(req.body);
      await tx.leaveType.update({ where: { id }, data }).catch(uniqueName);
      await audit({ action: 'leave.type_changed', entity: 'leave', entityId: id, after: data });
    },
    'leaveType',
  ),
  route('post', '/leave/types/:id/policies', 'policy.manage', (context) => savePolicy(context, context.id), 'leaveType'),
  route(
    'post',
    '/leave/policies/:id/versions',
    'policy.manage',
    async (context) => {
      const old = await context.tx.leavePolicy.findUniqueOrThrow({ where: { id: context.id } });
      return savePolicy(context, old.typeId, old.seriesId);
    },
    'leavePolicy',
  ),
  route(
    'post',
    '/leave/policies/:id/end',
    'policy.manage',
    async (context) => {
      const { tx, me, id, req, audit } = context;
      const { startsOn } = leavePolicyEndInput.parse(req.body);
      if (startsOn < me.today) throw new ApiError(400, 'date_in_past', 'startsOn');
      await lockCompany(context);
      const { id: _id, createdAt: _createdAt, payBands, ...old } = await tx.leavePolicy.findUniqueOrThrow({ where: { id } });
      const version = await nextVersion(tx, old.seriesId);
      const saved = await tx.leavePolicy.create({
        data: { ...old, payBands: payBands!, version, startsOn: toDate(startsOn), ended: true, createdById: me.id },
      });
      await audit({ action: 'leave.policy_ended', entity: 'leave', entityId: saved.id, after: { startsOn } });
    },
    'leavePolicy',
  ),

  /** Everyone a grant would reach, with their balance before and after. Saves nothing. */
  route('post', '/leave/grants/preview', 'leave.adjust', async ({ tx, me, req }): Promise<GrantPreviewRow[]> => {
    const input = leaveGrantPreviewInput.parse(req.body);
    const { typeId, date, branchId, departmentId, employmentType } = input;
    const employees = await tx.employee.findMany({
      where: {
        AND: [
          await employeesFor(tx, me, 'leave.adjust'),
          branchId ? { branchId } : {},
          departmentId ? { departmentId: { in: await departmentsWithin(tx, departmentId) } } : {},
          employmentType ? { employmentType } : {},
        ],
      },
      orderBy: nameOrder,
    });
    const people = await loadPeople(
      tx,
      me.company.id,
      employees.map((e) => e.id),
      me.today,
    );
    const on = date > me.today ? date : me.today;
    const extra: Entry = {
      kind: 'grant',
      item: 'grant:preview',
      sequence: 0,
      days: toHundredths(input.days),
      date,
      expiresOn: input.expiresOn,
      policyId: null,
    };
    return employees.flatMap((e): GrantPreviewRow[] => {
      const person = people.get(e.id)!;
      if (!mayGet(person, typeId, date)) return [];
      const book = person.books.get(typeId)!;
      return [
        {
          id: e.id,
          name: displayName(e),
          before: balanceWith(book, book.posted, on),
          after: balanceWith(book, [...book.posted, extra], on),
        },
      ];
    });
  }),
  /** Gives the days to everyone named, or to nobody if anything is wrong. */
  route('post', '/leave/grants', 'leave.adjust', async (context) => {
    const { tx, me, req, audit } = context;
    const idempotencyKey = retryKey(req);
    const input = leaveGrantInput.parse(req.body);
    const employeeIds = [...new Set(input.employeeIds)];
    await lockCompany(context);
    const sent = await tx.leaveGrantBatch.findUnique({
      where: { companyId_idempotencyKey: { companyId: me.company.id, idempotencyKey } },
    });
    if (sent) return { id: sent.id };
    // A grant for a whole group may include whoever makes it, but not one for them alone.
    if (employeeIds.length === 1 && employeeIds[0] === me.employee?.id && !me.isOwner) throw new ApiError(409, 'not_yourself');
    const people = await settleLeave(tx, me, employeeIds);
    if (people.size !== employeeIds.length) throw new ApiError(404, 'not_found');
    if ([...people.values()].some((p) => !mayGet(p, input.typeId, input.date))) throw new ApiError(409, 'no_balance_kept', 'typeId');

    const { typeId, reason } = input;
    const companyId = me.company.id;
    const days = toHundredths(input.days);
    const shared = { companyId, typeId, days, date: toDate(input.date), expiresOn: toDateOrNull(input.expiresOn), reason, createdById: me.id };
    const batch = await tx.leaveGrantBatch.create({ data: { ...shared, people: employeeIds.length, idempotencyKey } });
    await tx.leaveLedger.createMany({
      data: employeeIds.map((employeeId) => ({
        ...shared,
        employeeId,
        kind: 'grant' as const,
        item: `grant:${batch.id}`,
        batchId: batch.id,
      })),
    });
    await settleLeave(tx, me, employeeIds);
    await audit({
      action: 'leave.granted',
      entity: 'leave',
      entityId: batch.id,
      after: { typeId, days: input.days, date: input.date, people: employeeIds.length, reason },
    });
    await tellAboutLeave({ tx, me }, employeeIds, typeId, (type) => `You were given ${formatDays(input.days)} of ${type}.`);
    return { id: batch.id };
  }),
  route('get', '/leave/grants', 'leave.adjust', async ({ tx, req }): Promise<Page<GrantBatchView>> => {
    const { range, toPage } = readList(req);
    const batches = await tx.leaveGrantBatch.findMany({
      ...range,
      orderBy: { createdAt: 'desc' },
      include: { type: true, createdBy: true },
    });
    const items = batches.map((b) => ({
      id: b.id,
      type: b.type.name,
      days: fromHundredths(b.days),
      date: fromDate(b.date),
      expiresOn: fromDateOrNull(b.expiresOn),
      reason: b.reason,
      people: b.people,
      by: b.createdBy.name,
      createdAt: b.createdAt.toISOString(),
      reversedAt: b.reversedAt?.toISOString() ?? null,
    }));
    return toPage(items, await tx.leaveGrantBatch.count());
  }),
  /** What reversing would leave each person with, so nobody is overdrawn by surprise. */
  route('get', '/leave/grants/:id/reversal', 'leave.adjust', withoutBatch, 'leaveBatch'),
  route(
    'post',
    '/leave/grants/:id/reversal',
    'leave.adjust',
    async (context) => {
      const { tx, me, id, audit } = context;
      // Only one of two clicks gets past this.
      const { count } = await tx.leaveGrantBatch.updateMany({
        where: { id, reversedAt: null },
        data: { reversedAt: new Date(), reversedById: me.id },
      });
      if (count === 0) throw new ApiError(409, 'already_reversed');
      const given = await tx.leaveLedger.findMany({ where: { batchId: id } });
      const employeeIds = given.map((row) => row.employeeId);
      await settleLeave(tx, me, employeeIds);
      await tx.leaveLedger.createMany({
        data: given.map(({ id: _id, createdAt: _createdAt, ...row }) => ({
          ...row,
          kind: 'adjustment' as const,
          days: -row.days,
          sequence: row.sequence + 1,
          reason: 'Grant reversed',
          createdById: me.id,
        })),
      });
      // Days from it that had expired or been carried over are corrected too.
      await settleLeave(tx, me, employeeIds);
      await audit({ action: 'leave.grant_reversed', entity: 'leave', entityId: id, after: { people: given.length } });
    },
    'leaveBatch',
  ),
];
