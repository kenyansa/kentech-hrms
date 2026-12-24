import type { ApprovalKind, Decision } from '@hrms/shared';
import type { ApprovalRequest, Prisma, WorkflowStep } from '../../generated/prisma/client.ts';
import { toDate } from '../../lib/dates.ts';
import type { Tx } from '../../lib/db.ts';
import { ApiError } from '../../lib/errors.ts';
import type { Context } from '../../lib/route.ts';
import { type Current, isShutOut } from '../auth/session.ts';
import { tellApprovers, tellRequester } from './notices.ts';

// One approval system for every kind of request. It knows nothing about what is being approved:
// kinds.ts says what to show and what to do once a request passes its last step.

const withSteps = { version: { include: { steps: { orderBy: { position: 'asc' } } } } } as const;
type RequestWithSteps = Prisma.ApprovalRequestGetPayload<{ include: typeof withSteps }>;
type Waiting = Pick<RequestWithSteps, 'id' | 'requesterId' | 'assigneeId' | 'step' | 'version'>;

/** The steps a request goes through, leaving out those it is too small for. */
const stepsFor = ({ version, amount }: { version: { steps: WorkflowStep[] }; amount: number | null }) =>
  version.steps.filter((step) => step.minimum === null || (amount ?? 0) >= step.minimum);

export interface Approvers {
  /** User IDs of those whose turn it is. */
  approvers: string[];
  /** Stand-in's user ID to the ID of the approver who is away. */
  standIns: Map<string, string>;
  /** An owner is deciding their own request, because there is nobody else. */
  soleApprover: boolean;
}

/** Works out who can act on pending requests now, so changes of manager or role are followed. */
export async function findApprovers(tx: Tx, requests: Waiting[], today: string) {
  const result = new Map<string, Approvers>();
  if (requests.length === 0) return result;
  const users = await tx.user.findMany({
    where: { disabledAt: null, emailVerifiedAt: { not: null } },
    include: {
      company: true,
      employee: { select: { id: true, managerId: true, status: true } },
      roles: { select: { roleId: true, role: { select: { builtIn: true } } } },
    },
  });
  const active = users.filter((user) => !isShutOut(user));
  const activeIds = new Set(active.map((user) => user.id));
  // Managers may have no login, so the reporting line is followed through employees.
  const employees = await tx.employee.findMany({ select: { id: true, managerId: true, userId: true } });
  const byEmployee = new Map(employees.map((e) => [e.id, e]));
  const byUser = new Map(employees.flatMap((e) => (e.userId ? [[e.userId, e] as const] : [])));
  const away = await tx.approverStandIn.findMany({
    where: { startsOn: { lte: toDate(today) }, endsOn: { gte: toDate(today) } },
  });
  const inBuiltIn = (role: string) =>
    active.filter((u) => u.roles.some((r) => r.role.builtIn === role)).map((u) => u.id);
  const above = (employee: { managerId: string | null } | undefined) =>
    employee?.managerId ? byEmployee.get(employee.managerId) : undefined;

  for (const request of requests) {
    const step = request.version.steps.find((s) => s.position === request.step);
    const manager = above(byUser.get(request.requesterId));
    const chosen = request.assigneeId
      ? [request.assigneeId]
      : step?.approver === 'line_manager'
        ? [manager?.userId]
        : step?.approver === 'managers_manager'
          ? [above(manager)?.userId]
          : step?.approver === 'role'
            ? active.filter((u) => u.roles.some((r) => r.roleId === step.roleId)).map((u) => u.id)
            : [step?.userId];
    // Nobody decides their own request.
    const usable = (ids: (string | null | undefined)[]) =>
      ids.filter((id): id is string => Boolean(id) && activeIds.has(id!) && id !== request.requesterId);

    // If a step finds nobody, it goes to HR, then to the owners.
    let approvers = usable(chosen);
    if (approvers.length === 0) approvers = usable(inBuiltIn('hr_admin'));
    if (approvers.length === 0) approvers = usable(inBuiltIn('owner'));
    const soleApprover = approvers.length === 0 && inBuiltIn('owner').includes(request.requesterId);
    if (soleApprover) approvers = [request.requesterId];

    const standIns = new Map<string, string>();
    if (!soleApprover) {
      for (const { userId, standInId } of away) {
        if (approvers.includes(userId) && !approvers.includes(standInId) && usable([standInId]).length > 0) {
          standIns.set(standInId, userId);
        }
      }
    }
    result.set(request.id, { approvers, standIns, soleApprover });
  }
  return result;
}

