import {
  APPROVAL_KINDS,
  type ApprovalKind,
  type ApprovalRow,
  type ApprovalView,
  decisionInput,
  moveInput,
  type ProfileChanges,
  profileChangeInput,
  type StandInView,
  standInInput,
  workflowInput,
  type WorkflowView,
} from '@hrms/shared';
import { z } from 'zod';
import { fromDate, toDate } from '../../lib/dates.ts';
import type { Tx } from '../../lib/db.ts';
import { queueEmails } from '../../lib/email.ts';
import { ApiError, isUniqueViolation } from '../../lib/errors.ts';
import { readList } from '../../lib/list.ts';
import { route } from '../../lib/route.ts';
import { isShutOut } from '../auth/session.ts';
import { paymentAskedEmail } from '../people/emails.ts';
import { lockCompany } from '../people/job.ts';
import {
  type Approvers,
  canAct,
  decide,
  findApprovers,
  loadRequests,
  moveRequest,
  resubmitRequest,
  submitRequest,
  withdraw,
} from './engine.ts';
import { KINDS, packChanges, unpackChanges } from './kinds.ts';

type Requests = Awaited<ReturnType<typeof loadRequests>>;

async function toRows(tx: Tx, requests: Requests, who: Map<string, Approvers>): Promise<ApprovalRow[]> {
  const users = await tx.user.findMany({ select: { id: true, name: true } });
  const names = new Map(users.map((u) => [u.id, u.name]));
  const summaries = new Map<string, string>();
  for (const kind of APPROVAL_KINDS) {
    const ids = requests.filter((r) => r.kind === kind).map((r) => r.subjectId);
    if (ids.length > 0) for (const [id, text] of await KINDS[kind].summaries(tx, ids)) summaries.set(id, text);
  }
  return requests.map((r) => ({
    id: r.id,
    kind: r.kind as ApprovalKind,
    requester: names.get(r.requesterId) ?? '',
    summary: summaries.get(r.subjectId) ?? '',
    state: r.state,
    waitingSince: r.waitingSince.toISOString(),
    waitingFor: r.state === 'pending' ? (who.get(r.id)?.approvers ?? []).map((id) => names.get(id) ?? '') : [],
  }));
}

const readKind = (value: unknown) => {
  const kind = z.enum(APPROVAL_KINDS).safeParse(value);
  if (!kind.success) throw new ApiError(404, 'not_found');
  return kind.data;
};

/** My own open request, if there is one. The database allows only one at a time. */
const myProfileChange = (tx: Tx, userId: string) =>
  tx.approvalRequest.findFirst({
    where: { kind: 'profile_change', requesterId: userId, state: { in: ['pending', 'returned'] } },
  });

