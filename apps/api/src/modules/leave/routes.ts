import { randomUUID } from 'node:crypto';
import { formatDays,
  type AwayEntry,
  dateOnly,
  addDays,
  hasBalance,
  holds,
  leaveAdjustmentInput,
  type LeaveBalance,
  type LeaveBalanceRow,
  leaveCancelInput,
  fileNameInput,
  type LeaveQuote,
  leaveQuoteInput,
  leaveRecordInput,
  leaveRequestInput,
  type LeaveRequestInput,
  type LeaveRequestRow,
  type LeaveRequestView,
  leaveShortenInput,
  type LeaveTypeRef,
  type LedgerRow,
  type Page,
} from '@hrms/shared';
import { z } from 'zod';
import type { Prisma } from '../../generated/prisma/client.ts';
import { formatDate, fromDate, toDate, toDateOrNull } from '../../lib/dates.ts';
import { ApiError, messageOf } from '../../lib/errors.ts';
import { FileReply, saveUpload } from '../../lib/files.ts';
import { readList } from '../../lib/list.ts';
import { type Context, retryKey, route } from '../../lib/route.ts';
import { firstApprovers, resubmitRequest, submitRequest } from '../approvals/engine.ts';
import { displayName } from '../people/job.ts';
import { employeesFor, teamOf } from '../people/scope.ts';
import { loadPeople, portionsOf, waiting } from './book.ts';
import { tellAboutLeave } from './notices.ts';
import { fromHundredths, mostFrom, toHundredths } from './rules.ts';
import {
  addEntry,
  cancelLeave,
  chargeLeave,
  type Checked,
  checkLeave,
  needsDocument,
  packNote,
  readNote,
  refuse,
  refuseSelf,
  settleOne,
  shortenLeave,
  yearRows,
} from './service.ts';
import { awayWith, balancesOf, byYear, ledgerOf, lineFor, monthOf, payFor, toRequestRow, withNames } from './views.ts';

const activeTypes = { where: { isActive: true }, orderBy: [{ position: 'asc' }, { name: 'asc' }] } satisfies Prisma.LeaveTypeFindManyArgs;

function self({ me }: Context) {
  if (!me.employee) throw new ApiError(409, 'no_employee_record');
  return me.employee.id;
}

/** Approval steps can be left out for short leave, and count whole days. */
const amountOf = (days: number) => Math.floor(fromHundredths(days));

const columns = ({ startsOn, endsOn, half }: LeaveRequestInput, { policy, days }: Checked) => ({
  policyId: policy.id,
  startsOn: toDate(startsOn),
  endsOn: toDate(endsOn),
  half,
  days,
});

/** A document must be one this person uploaded for leave, and not used already. */
async function checkFile({ tx, me }: Context, checked: Checked, fileId: string | null, requestId?: string) {
  if (needsDocument(checked) && !fileId) throw new ApiError(409, 'document_needed', 'fileId');
  if (!fileId) return;
  const file = await tx.file.findFirst({ where: { id: fileId, uploadedById: me.id }, include: { leaveRequests: true, documents: true } });
  if (!file || file.documents.length > 0 || file.leaveRequests.some((r) => r.id !== requestId)) {
    throw new ApiError(404, 'not_found');
  }
}

const load = ({ tx, id }: Context) =>
  tx.leaveRequest.findUniqueOrThrow({ where: { id }, include: { ...withNames, years: true } });

const describe = (r: { startsOn: Date; endsOn: Date; days: number }) => ({
  from: fromDate(r.startsOn),
  to: fromDate(r.endsOn),
  days: fromHundredths(r.days),
});

/** Locks the person's balance, then reads the request again so that nothing has changed since. */
async function lockApproved(context: Context) {
  const { employeeId } = await load(context);
  const person = await settleOne(context.tx, context.me, employeeId);
  const request = await load(context);
  if (request.state !== 'approved') throw new ApiError(409, 'request_changed');
  return { person, request };
}