/** Tells whoever has the request now, and their stand-ins. */
async function tellWhoseTurn(tx: Tx, id: string, today: string) {
  const [request] = await loadRequests(tx, { id });
  const who = (await findApprovers(tx, [request!], today)).get(id)!;
  await tellApprovers(tx, request!, [...who.approvers, ...who.standIns.keys()]);
}

export const canAct = (who: Approvers | undefined, userId: string) =>
  who !== undefined && (who.approvers.includes(userId) || who.standIns.has(userId));

/** The people asking and deciding, and anyone who took part. */
export async function takesPart(tx: Tx, id: string, me: Current) {
  const request = await tx.approvalRequest.findUnique({
    where: { id },
    include: { ...withSteps, actions: { select: { actorId: true } } },
  });
  if (!request) return false;
  if (request.requesterId === me.id || request.actions.some((a) => a.actorId === me.id)) return true;
  if (request.state !== 'pending') return false;
  return canAct((await findApprovers(tx, [request], me.today)).get(id), me.id);
}

/** Whoever runs the workflows sees every request, so that they can move one that is stuck. */
export async function canSeeRequest(tx: Tx, id: string, me: Current) {
  if (me.grants['workflow.manage']) return (await tx.approvalRequest.count({ where: { id } })) > 0;
  return takesPart(tx, id, me);
}

export const loadRequests = (tx: Tx, where: Prisma.ApprovalRequestWhereInput) =>
  tx.approvalRequest.findMany({ where, include: withSteps, orderBy: [{ waitingSince: 'asc' }, { id: 'asc' }] });

const newestVersion = (tx: Tx, kind: ApprovalKind) =>
  tx.workflowVersion.findFirstOrThrow({
    where: { kind },
    orderBy: { version: 'desc' },
    include: { steps: { orderBy: { position: 'asc' } } },
  });

/** The user IDs of who would get a request first, for showing before it is sent. */
export async function firstApprovers(
  tx: Tx,
  { kind, amount, requesterId, today }: { kind: ApprovalKind; amount: number; requesterId: string; today: string },
) {
  const version = await newestVersion(tx, kind);
  const step = stepsFor({ version, amount })[0]!.position;
  const who = await findApprovers(tx, [{ id: '', requesterId, assigneeId: null, step, version }], today);
  return who.get('')?.approvers ?? [];
}

/** Starts a request on the newest version of its workflow. */
export async function submitRequest(
  { tx, me, audit }: Context,
  { kind, subjectId, amount = null }: { kind: ApprovalKind; subjectId: string; amount?: number | null },
) {
  const companyId = me.company.id;
  const version = await newestVersion(tx, kind);
  const first = stepsFor({ version, amount })[0]!;
  const request = await tx.approvalRequest.create({
    data: { companyId, kind, subjectId, requesterId: me.id, versionId: version.id, step: first.position, amount },
  });
  await tx.approvalAction.create({
    data: { companyId, requestId: request.id, step: first.position, action: 'submitted', actorId: me.id },
  });
  await audit({ action: `${kind}.submitted`, entity: 'approval', entityId: request.id });
  await tellWhoseTurn(tx, request.id, me.today);
  return request;
}

/** Locks a request, so two decisions at the same moment take turns and the second one is refused. */
async function lockRequest(tx: Tx, id: string) {
  await tx.$queryRaw`SELECT id FROM approval_request WHERE id = ${id}::uuid FOR UPDATE`;
  return tx.approvalRequest.findUniqueOrThrow({ where: { id }, include: withSteps });
}

const record = (
  { tx, me }: Context,
  request: ApprovalRequest,
  action: Pick<Prisma.ApprovalActionUncheckedCreateInput, 'action' | 'comment' | 'onBehalfOfId' | 'soleApprover'>,
) =>
  tx.approvalAction.create({
    data: { companyId: me.company.id, requestId: request.id, step: request.step, actorId: me.id, ...action },
  });