export const approvalRoutes = [
  /** `inbox`: waiting for me. `mine`: sent by me. `all`: everything open, for those who run workflows. */
  route('get', '/approvals', 'signed-in', async ({ tx, me, req }) => {
    const { range, toPage } = readList(req);
    const { view } = z.object({ view: z.enum(['inbox', 'mine', 'all']).default('inbox') }).parse(req.query);
    if (view === 'all' && !me.grants['workflow.manage']) throw new ApiError(403, 'forbidden');
    let requests = await loadRequests(tx, view === 'mine' ? { requesterId: me.id } : { state: 'pending' });
    const who = await findApprovers(
      tx,
      requests.filter((r) => r.state === 'pending'),
      me.today,
    );
    if (view === 'inbox') requests = requests.filter((r) => canAct(who.get(r.id), me.id));
    if (view === 'mine') requests.reverse();
    const page = requests.slice(range.skip, range.skip + range.take);
    return toPage(await toRows(tx, page, who), requests.length);
  }),

  route(
    'get',
    '/approvals/:id',
    'signed-in',
    async (context): Promise<ApprovalView> => {
      const { tx, me, id } = context;
      const [request] = await loadRequests(tx, { id });
      const pending = request!.state === 'pending';
      const who = await findApprovers(tx, pending ? [request!] : [], me.today);
      const [row] = await toRows(tx, [request!], who);
      const actions = await tx.approvalAction.findMany({
        where: { requestId: id },
        orderBy: { createdAt: 'asc' },
        include: { actor: { select: { name: true } }, onBehalfOf: { select: { name: true } } },
      });
      const open = pending || request!.state === 'returned';
      const details = await KINDS[row!.kind].details(context, request!.subjectId);
      return {
        ...row!,
        subjectId: request!.subjectId,
        step: request!.step,
        // Once decided, the record holds the new value, so it cannot say what the old one was.
        details: open ? details : details.map((d) => ({ ...d, from: null })),
        actions: actions.map((a) => ({
          id: a.id,
          at: a.createdAt.toISOString(),
          action: a.action,
          by: a.actor.name,
          onBehalfOf: a.onBehalfOf?.name ?? null,
          soleApprover: a.soleApprover,
          comment: a.comment,
        })),
        canDecide: canAct(who.get(id), me.id),
        canWithdraw: request!.requesterId === me.id && open,
        canMove: pending && Boolean(me.grants['workflow.manage']) && request!.requesterId !== me.id,
      };
    },
    'approval',
  ),

  route(
    'post',
    '/approvals/:id/decision',
    'signed-in',
    async (context) => {
      const input = decisionInput.parse(context.req.body);
      const { request, finished } = await decide(context, input);
      const kind = KINDS[request.kind as ApprovalKind];
      if (input.decision === 'approved') await kind.reviewed?.(context, request.subjectId, input);
      if (finished) await kind.approved(context, request.subjectId);
      if (input.decision !== 'approved') await kind.stopped?.(context, request.subjectId, input.decision);
    },
    'approval',
  ),
  route(
    'post',
    '/approvals/:id/withdrawal',
    'signed-in',
    async (context) => {
      const request = await withdraw(context);
      await KINDS[request.kind as ApprovalKind].stopped?.(context, request.subjectId, 'withdrawn');
    },
    'approval',
  ),
  route(
    'post',
    '/approvals/:id/move',
    'workflow.manage',
    (context) => moveRequest(context, moveInput.parse(context.req.body).userId),
    'approval',
  ),

  /** My open request to change my details, with what I asked for. */
  route('get', '/me/profile-change', 'signed-in', async ({ tx, me }) => {
    const request = await myProfileChange(tx, me.id);
    if (!request) return { request: null };
    const change = await tx.profileChange.findUniqueOrThrow({ where: { id: request.subjectId } });
    const last = await tx.approvalAction.findFirst({
      where: { requestId: request.id, action: 'returned' },
      orderBy: { createdAt: 'desc' },
    });
    return {
      request: {
        id: request.id,
        state: request.state as 'pending' | 'returned',
        comment: request.state === 'returned' ? (last?.comment ?? null) : null,
        changes: unpackChanges(change) satisfies ProfileChanges,
      },
    };
  }),

  /** Asks for a change, or sends a returned one again with corrections. */
  route('put', '/me/profile-change', 'signed-in', async (context) => {
    const { tx, me, req } = context;
    if (!me.employee) throw new ApiError(409, 'no_employee_record');
    const changes = profileChangeInput.parse(req.body);
    const employeeId = me.employee.id;
    const fields = Object.keys(changes);
    const data = { fields, changes: packChanges(employeeId, changes) };
    const open = await myProfileChange(tx, me.id);
    if (open?.state === 'pending') throw new ApiError(409, 'request_open');
    if (open) {
      await tx.profileChange.update({ where: { id: open.subjectId }, data });
      await resubmitRequest(context, open.id);
    } else {
      const change = await tx.profileChange.create({ data: { companyId: me.company.id, employeeId, ...data } });
      await submitRequest(context, { kind: 'profile_change', subjectId: change.id }).catch((err: unknown) => {
        // Two requests sent at the same moment.
        throw isUniqueViolation(err) ? new ApiError(409, 'request_open') : err;
      });
    }
    if (fields.includes('payment')) await queueEmails(tx, me.company.id, [paymentAskedEmail(me)]);
  }),

  route('get', '/me/stand-ins', 'signed-in', async ({ tx, me }): Promise<StandInView[]> => {
    const rows = await tx.approverStandIn.findMany({
      where: { userId: me.id, endsOn: { gte: toDate(me.today) } },
      orderBy: { startsOn: 'asc' },
      include: { standIn: { select: { name: true } } },
    });
    return rows.map((r) => ({ id: r.id, standIn: r.standIn.name, startsOn: fromDate(r.startsOn), endsOn: fromDate(r.endsOn) }));
  }),
  route('post', '/me/stand-ins', 'signed-in', async ({ tx, me, req, audit }) => {
    const { standInId, startsOn, endsOn } = standInInput.parse(req.body);
    if (standInId === me.id) throw new ApiError(409, 'not_yourself', 'standInId');
    if (startsOn < me.today) throw new ApiError(400, 'date_in_past', 'startsOn');
    await tx.approverStandIn.create({
      data: { companyId: me.company.id, userId: me.id, standInId, startsOn: toDate(startsOn), endsOn: toDate(endsOn) },
    });
    await audit({ action: 'approval.stand_in_named', entity: 'user', entityId: standInId, after: { startsOn, endsOn } });
  }),
  route(
    'delete',
    '/stand-ins/:id',
    'signed-in',
    async ({ tx, id, audit }) => {
      const { standInId } = await tx.approverStandIn.delete({ where: { id } });
      await audit({ action: 'approval.stand_in_removed', entity: 'user', entityId: standInId });
    },
    'standIn',
  ),

  /** Colleagues who can sign in, for choosing a stand-in or approver. */
  route('get', '/colleagues', 'signed-in', async ({ tx, me }) => {
    const users = await tx.user.findMany({
      where: { id: { not: me.id }, disabledAt: null, emailVerifiedAt: { not: null } },
      orderBy: { name: 'asc' },
      include: { company: true, employee: { select: { status: true } } },
    });
    return users.filter((u) => !isShutOut(u)).map(({ id, name }) => ({ id, name }));
  }),

  route('get', '/workflows', 'workflow.manage', async ({ tx }): Promise<WorkflowView[]> => {
    const versions = await tx.workflowVersion.findMany({
      distinct: ['kind'],
      orderBy: [{ kind: 'asc' }, { version: 'desc' }],
      include: { steps: { orderBy: { position: 'asc' } } },
    });
    return versions.map((v) => ({
      kind: v.kind as ApprovalKind,
      version: v.version,
      steps: v.steps.map(({ approver, roleId, userId, minimum }) => ({ approver, roleId, userId, minimum })),
    }));
  }),
  /** Saves a new version. Requests in progress finish on the one they started with. */
  route('put', '/workflows/:kind', 'workflow.manage', async ({ tx, me, req, audit }) => {
    const kind = readKind(req.params.kind);
    const { steps } = workflowInput.parse(req.body);
    await lockCompany({ tx, me });
    const last = await tx.workflowVersion.aggregate({ where: { kind }, _max: { version: true } });
    const companyId = me.company.id;
    const version = await tx.workflowVersion.create({
      data: { companyId, kind, version: (last._max.version ?? 0) + 1 },
    });
    await tx.workflowStep.createMany({
      data: steps.map(({ approver, roleId, userId, minimum }, i) => ({
        companyId,
        versionId: version.id,
        position: i + 1,
        approver,
        roleId: approver === 'role' ? roleId : null,
        userId: approver === 'person' ? userId : null,
        minimum,
      })),
    });
    await audit({
      action: 'workflow.changed',
      entity: 'workflow',
      entityId: version.id,
      after: { kind, version: version.version, steps: steps.map((s) => s.approver) },
    });
  }),
];
