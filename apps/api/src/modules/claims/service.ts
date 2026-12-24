import {
  allowed,
  CLAIM_FLAGS,
  type ClaimFlag,
  type ClaimRow,
  type ClaimSetup,
  type ClaimView,
  type ClaimState,
  flagLines,
  needsReceipt,
} from '@hrms/shared';
import type { Prisma } from '../../generated/prisma/client.ts';
import { fromDate, fromDateOrNull } from '../../lib/dates.ts';
import type { Tx } from '../../lib/db.ts';
import { ApiError } from '../../lib/errors.ts';
import type { Context } from '../../lib/route.ts';
import { canAct, findApprovers, loadRequests } from '../approvals/engine.ts';
import type { Current } from '../auth/session.ts';
import { displayName } from '../people/job.ts';

const withLines = {
  employee: true,
  lines: { include: { category: true, file: true }, orderBy: [{ date: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }] },
} as const satisfies Prisma.ClaimInclude;
export type ClaimWithLines = Prisma.ClaimGetPayload<{ include: typeof withLines }>;

/** Claims that count towards a limit, and whose receipts count as used. */
const SENT: ClaimState[] = ['submitted', 'returned', 'approved', 'paid'];

export const loadClaim = (tx: Tx, id: string) => tx.claim.findUniqueOrThrow({ where: { id }, include: withLines });

/** Locks a claim, so that changes to it take turns. */
export async function lockClaims(tx: Tx, ids: string[]) {
  // Always in the same order, so two people cannot wait for each other.
  await tx.$queryRaw`SELECT id FROM claim WHERE id = ANY(${ids}::uuid[]) ORDER BY id FOR UPDATE`;
}

/** Locks my claim for a change to what is in it. Refused once it has been sent. */
export async function lockToEdit({ tx }: Context, id: string) {
  await lockClaims(tx, [id]);
  const claim = await tx.claim.findUniqueOrThrow({ where: { id } });
  if (claim.state !== 'draft' && claim.state !== 'returned') throw new ApiError(409, 'claim_changed');
  return claim;
}

export async function setTotal(tx: Tx, claimId: string) {
  const { _sum } = await tx.claimLine.aggregate({ where: { claimId }, _sum: { amount: true } });
  await tx.claim.update({ where: { id: claimId }, data: { total: _sum.amount ?? 0 } });
}

export async function claimSetup(tx: Tx, me: Current): Promise<ClaimSetup> {
  const { claimMaxAgeDays, currency } = await tx.company.findUniqueOrThrow({ where: { id: me.company.id } });
  const categories = await tx.expenseCategory.findMany({
    where: { archivedAt: null },
    orderBy: [{ position: 'asc' }, { name: 'asc' }],
  });
  return {
    currency,
    maxAgeDays: claimMaxAgeDays,
    categories: categories.map(({ id, name, lineLimit, dayLimit, monthLimit, receiptAbove }) => ({
      id,
      name,
      lineLimit,
      dayLimit,
      monthLimit,
      receiptAbove,
    })),
  };
}

/** Works out what to point out on each line, looking at everything else the person has claimed. */
export async function flagsFor(tx: Tx, me: Current, claim: ClaimWithLines): Promise<Map<string, ClaimFlag[]>> {
  const { claimMaxAgeDays } = await tx.company.findUniqueOrThrow({ where: { id: me.company.id } });
  const others = await tx.claimLine.findMany({
    where: { claim: { id: { not: claim.id }, employeeId: claim.employeeId, state: { in: SENT } } },
  });
  const hashes = claim.lines.flatMap((line) => (line.file ? [line.file.sha256] : []));
  const used = await tx.file.findMany({
    where: { sha256: { in: hashes }, claimLines: { some: { claim: { id: { not: claim.id }, state: { in: SENT } } } } },
    select: { sha256: true },
  });
  const usedHashes = new Set(used.map((file) => file.sha256));
  return flagLines(
    claim.lines.map((line) => ({
      id: line.id,
      categoryId: line.categoryId,
      date: fromDate(line.date),
      amount: line.amount,
      hasReceipt: line.fileId !== null,
      receiptUsed: line.file !== null && usedHashes.has(line.file.sha256),
    })),
    new Map(claim.lines.map((line) => [line.categoryId, line.category])),
    others.map((line) => ({ categoryId: line.categoryId, date: fromDate(line.date), amount: allowed(line) })),
    { today: me.today, maxAgeDays: claimMaxAgeDays },
  );
}

