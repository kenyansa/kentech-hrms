import {
  batchNumber,
  type BatchRow,
  type BatchView,
  combineGrants,
  type Page,
  type PayableClaim,
  paymentBatchInput,
  paymentRecordInput,
  paymentReverseInput,
  type PaymentView,
  NO_FILTERS,
  REPORT_FORMATS,
  formatMoney,
} from '@hrms/shared';
import { z } from 'zod';
import type { Prisma } from '../../generated/prisma/client.ts';
import { fromDateOrNull, toDate } from '../../lib/dates.ts';
import type { Tx } from '../../lib/db.ts';
import { ApiError, type ErrorCode, isUniqueViolation, messageOf } from '../../lib/errors.ts';
import { readList } from '../../lib/list.ts';
import { type Context, retryKey, route } from '../../lib/route.ts';
import { type Current, grantsOf, isShutOut, withAccess, withRoles } from '../auth/session.ts';
import { notify } from '../notifications/notify.ts';
import { displayName } from '../people/job.ts';
import { employeesFor } from '../people/scope.ts';
import { startExport } from '../reports/exports.ts';
import { forRow, lockClaims, toClaimRow } from './service.ts';

const forBatch = {
  createdBy: { select: { name: true } },
  payments: {
    include: {
      employee: true,
      claims: { include: { claim: true } },
      recordedBy: { select: { name: true } },
      reversedBy: { select: { name: true } },
    },
    orderBy: [{ employee: { legalName: 'asc' } }, { id: 'asc' }],
  },
} as const satisfies Prisma.PaymentBatchInclude;
type Batch = Prisma.PaymentBatchGetPayload<{ include: typeof forBatch }>;
type Payment = Batch['payments'][number];

const live = (batch: Batch) => batch.payments.filter((p) => p.reversedAt === null);
const toBatchRow = (batch: Batch): BatchRow => ({
  id: batch.id,
  createdAt: batch.createdAt.toISOString(),
  by: batch.createdBy.name,
  people: live(batch).length,
  total: live(batch).reduce((sum, p) => sum + p.amount, 0),
  open: live(batch).filter((p) => p.recordedAt === null).length,
});

/**
 * Says why this person may not record these payments. Whoever approved a claim does not also pay
 * it, and nobody records their own. An owner may do both when nobody else can.
 */
async function rulesFor(tx: Tx, me: Current, payments: Payment[]) {
  const claimIds = payments.flatMap((p) => p.claims.map((c) => c.claimId));
  const actions = await tx.approvalAction.findMany({
    where: { action: 'approved', request: { kind: 'claim', subjectId: { in: claimIds } } },
    select: { actorId: true, request: { select: { subjectId: true } } },
  });
  const users = await tx.user.findMany({ where: { emailVerifiedAt: { not: null } }, include: { ...withAccess, ...withRoles } });
  const payers = users.filter(
    (user) => !isShutOut(user) && combineGrants(user.roles.flatMap((r) => grantsOf(r.role)))['claim.pay']?.includes('company'),
  );
  return (payment: Payment): { problem: ErrorCode | null; soleApprover: boolean } => {
    const ids = new Set(payment.claims.map((c) => c.claimId));
    const approvers = new Set(actions.filter((a) => ids.has(a.request.subjectId)).map((a) => a.actorId));
    const own = payment.employee.userId;
    const problem = own === me.id ? 'own_payment' : approvers.has(me.id) ? 'approved_it' : null;
    if (problem && me.isOwner && !payers.some((u) => u.id !== me.id && u.id !== own && !approvers.has(u.id))) {
      return { problem: null, soleApprover: true };
    }
    return { problem, soleApprover: false };
  };
}