export const leaveRoutes = [
  route('get', '/leave/types', 'signed-in', async ({ tx }): Promise<LeaveTypeRef[]> => {
    const types = await tx.leaveType.findMany({ ...activeTypes, include: { policies: { select: { earned: true } } } });
    return types.map(({ id, name, policies }) => ({ id, name, hasBalance: policies.some((p) => hasBalance(p.earned)) }));
  }),

  /** Balances today, or on `?on=` a date up to two years ahead. */
  route(
    'get',
    '/employees/:id/leave',
    'leave.read',
    async ({ tx, me, id, req }): Promise<LeaveBalance[]> => {
      const { on } = z.object({ on: dateOnly.default(me.today) }).parse(req.query);
      if (on < me.today || on > addDays(me.today, 731)) throw new ApiError(400, 'leave_dates', 'on');
      const person = (await loadPeople(tx, me.company.id, [id], me.today)).get(id)!;
      return balancesOf(person, await tx.leaveType.findMany(activeTypes), on);
    },
    'employee',
  ),
  route(
    'get',
    '/employees/:id/leave/ledger',
    'leave.read',
    async ({ tx, me, id, req }): Promise<LedgerRow[]> => {
      const { typeId } = z.object({ typeId: z.uuid() }).parse(req.query);
      if (!(await tx.leaveType.findUnique({ where: { id: typeId } }))) throw new ApiError(404, 'not_found');
      const person = (await loadPeople(tx, me.company.id, [id], me.today)).get(id)!;
      return ledgerOf(tx, person, typeId, me.today);
    },
    'employee',
  ),

  /** What a request would use and leave, and who would decide it. Saves nothing. */
  route('post', '/leave/quote', 'leave.request', async (context): Promise<LeaveQuote> => {
    const { tx, me, req } = context;
    const employeeId = self(context);
    const { typeId, requestId, ...asked } = leaveQuoteInput.parse(req.body);
    const person = (await loadPeople(tx, me.company.id, [employeeId], me.today)).get(employeeId)!;
    const checked = await checkLeave(tx, me, person, typeId, asked, { exceptId: requestId });
    const { policy, book, portions, days, problem } = checked;
    const kept = hasBalance(policy.earned);
    // Never below what is there: a later booking may need the rest.
    const before = kept ? mostFrom(book, asked.startsOn, waiting(person, typeId, requestId)) : null;
    const approvers = await firstApprovers(tx, {
      kind: policy.approval,
      amount: amountOf(days),
      requesterId: me.id,
      today: me.today,
    });
    const users = await tx.user.findMany({ where: { id: { in: approvers } }, orderBy: { name: 'asc' } });
    return {
      days: fromHundredths(days),
      byYear: byYear(portions),
      before: before === null ? null : fromHundredths(before),
      after: before === null ? null : fromHundredths(before - days),
      pay: payFor(person, typeId, policy.id, portions, requestId),
      needsDocument: needsDocument(checked),
      problem: problem && messageOf(problem.code),
      away: await awayWith(tx, employeeId, asked.startsOn, asked.endsOn),
      approvers: users.map((u) => u.name),
    };
  }),

  /** The body is a file, such as a medical certificate, to attach to a request. */
  route(
    'post',
    '/leave/files',
    'leave.request',
    async (context) => {
      self(context);
      const { fileName } = fileNameInput.parse(context.req.query);
      const { id } = await saveUpload(context, fileName);
      return { id };
    },
    undefined,
    true,
  ),

  route('post', '/leave/requests', 'leave.request', async (context) => {
    const { tx, me, req, audit } = context;
    const employeeId = self(context);
    const idempotencyKey = retryKey(req);
    const input = leaveRequestInput.parse(req.body);
    const person = await settleOne(tx, me, employeeId);
    const sent = await tx.leaveRequest.findFirst({ where: { idempotencyKey, employeeId } });
    if (sent) return { id: sent.id };
    const checked = await checkLeave(tx, me, person, input.typeId, input);
    refuse(checked);
    await checkFile(context, checked, input.fileId);
    const id = randomUUID();
    await tx.leaveRequest.create({
      data: {
        id,
        companyId: me.company.id,
        employeeId,
        typeId: input.typeId,
        ...columns(input, checked),
        note: packNote(id, input.note),
        fileId: input.fileId,
        requestedById: me.id,
        idempotencyKey,
      },
    });
    await tx.leaveRequestYear.createMany({
      data: yearRows(me.company.id, checked.portions).map((row) => ({ ...row, requestId: id })),
    });
    await submitRequest(context, { kind: checked.policy.approval, subjectId: id, amount: amountOf(checked.days) });
    await audit({
      action: 'leave.requested',
      entity: 'leave',
      entityId: id,
      after: { from: input.startsOn, to: input.endsOn, days: fromHundredths(checked.days) },
    });
    return { id };
  }),
  /** Corrects a returned request and sends it round again. */
  route(
    'put',
    '/leave/requests/:id',
    'leave.request',
    async (context) => {
      const { tx, me, id, req, audit } = context;
      const input = leaveRequestInput.parse(req.body);
      const person = await settleOne(tx, me, self(context));
      const request = await tx.leaveRequest.findUniqueOrThrow({ where: { id }, include: { policy: true } });
      if (request.state !== 'returned') throw new ApiError(409, 'request_changed');
      const checked = await checkLeave(tx, me, person, input.typeId, input, { exceptId: id });
      refuse(checked);
      // The steps it follows were fixed when it was first sent.
      if (input.typeId !== request.typeId || checked.policy.approval !== request.policy.approval) {
        throw new ApiError(409, 'leave_type_fixed', 'typeId');
      }
      const fileId = input.fileId ?? request.fileId;
      await checkFile(context, checked, fileId, id);
      await tx.leaveRequest.update({
        where: { id },
        data: { ...columns(input, checked), note: packNote(id, input.note), fileId, state: 'pending' },
      });
      await tx.leaveRequestYear.deleteMany({ where: { requestId: id } });
      await tx.leaveRequestYear.createMany({
        data: yearRows(me.company.id, checked.portions).map((row) => ({ ...row, requestId: id })),
      });
      const approval = await tx.approvalRequest.findFirstOrThrow({ where: { subjectId: id, kind: request.policy.approval } });
      await resubmitRequest(context, approval.id, amountOf(checked.days));
      await audit({
        action: 'leave.requested_again',
        entity: 'leave',
        entityId: id,
        after: { from: input.startsOn, to: input.endsOn, days: fromHundredths(checked.days) },
      });
    },
    'myLeaveRequest',
  ),

  route('get', '/leave/requests', 'leave.read', async ({ tx, me, req }): Promise<Page<LeaveRequestRow>> => {
    const { search, range, toPage } = readList(req);
    const { state, typeId, employeeId } = z
      .object({
        state: z.enum(['pending', 'approved', 'returned', 'rejected', 'withdrawn', 'cancelled']).optional(),
        typeId: z.uuid().optional(),
        employeeId: z.uuid().optional(),
      })
      .parse(req.query);
    const where: Prisma.LeaveRequestWhereInput = {
      state,
      typeId,
      employeeId,
      AND: [
        { employee: await employeesFor(tx, me, 'leave.read') },
        search ? { employee: { legalName: { contains: search, mode: 'insensitive' } } } : {},
      ],
    };
    const requests = await tx.leaveRequest.findMany({
      where,
      ...range,
      orderBy: [{ startsOn: 'desc' }, { id: 'asc' }],
      include: withNames,
    });
    return toPage(requests.map(toRequestRow), await tx.leaveRequest.count({ where }));
  }),
  route(
    'get',
    '/leave/requests/:id',
    'leave.read',
    async (context): Promise<LeaveRequestView> => {
      const { tx, me, id } = context;
      const request = await load(context);
      const isMine = me.employee?.id === request.employeeId;
      const adjusts = holds(me.grants, 'leave.adjust') && (!isMine || me.isOwner);
      const approval = await tx.approvalRequest.findFirst({
        where: { subjectId: id, kind: request.policy.approval },
        include: { actions: { where: { comment: { not: null } }, orderBy: { createdAt: 'desc' }, take: 1 } },
      });
      const portions = portionsOf(request);
      const person = (await loadPeople(tx, me.company.id, [request.employeeId], me.today)).get(request.employeeId)!;
      const booked = request.state === 'approved';
      const decides =
        (await tx.employee.count({ where: { AND: [{ id: request.employeeId }, await employeesFor(tx, me, 'leave.approve')] } })) > 0;
      return {
        ...toRequestRow(request),
        isMine,
        // An auditor can check the days without reading what people wrote.
        note: isMine || adjusts || decides ? readNote(request) : null,
        hasDocument: request.fileId !== null,
        canOpenDocument: request.fileId !== null && (isMine || holds(me.grants, 'leave.adjust')),
        approvalId: approval?.id ?? null,
        approvalComment: approval?.actions[0]?.comment ?? null,
        byYear: byYear(portions),
        pay: payFor(person, request.typeId, request.policyId, portions, id),
        canCancel: booked && (adjusts || (isMine && fromDate(request.startsOn) > me.today)),
        canShorten: booked && adjusts && request.startsOn < request.endsOn,
      };
    },
    'leaveRequest',
  ),
  /** Managers can see that there is a document, but only its owner and HR can open it. */
  route(
    'get',
    '/leave/requests/:id/file',
    'leave.read',
    async ({ tx, me, id, audit }) => {
      const { file, employeeId } = await tx.leaveRequest.findUniqueOrThrow({ where: { id }, include: { file: true } });
      if (me.employee?.id !== employeeId && !holds(me.grants, 'leave.adjust')) throw new ApiError(403, 'forbidden');
      if (!file) throw new ApiError(404, 'not_found');
      await audit({ action: 'leave.document_viewed', entity: 'leave', entityId: id });
      return new FileReply(file);
    },
    'leaveRequest',
  ),

  /** People cancel their own leave until it starts. HR can at any time. */
  route(
    'post',
    '/leave/requests/:id/cancellation',
    'leave.read',
    async (context) => {
      const { me, id, req, audit } = context;
      const { reason } = leaveCancelInput.parse(req.body);
      const { request } = await lockApproved(context);
      const adjusts = holds(me.grants, 'leave.adjust');
      if (me.employee?.id === request.employeeId) {
        if (fromDate(request.startsOn) <= me.today && !me.isOwner) throw new ApiError(409, 'leave_started');
      } else if (!adjusts) {
        throw new ApiError(403, 'forbidden');
      }
      await cancelLeave(context, request, reason);
      await audit({ action: 'leave.cancelled', entity: 'leave', entityId: id, before: describe(request), after: { reason } });
      const first = formatDate(fromDate(request.startsOn));
      await tellAboutLeave(context, [request.employeeId], request.typeId, (type) => `Your ${type} from ${first} was cancelled.`, `/app/leave/requests/${id}`);
    },
    'leaveRequest',
  ),
  /** HR moves the last day earlier, such as when someone comes back. */
  route(
    'post',
    '/leave/requests/:id/shortening',
    'leave.adjust',
    async (context) => {
      const { me, id, req, audit } = context;
      const { endsOn, reason } = leaveShortenInput.parse(req.body);
      const { person, request } = await lockApproved(context);
      refuseSelf(me, request.employeeId);
      if (endsOn < fromDate(request.startsOn) || endsOn >= fromDate(request.endsOn)) {
        throw new ApiError(409, 'shorten_dates', 'endsOn');
      }
      await shortenLeave(context, person, request, endsOn, reason);
      await audit({
        action: 'leave.shortened',
        entity: 'leave',
        entityId: id,
        before: describe(request),
        after: { to: endsOn, reason },
      });
      await tellAboutLeave(context, [request.employeeId], request.typeId, (type) => `Your ${type} now ends on ${formatDate(endsOn)}.`, `/app/leave/requests/${id}`);
    },
    'leaveRequest',
  ),

  /** HR writes down leave for someone, approved at once. The balance and overlaps are still checked. */
  route(
    'post',
    '/employees/:id/leave/requests',
    'leave.adjust',
    async (context) => {
      const { tx, me, id: employeeId, req, audit } = context;
      const idempotencyKey = retryKey(req);
      const { reason, ...input } = leaveRecordInput.parse(req.body);
      refuseSelf(me, employeeId);
      const person = await settleOne(tx, me, employeeId);
      const sent = await tx.leaveRequest.findFirst({ where: { idempotencyKey, employeeId } });
      if (sent) return { id: sent.id };
      const checked = await checkLeave(tx, me, person, input.typeId, input, { byHr: true });
      refuse(checked);
      const request = await tx.leaveRequest.create({
        data: {
          companyId: me.company.id,
          employeeId,
          typeId: input.typeId,
          ...columns({ ...input, note: '', fileId: null }, checked),
          state: 'approved',
          requestedById: me.id,
          idempotencyKey,
        },
      });
      await tx.leaveRequestYear.createMany({
        data: yearRows(me.company.id, checked.portions).map((row) => ({ ...row, requestId: request.id })),
      });
      await chargeLeave(tx, { companyId: me.company.id, actorId: me.id, reason }, request, checked.portions);
      await settleOne(tx, me, employeeId);
      await audit({
        action: 'leave.recorded',
        entity: 'leave',
        entityId: request.id,
        after: { ...describe(request), reason },
      });
      return { id: request.id };
    },
    'employee',
  ),
  /** Adds or takes away days, or sets what someone had when the company started here. */
  route(
    'post',
    '/employees/:id/leave/adjustments',
    'leave.adjust',
    async ({ tx, me, id: employeeId, req, audit }) => {
      const key = retryKey(req);
      const { typeId, kind, days, date, expiresOn, reason } = leaveAdjustmentInput.parse(req.body);
      refuseSelf(me, employeeId);
      const person = await settleOne(tx, me, employeeId);
      const book = person.books.get(typeId);
      if (!book) throw new ApiError(404, 'not_found');
      const item = kind === 'opening' ? 'opening' : `adjustment:${key}`;
      const existing = await tx.leaveLedger.findFirst({ where: { employeeId, typeId, item } });
      if (existing && kind === 'opening') throw new ApiError(409, 'opening_set', 'kind');
      if (existing) return;
      if (date < person.startDate || date > addDays(me.today, 366)) throw new ApiError(400, 'leave_dates', 'date');
      await addEntry(tx, me.company.id, {
        employeeId,
        typeId,
        kind,
        item,
        days: toHundredths(days),
        date: toDate(date),
        expiresOn: toDateOrNull(expiresOn),
        reason,
        createdById: me.id,
      });
      await settleOne(tx, me, employeeId);
      await audit({
        action: kind === 'opening' ? 'leave.opening_set' : 'leave.adjusted',
        entity: 'leave',
        entityId: employeeId,
        after: { typeId, days, date, reason },
      });
      await tellAboutLeave({ tx, me }, [employeeId], typeId, (type) => `HR changed your ${type} by ${formatDays(days)}.`);
    },
    'employee',
  ),

  /** One kind of leave for everyone this person may see. */
  route('get', '/leave/balances', 'leave.read', async ({ tx, me, req }): Promise<Page<LeaveBalanceRow>> => {
    const { search, range, toPage } = readList(req);
    const query = z.object({ typeId: z.uuid().optional() }).parse(req.query);
    const where: Prisma.EmployeeWhereInput = {
      AND: [
        await employeesFor(tx, me, 'leave.read'),
        { status: { notIn: ['exited', 'invited'] } },
        search ? { legalName: { contains: search, mode: 'insensitive' } } : {},
      ],
    };
    const type = await tx.leaveType.findFirst({ ...activeTypes, ...(query.typeId && { where: { id: query.typeId } }) });
    if (!type) return toPage<LeaveBalanceRow>([], 0);
    const employees = await tx.employee.findMany({ where, ...range, orderBy: [{ legalName: 'asc' }, { id: 'asc' }] });
    const people = await loadPeople(
      tx,
      me.company.id,
      employees.map((e) => e.id),
      me.today,
    );
    const rows = employees.map((e) => ({
      id: e.id,
      name: displayName(e),
      ...lineFor(people.get(e.id)!, type.id, me.today),
    }));
    return toPage(rows, await tx.employee.count({ where }));
  }),

  /** Who is out. Colleagues see only that someone is away, never why. */
  route('get', '/leave/away', 'signed-in', async ({ tx, me, req }): Promise<AwayEntry[]> => {
    const month = monthOf(me.today);
    const { from, to } = z
      .object({ from: dateOnly.default(month.from), to: dateOnly.default(month.to) })
      .parse(req.query);
    if (to < from || to > addDays(from, 92)) throw new ApiError(400, 'leave_dates', 'to');
    const covered = holds(me.grants, 'leave.read') ? await employeesFor(tx, me, 'leave.read') : { id: { in: [] } };
    const readable = new Set((await tx.employee.findMany({ where: covered, select: { id: true } })).map((e) => e.id));
    const mine = me.employee && (await tx.employee.findUniqueOrThrow({ where: { id: me.employee.id } }));
    // The people they work with: the same department or manager, their manager, and their own team.
    const near = mine
      ? await tx.employee.findMany({
          where: {
            OR: [
              { id: { in: [mine.id, ...(mine.managerId ? [mine.managerId] : []), ...(await teamOf(tx, mine.id))] } },
              ...(mine.departmentId ? [{ departmentId: mine.departmentId }] : []),
              ...(mine.managerId ? [{ managerId: mine.managerId }] : []),
            ],
          },
          select: { id: true },
        })
      : [];
    const requests = await tx.leaveRequest.findMany({
      where: {
        state: 'approved',
        startsOn: { lte: toDate(to) },
        endsOn: { gte: toDate(from) },
        employeeId: { in: [...readable, ...near.map((e) => e.id)] },
      },
      include: { employee: true, type: true },
      orderBy: [{ startsOn: 'asc' }, { id: 'asc' }],
    });
    return requests.map((r) => ({
      id: r.id,
      employee: { id: r.employee.id, name: displayName(r.employee) },
      startsOn: fromDate(r.startsOn),
      endsOn: fromDate(r.endsOn),
      half: r.half,
      type: readable.has(r.employeeId) ? r.type.name : null,
    }));
  }),
];