/** Checks a claim before it goes to approvers, and saves what to point out to them. */
export async function prepareToSend({ tx, me }: Context, claim: ClaimWithLines) {
  if (claim.lines.length === 0) throw new ApiError(409, 'no_lines');
  for (const line of claim.lines) {
    if (line.fileId === null && line.noReceipt === null && needsReceipt(line.category, line.amount)) {
      throw new ApiError(409, 'receipt_needed');
    }
  }
  // Two claims sent at once would each miss the other when limits are added up.
  await tx.$queryRaw`SELECT id FROM employee WHERE id = ${claim.employeeId}::uuid FOR UPDATE`;
  for (const [id, flags] of await flagsFor(tx, me, claim)) {
    await tx.claimLine.update({ where: { id }, data: { flags, approvedAmount: null, cutReason: null } });
  }
  await tx.claim.update({ where: { id: claim.id }, data: { state: 'submitted', submittedAt: new Date() } });
}

export const forRow = { employee: true, lines: { select: { flags: true } } } as const satisfies Prisma.ClaimInclude;
export const toClaimRow = (claim: Prisma.ClaimGetPayload<{ include: typeof forRow }>): ClaimRow => ({
  id: claim.id,
  title: claim.title,
  employee: { id: claim.employee.id, name: displayName(claim.employee) },
  state: claim.state,
  total: claim.total,
  approvedTotal: claim.approvedTotal,
  submittedAt: claim.submittedAt?.toISOString() ?? null,
  createdAt: claim.createdAt.toISOString(),
  flagged: claim.lines.some((line) => line.flags.length > 0),
});

export async function claimView({ tx, me, id }: Context): Promise<ClaimView> {
  const claim = await loadClaim(tx, id);
  const isMine = me.employee?.id === claim.employeeId;
  const canEdit = isMine && (claim.state === 'draft' || claim.state === 'returned');
  // Before it is sent, the person sees what an approver would.
  const live = canEdit ? await flagsFor(tx, me, claim) : undefined;
  const [request] = await loadRequests(tx, { kind: 'claim', subjectId: id });
  const pending = request?.state === 'pending';
  const who = pending ? (await findApprovers(tx, [request], me.today)).get(request.id) : undefined;
  const last = request && (await tx.approvalAction.findFirst({
    where: { requestId: request.id, comment: { not: null } },
    orderBy: { createdAt: 'desc' },
  }));
  const names = await tx.user.findMany({ where: { id: { in: who?.approvers ?? [] } }, select: { name: true } });
  const payment = claim.paymentId ? await tx.payment.findUniqueOrThrow({ where: { id: claim.paymentId } }) : null;
  return {
    ...toClaimRow(claim),
    flagged: claim.lines.some((line) => (live?.get(line.id) ?? line.flags).length > 0),
    currency: me.company.currency,
    purpose: claim.purpose,
    client: claim.client,
    lines: claim.lines.map((line) => ({
      id: line.id,
      date: fromDate(line.date),
      category: { id: line.category.id, name: line.category.name },
      amount: line.amount,
      approvedAmount: line.approvedAmount,
      cutReason: line.cutReason,
      description: line.description,
      fileId: line.fileId,
      fileType: line.file?.type ?? null,
      noReceipt: line.noReceipt,
      flags: live?.get(line.id) ?? CLAIM_FLAGS.filter((flag) => line.flags.includes(flag)),
    })),
    isMine,
    approvalId: request?.id ?? null,
    approvalComment: last?.comment ?? null,
    waitingFor: names.map((user) => user.name),
    payment:
      payment?.method && payment.reference
        ? { method: payment.method, reference: payment.reference, paidOn: fromDateOrNull(payment.paidOn)! }
        : null,
    canEdit,
    canCut: canAct(who, me.id) && maySetAmounts(me),
  };
}

/** Line managers say yes or no. Allowing less is for those who approve for the whole company. */
export const maySetAmounts = (me: Current) => me.grants['claim.approve']?.includes('company') ?? false;
