import {
  categoryInput,
  CLAIM_STATES,
  claimInput,
  claimLineInput,
  type ClaimLineInput,
  claimSettingsInput,
  type ClaimRow,
  type ClaimSetup,
  type ClaimView,
  fileNameInput,
  type Page,
} from '@hrms/shared';
import { z } from 'zod';
import type { Prisma } from '../../generated/prisma/client.ts';
import { toDate } from '../../lib/dates.ts';
import { ApiError, isUniqueViolation } from '../../lib/errors.ts';
import { FileReply, saveUpload } from '../../lib/files.ts';
import { readList } from '../../lib/list.ts';
import { type Context, retryKey, route } from '../../lib/route.ts';
import { resubmitRequest, submitRequest } from '../approvals/engine.ts';
import { employeesFor } from '../people/scope.ts';
import { claimSetup, claimView, forRow, loadClaim, lockToEdit, prepareToSend, setTotal, toClaimRow } from './service.ts';

function self({ me }: Context) {
  if (!me.employee) throw new ApiError(409, 'no_employee_record');
  return me.employee.id;
}

const nameTaken = (err: unknown) => {
  throw isUniqueViolation(err) ? new ApiError(409, 'name_taken', 'name') : err;
};

/** Checks a line and turns it into columns. The receipt must be one this person uploaded and has not used. */
async function lineColumns({ tx, me }: Context, input: ClaimLineInput, lineId?: string) {
  if (input.date > me.today) throw new ApiError(400, 'date_in_future', 'date');
  const category = await tx.expenseCategory.findFirst({ where: { id: input.categoryId, archivedAt: null } });
  if (!category) throw new ApiError(404, 'not_found', 'categoryId');
  if (input.fileId) {
    const file = await tx.file.findFirst({
      where: { id: input.fileId, uploadedById: me.id, documents: { none: {} }, leaveRequests: { none: {} }, photoOf: { none: {} } },
      include: { claimLines: { select: { id: true } } },
    });
    if (!file || file.claimLines.some((line) => line.id !== lineId)) throw new ApiError(404, 'not_found', 'fileId');
  }
  return { ...input, date: toDate(input.date), noReceipt: input.fileId ? null : input.noReceipt };
}

const lineOf = ({ tx, id }: Context) => tx.claimLine.findUniqueOrThrow({ where: { id }, include: { file: true, claim: true } });

