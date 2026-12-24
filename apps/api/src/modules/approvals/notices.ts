import type { ApprovalKind, Decision } from '@hrms/shared';
import type { ApprovalRequest } from '../../generated/prisma/client.ts';
import type { Tx } from '../../lib/db.ts';
import { notify } from '../notifications/notify.ts';
import { KINDS } from './kinds.ts';

/** In emails a request has only this name, because the kind of leave can be private. */
const WORDS: Record<ApprovalKind, string> = {
  profile_change: 'change of details',
  leave: 'leave request',
  leave_hr: 'leave request',
  claim: 'claim',
};

type Asked = Pick<ApprovalRequest, 'id' | 'kind' | 'subjectId' | 'requesterId' | 'companyId'>;

async function describe(tx: Tx, request: Asked) {
  const kind = request.kind as ApprovalKind;
  const { name } = await tx.user.findUniqueOrThrow({ where: { id: request.requesterId } });
  const summary = (await KINDS[kind].summaries(tx, [request.subjectId])).get(request.subjectId) ?? '';
  return { kind, name, summary };
}

/** Whose turn it is hears about it. */
export async function tellApprovers(tx: Tx, request: Asked, approvers: string[]) {
  const { kind, name, summary } = await describe(tx, request);
  await notify(tx, request.companyId, approvers, {
    text: `${name} is waiting for your decision: ${summary}`,
    path: `/app/approvals/${request.id}`,
    email: { subject: 'A request waits for you', text: `${name} has sent a ${WORDS[kind]} that waits for your decision.` },
    always: true,
  });
}

/** For a request that has waited too long. Each person is reminded once for each step. */
export async function remind(tx: Tx, request: Asked & Pick<ApprovalRequest, 'waitingSince'>, people: string[], days: number) {
  const { kind, name, summary } = await describe(tx, request);
  await notify(tx, request.companyId, people, {
    text: `${name} has waited ${days} working days for a decision: ${summary}`,
    path: `/app/approvals/${request.id}`,
    key: `overdue:${request.id}:${request.waitingSince.getTime()}:${days}`,
    email: {
      subject: 'A request is still waiting',
      text: `A ${WORDS[kind]} from ${name} has waited for a decision for ${days} working days.`,
    },
    always: true,
  });
}

const OUTCOME: Record<Decision, string> = { approved: 'was approved', rejected: 'was rejected', returned: 'was sent back to correct' };

export async function tellRequester(tx: Tx, request: Asked, decision: Decision) {
  const { kind, summary } = await describe(tx, request);
  await notify(tx, request.companyId, [request.requesterId], {
    text: `Your ${WORDS[kind]} ${OUTCOME[decision]}: ${summary}`,
    path: KINDS[kind].path?.(request.subjectId) ?? `/app/approvals/${request.id}`,
    email: { subject: `Your ${WORDS[kind]} ${OUTCOME[decision]}`, text: `Your ${WORDS[kind]} ${OUTCOME[decision]}.` },
  });
}