/** Sends a returned request round again from its first step, on the version it started with. */
export async function resubmitRequest(context: Context, id: string, amount: number | null = null) {
  const { tx, me, audit } = context;
  const request = await lockRequest(tx, id);
  if (request.state !== 'returned' || request.requesterId !== me.id) throw new ApiError(409, 'request_changed');
  const step = stepsFor({ ...request, amount })[0]!.position;
  await tx.approvalRequest.update({
    where: { id },
    data: { state: 'pending', step, amount, assigneeId: null, waitingSince: new Date() },
  });
  await record(context, { ...request, step }, { action: 'submitted' });
  await audit({ action: `${request.kind}.submitted_again`, entity: 'approval', entityId: id });
  await tellWhoseTurn(tx, id, me.today);
}

/** Records a decision. Returns true if the request has now passed its last step. */
export async function decide(
  context: Context,
  { decision, comment, step }: { decision: Decision; comment: string; step: number },
) {
  const { tx, me, id, audit } = context;
  const request = await lockRequest(tx, id);
  if (request.state !== 'pending' || request.step !== step) throw new ApiError(409, 'request_changed');
  const who = (await findApprovers(tx, [request], me.today)).get(id);
  if (!who || !canAct(who, me.id)) throw new ApiError(403, 'forbidden');

  const onBehalfOfId = who.approvers.includes(me.id) ? null : (who.standIns.get(me.id) ?? null);
  await record(context, request, {
    action: decision,
    comment: comment || null,
    onBehalfOfId,
    soleApprover: who.soleApprover,
  });
  const next = decision === 'approved' ? stepsFor(request).find((s) => s.position > request.step) : undefined;
  await tx.approvalRequest.update({
    where: { id },
    data: next
      ? { step: next.position, assigneeId: null, waitingSince: new Date() }
      : { state: decision, assigneeId: null },
  });
  await audit({
    action: `${request.kind}.${decision}`,
    entity: 'approval',
    entityId: id,
    after: { step: request.step, ...(who.soleApprover && { soleApprover: true }), ...(comment && { comment }) },
  });
  if (next) await tellWhoseTurn(tx, id, me.today);
  else if (request.requesterId !== me.id) await tellRequester(tx, request, decision);
  return { request, finished: decision === 'approved' && !next };
}

export async function withdraw(context: Context) {
  const { tx, me, id, audit } = context;
  const request = await lockRequest(tx, id);
  if (request.requesterId !== me.id) throw new ApiError(403, 'forbidden');
  if (request.state !== 'pending' && request.state !== 'returned') throw new ApiError(409, 'request_changed');
  await record(context, request, { action: 'withdrawn' });
  await tx.approvalRequest.update({ where: { id }, data: { state: 'withdrawn', assigneeId: null } });
  await audit({ action: `${request.kind}.withdrawn`, entity: 'approval', entityId: id });
  return request;
}

/** HR hands the current step to someone else. Later steps are not affected. */
export async function moveRequest(context: Context, userId: string) {
  const { tx, me, id, audit } = context;
  const request = await lockRequest(tx, id);
  // Otherwise someone in HR could pick who decides their own request.
  if (request.requesterId === me.id) throw new ApiError(409, 'not_yourself');
  if (request.state !== 'pending') throw new ApiError(409, 'request_changed');
  const user = await tx.user.findUnique({ where: { id: userId }, include: { company: true, employee: true } });
  if (!user || isShutOut(user) || !user.emailVerifiedAt) throw new ApiError(404, 'not_found');
  if (userId === request.requesterId) throw new ApiError(409, 'not_yourself', 'userId');
  await tx.approvalRequest.update({ where: { id }, data: { assigneeId: userId, waitingSince: new Date() } });
  await record(context, request, { action: 'moved', comment: `To ${user.name}` });
  await audit({ action: `${request.kind}.moved`, entity: 'approval', entityId: id, after: { to: user.name } });
  await tellWhoseTurn(tx, id, me.today);
}