const toPaymentView = (p: Payment, problem: ErrorCode | null): PaymentView => ({
  id: p.id,
  employee: { id: p.employee.id, name: displayName(p.employee) },
  amount: p.amount,
  claims: p.claims.map(({ claim }) => ({ id: claim.id, name: claim.title })),
  method: p.method,
  reference: p.reference,
  paidOn: fromDateOrNull(p.paidOn),
  recordedBy: p.recordedBy?.name ?? null,
  reversed:
    p.reversedAt && p.reversedBy
      ? { by: p.reversedBy.name, at: p.reversedAt.toISOString(), reason: p.reverseReason ?? '' }
      : null,
  blocked: p.recordedAt || p.reversedAt || !problem ? null : messageOf(problem),
});

/** Locks a payment and reads it, so two people recording it take turns and the second is refused. */
async function lockPayment({ tx, id }: Context) {
  await tx.$queryRaw`SELECT id FROM payment WHERE id = ${id}::uuid FOR UPDATE`;
  return tx.payment.findUniqueOrThrow({ where: { id }, include: forBatch.payments.include });
}

export const paymentRoutes = [
  /** Approved claims that are not in a payment yet. */
  route('get', '/claims/payable', 'claim.pay', async ({ tx, me, req }): Promise<Page<PayableClaim>> => {
    const { range, toPage } = readList(req);
    const where: Prisma.ClaimWhereInput = {
      state: 'approved',
      paymentId: null,
      employee: await employeesFor(tx, me, 'claim.pay'),
    };
    const claims = await tx.claim.findMany({ where, ...range, orderBy: [{ approvedAt: 'asc' }, { id: 'asc' }], include: forRow });
    return toPage(
      claims.map((claim) => ({ ...toClaimRow(claim), approvedTotal: claim.approvedTotal ?? 0 })),
      await tx.claim.count({ where }),
    );
  }),

  route('get', '/payment-batches', 'claim.pay', async ({ tx, me, req }): Promise<Page<BatchRow>> => {
    const { range, toPage } = readList(req);
    const where = { payments: { some: { employee: await employeesFor(tx, me, 'claim.pay') } } };
    const batches = await tx.paymentBatch.findMany({ where, ...range, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], include: forBatch });
    return toPage(batches.map(toBatchRow), await tx.paymentBatch.count({ where }));
  }),
  /** Puts approved claims together, with one payment for each person. */
  route('post', '/payment-batches', 'claim.pay', async (context) => {
    const { tx, me, req, audit } = context;
    const idempotencyKey = retryKey(req);
    const claimIds = [...new Set(paymentBatchInput.parse(req.body).claimIds)];
    await lockClaims(tx, claimIds);
    const sent = await tx.paymentBatch.findFirst({ where: { idempotencyKey } });
    if (sent) return { id: sent.id };
    const claims = await tx.claim.findMany({
      where: { id: { in: claimIds }, state: 'approved', paymentId: null, employee: await employeesFor(tx, me, 'claim.pay') },
    });
    if (claims.length !== claimIds.length) throw new ApiError(409, 'claim_changed');
    const companyId = me.company.id;
    const batch = await tx.paymentBatch.create({ data: { companyId, createdById: me.id, idempotencyKey } });
    for (const [employeeId, theirs] of Map.groupBy(claims, (claim) => claim.employeeId)) {
      const amount = theirs.reduce((sum, claim) => sum + claim.approvedTotal!, 0);
      const payment = await tx.payment.create({ data: { companyId, batchId: batch.id, employeeId, amount } });
      await tx.paymentClaim.createMany({
        data: theirs.map((claim) => ({ companyId, paymentId: payment.id, claimId: claim.id, amount: claim.approvedTotal! })),
      });
      await tx.claim.updateMany({ where: { id: { in: theirs.map((claim) => claim.id) } }, data: { paymentId: payment.id } });
    }
    await audit({ action: 'payment.batch_created', entity: 'payment', entityId: batch.id, after: { claims: claims.length } });
    return { id: batch.id };
  }),
  route(
    'get',
    '/payment-batches/:id',
    'claim.pay',
    async ({ tx, me, id }): Promise<BatchView> => {
      const batch = await tx.paymentBatch.findUniqueOrThrow({ where: { id }, include: forBatch });
      const rules = await rulesFor(tx, me, batch.payments);
      return {
        ...toBatchRow(batch),
        currency: me.company.currency,
        payments: batch.payments.map((payment) => toPaymentView(payment, rules(payment).problem)),
      };
    },
    'paymentBatch',
  ),

  /** The file to pay from, with full account numbers for those who may see them. Logged as an export. */
  route(
    'post',
    '/payment-batches/:id/exports',
    'claim.pay',
    (context) => {
      const { format } = z.object({ format: z.enum(REPORT_FORMATS) }).parse(context.req.body);
      const batch = batchNumber(context.id);
      return startExport(
        context,
        `Payments ${batch}`,
        {
          dataset: 'payments',
          columns: ['staffNumber', 'employee', 'payTo', 'amount', 'claims', 'state', 'reference'],
          dateField: 'createdOn',
          period: { name: 'any' },
          filters: NO_FILTERS,
          conditions: [{ field: 'batch', kind: 'is', value: batch }],
          groupBy: null,
          summary: false,
          sort: { field: 'employee', down: false },
        },
        format,
      );
    },
    'paymentBatch',
  ),
  route(
    'post',
    '/payments/:id/record',
    'claim.pay',
    async (context) => {
      const { tx, me, id, req, audit } = context;
      const { method, reference, paidOn } = paymentRecordInput.parse(req.body);
      const payment = await lockPayment(context);
      if (payment.recordedAt || payment.reversedAt) throw new ApiError(409, 'payment_changed');
      if (paidOn > me.today) throw new ApiError(400, 'date_in_future', 'paidOn');
      const { problem, soleApprover } = (await rulesFor(tx, me, [payment]))(payment);
      if (problem) throw new ApiError(403, problem);
      await tx.payment
        .update({
          where: { id },
          data: { method, reference, paidOn: toDate(paidOn), recordedById: me.id, recordedAt: new Date() },
        })
        .catch((err: unknown) => {
          throw isUniqueViolation(err) ? new ApiError(409, 'reference_used', 'reference') : err;
        });
      await tx.claim.updateMany({ where: { paymentId: id }, data: { state: 'paid' } });
      await audit({
        action: 'payment.recorded',
        entity: 'payment',
        entityId: id,
        after: { amount: payment.amount, method, reference, paidOn, ...(soleApprover && { soleApprover }) },
      });
      const claims = payment.claims.map((c) => c.claim);
      const amount = formatMoney(payment.amount, me.company.currency);
      await notify(tx, me.company.id, [payment.employee.userId], {
        text: `${amount} was paid for ${claims.map((c) => c.title).join(', ')}. Reference ${reference}.`,
        path: claims.length === 1 ? `/app/claims/${claims[0]!.id}` : '/app/claims',
        email: { subject: 'Your claim was paid' },
      });
    },
    'payment',
  ),
  /** Undoes a payment, recorded or not. Its claims can then go into a new one. */
  route(
    'post',
    '/payments/:id/reverse',
    'claim.pay',
    async (context) => {
      const { tx, me, id, req, audit } = context;
      const { reason } = paymentReverseInput.parse(req.body);
      const payment = await lockPayment(context);
      if (payment.reversedAt) throw new ApiError(409, 'payment_changed');
      if (payment.employee.userId === me.id && !me.isOwner) throw new ApiError(403, 'own_payment');
      await tx.payment.update({ where: { id }, data: { reversedById: me.id, reversedAt: new Date(), reverseReason: reason } });
      await tx.claim.updateMany({ where: { paymentId: id }, data: { state: 'approved', paymentId: null } });
      await audit({
        action: 'payment.reversed',
        entity: 'payment',
        entityId: id,
        before: { amount: payment.amount, reference: payment.reference },
        after: { reason },
      });
      if (payment.recordedAt) {
        await notify(tx, me.company.id, [payment.employee.userId], {
          text: `The payment of ${formatMoney(payment.amount, me.company.currency)} with reference ${payment.reference} was recorded by mistake and has been taken back. Your claim waits to be paid again.`,
          path: '/app/claims',
          email: { subject: 'A payment record was corrected' },
        });
      }
    },
    'payment',
  ),
];
