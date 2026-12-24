import { z } from 'zod';
import { claimCutsInput } from './claims.ts';
import { dateOnly } from './dates.ts';
import { reason } from './people.ts';

/** Kinds of request that go through approval. Later modules add theirs. */
export const APPROVAL_KINDS = ['profile_change', 'leave', 'leave_hr', 'claim'] as const;
export type ApprovalKind = (typeof APPROVAL_KINDS)[number];

export const APPROVERS = ['line_manager', 'managers_manager', 'role', 'person'] as const;
export type ApproverKind = (typeof APPROVERS)[number];

const optionalId = z.union([z.literal('').transform(() => null), z.uuid()]).nullable();

export const workflowInput = z.object({
  steps: z
    .array(
      z
        .object({
          approver: z.enum(APPROVERS),
          roleId: optionalId,
          userId: optionalId,
          /** The step is skipped below this many cents or days. */
          minimum: z.number().int().min(1).nullable(),
        })
        .refine((s) => s.approver !== 'role' || s.roleId, { path: ['roleId'], error: 'Choose a role' })
        .refine((s) => s.approver !== 'person' || s.userId, { path: ['userId'], error: 'Choose a person' }),
    )
    .min(1, 'Add at least one step')
    .max(3, 'Use at most three steps')
    // Otherwise a small request could pass with nobody looking at it.
    .refine((steps) => steps.some((s) => s.minimum === null), 'At least one step must always apply'),
});
export type WorkflowInput = z.infer<typeof workflowInput>;

export const DECISIONS = ['approved', 'rejected', 'returned'] as const;
export type Decision = (typeof DECISIONS)[number];
export const decisionInput = z
  .object({
    decision: z.enum(DECISIONS),
    comment: z.string().trim().max(500),
    /** The step the person was looking at, so a decision cannot land on a later one. */
    step: z.number().int(),
    /** Claims only: lines that are allowed for less. */
    cuts: claimCutsInput,
  })
  .refine((d) => d.decision === 'approved' || reason.safeParse(d.comment).success, {
    path: ['comment'],
    error: 'Give a reason',
  });

export type DecisionInput = z.infer<typeof decisionInput>;

export const moveInput = z.object({ userId: z.uuid('Choose a person') });

export const standInInput = z
  .object({ standInId: z.uuid('Choose a person'), startsOn: dateOnly, endsOn: dateOnly })
  .refine((s) => s.endsOn >= s.startsOn, { path: ['endsOn'], error: 'The last day cannot be before the first' });

export interface StandInView {
  id: string;
  standIn: string;
  startsOn: string;
  endsOn: string;
}

export type ApprovalState = 'pending' | 'approved' | 'rejected' | 'returned' | 'withdrawn';

export interface ApprovalRow {
  id: string;
  kind: ApprovalKind;
  requester: string;
  /** What is asked for, in a few words. */
  summary: string;
  state: ApprovalState;
  waitingSince: string;
  /** Who has it now. Empty once decided. */
  waitingFor: string[];
}
export interface ApprovalView extends ApprovalRow {
  /** The record it is about, such as the leave request. */
  subjectId: string;
  step: number;
  /** What is asked for. `from` is there only when it replaces something, and until it is decided. Sensitive values are hidden from approvers who may not see them. */
  details: { label: string; from?: string | null; to: string | null }[];
  actions: {
    id: string;
    at: string;
    action: 'submitted' | 'approved' | 'rejected' | 'returned' | 'withdrawn' | 'moved';
    by: string;
    onBehalfOf: string | null;
    soleApprover: boolean;
    comment: string | null;
  }[];
  canDecide: boolean;
  canWithdraw: boolean;
  canMove: boolean;
}
export interface WorkflowView {
  kind: ApprovalKind;
  version: number;
  steps: { approver: ApproverKind; roleId: string | null; userId: string | null; minimum: number | null }[];
}