export const claimRoutes = [
  route('get', '/claims/setup', 'signed-in', ({ tx, me }): Promise<ClaimSetup> => claimSetup(tx, me)),

  /** `mine`: my own. Otherwise everyone's this person may see, without drafts. */
  route('get', '/claims', 'claim.read', async ({ tx, me, req }): Promise<Page<ClaimRow>> => {
    const { search, range, toPage } = readList(req);
    const { mine, state } = z
      .object({ mine: z.literal('1').optional(), state: z.enum(CLAIM_STATES).optional() })
      .parse(req.query);
    const where: Prisma.ClaimWhereInput = {
      AND: [
        mine
          ? { employeeId: { in: me.employee ? [me.employee.id] : [] } }
          : { employee: await employeesFor(tx, me, 'claim.read'), state: { not: 'draft' } },
        state ? { state } : {},
        search
          ? {
              OR: [
                { title: { contains: search, mode: 'insensitive' } },
                { client: { contains: search, mode: 'insensitive' } },
                { employee: { legalName: { contains: search, mode: 'insensitive' } } },
              ],
            }
          : {},
      ],
    };
    const claims = await tx.claim.findMany({ where, ...range, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], include: forRow });
    return toPage(claims.map(toClaimRow), await tx.claim.count({ where }));
  }),
  /** Also for approvers who may not read claims otherwise, while it waits for them. */
  route('get', '/claims/:id', 'signed-in', (context): Promise<ClaimView> => claimView(context), 'claim'),

  route('post', '/claims', 'claim.submit', async (context) => {
    const { tx, me, req } = context;
    const employeeId = self(context);
    const idempotencyKey = retryKey(req);
    const input = claimInput.parse(req.body);
    const sent = await tx.claim.findFirst({ where: { idempotencyKey, employeeId } });
    if (sent) return { id: sent.id };
    const { id } = await tx.claim.create({
      data: { companyId: me.company.id, employeeId, createdById: me.id, idempotencyKey, ...input },
    });
    return { id };
  }),
  route(
    'put',
    '/claims/:id',
    'claim.submit',
    async (context) => {
      const { tx, id, req } = context;
      const input = claimInput.parse(req.body);
      await lockToEdit(context, id);
      await tx.claim.update({ where: { id }, data: input });
    },
    'myClaim',
  ),
  /** Only a draft. Anything that was sent stays on record. */
  route(
    'delete',
    '/claims/:id',
    'claim.submit',
    async (context) => {
      const { tx, id } = context;
      const { submittedAt } = await lockToEdit(context, id);
      if (submittedAt) throw new ApiError(409, 'claim_changed');
      await tx.claimLine.deleteMany({ where: { claimId: id } });
      await tx.claim.delete({ where: { id } });
    },
    'myClaim',
  ),
  route(
    'post',
    '/claims/:id/submission',
    'claim.submit',
    async (context) => {
      const { tx, id, audit } = context;
      await lockToEdit(context, id);
      const claim = await loadClaim(tx, id);
      await prepareToSend(context, claim);
      const before = await tx.approvalRequest.findFirst({ where: { kind: 'claim', subjectId: id } });
      if (before) await resubmitRequest(context, before.id, claim.total);
      else await submitRequest(context, { kind: 'claim', subjectId: id, amount: claim.total });
      await audit({ action: 'claim.sent', entity: 'claim', entityId: id, after: { total: claim.total, lines: claim.lines.length } });
    },
    'myClaim',
  ),

  /** The body is a receipt, to put on a line afterwards. */
  route(
    'post',
    '/claims/files',
    'claim.submit',
    async (context) => {
      self(context);
      const { fileName } = fileNameInput.parse(context.req.query);
      const { id } = await saveUpload(context, fileName);
      return { id };
    },
    undefined,
    true,
  ),
  route(
    'post',
    '/claims/:id/lines',
    'claim.submit',
    async (context) => {
      const { tx, me, id, req } = context;
      const input = claimLineInput.parse(req.body);
      await lockToEdit(context, id);
      if ((await tx.claimLine.count({ where: { claimId: id } })) >= 200) throw new ApiError(409, 'claim_changed');
      const line = await tx.claimLine.create({
        data: { companyId: me.company.id, claimId: id, flags: [], ...(await lineColumns(context, input)) },
      });
      await setTotal(tx, id);
      return { id: line.id };
    },
    'myClaim',
  ),
  route(
    'put',
    '/claim-lines/:id',
    'claim.submit',
    async (context) => {
      const { tx, id, req } = context;
      const input = claimLineInput.parse(req.body);
      const { claimId } = await lineOf(context);
      await lockToEdit(context, claimId);
      const data = await lineColumns(context, input, id);
      await tx.claimLine.update({ where: { id }, data: { ...data, approvedAmount: null, cutReason: null } });
      await setTotal(tx, claimId);
    },
    'myClaimLine',
  ),
  route(
    'delete',
    '/claim-lines/:id',
    'claim.submit',
    async (context) => {
      const { tx, id } = context;
      const { claimId } = await lineOf(context);
      await lockToEdit(context, claimId);
      await tx.claimLine.delete({ where: { id } });
      await setTotal(tx, claimId);
    },
    'myClaimLine',
  ),
  route(
    'get',
    '/claim-lines/:id/file',
    'signed-in',
    async (context) => {
      const { me, audit } = context;
      const { file, claim } = await lineOf(context);
      if (!file) throw new ApiError(404, 'not_found');
      if (claim.employeeId !== me.employee?.id) {
        await audit({ action: 'claim.receipt_viewed', entity: 'claim', entityId: claim.id });
      }
      return new FileReply(file);
    },
    'claimLine',
  ),

  route('put', '/claims/settings', 'policy.manage', async ({ tx, me, req, audit }) => {
    const { maxAgeDays } = claimSettingsInput.parse(req.body);
    await tx.company.update({ where: { id: me.company.id }, data: { claimMaxAgeDays: maxAgeDays } });
    await audit({ action: 'claim.settings_changed', entity: 'company', entityId: me.company.id, after: { maxAgeDays } });
  }),
  route('post', '/expense-categories', 'policy.manage', async ({ tx, me, req, audit }) => {
    const input = categoryInput.parse(req.body);
    const { id } = await tx.expenseCategory.create({ data: { companyId: me.company.id, ...input } }).catch(nameTaken);
    await audit({ action: 'claim.category_added', entity: 'organisation', entityId: id, after: input });
    return { id };
  }),
  /** Limits apply to claims sent from now on. What approvers were shown before stays. */
  route(
    'put',
    '/expense-categories/:id',
    'policy.manage',
    async ({ tx, id, req, audit }) => {
      const input = categoryInput.parse(req.body);
      const { name, lineLimit, dayLimit, monthLimit, receiptAbove } = await tx.expenseCategory.findUniqueOrThrow({ where: { id } });
      await tx.expenseCategory.update({ where: { id }, data: input }).catch(nameTaken);
      const before = { name, lineLimit, dayLimit, monthLimit, receiptAbove };
      await audit({ action: 'claim.category_changed', entity: 'organisation', entityId: id, before, after: input });
    },
    'expenseCategory',
  ),
  route(
    'delete',
    '/expense-categories/:id',
    'policy.manage',
    async ({ tx, id, audit }) => {
      const { name } = await tx.expenseCategory.update({ where: { id }, data: { archivedAt: new Date() } });
      await audit({ action: 'claim.category_archived', entity: 'organisation', entityId: id, before: { name } });
    },
    'expenseCategory',
  ),
];
