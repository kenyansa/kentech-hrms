// The words people see for each value, the same on screen, in Excel and in PDF.

import type { ApprovalKind, ApprovalState, ApprovalView, ApproverKind } from './approvals.ts';
import type { ClaimFlag, ClaimState, PaymentMethod } from './claims.ts';
import type { HalfDay, LeaveEarned, LeaveState, LeaveUnit, LedgerKind } from './leave.ts';
import type { DocumentState, EmployeeStatus, EmploymentType, JobFieldName, LEAVING_REASONS, SensitiveField } from './people.ts';

export type Tone = 'good' | 'warn' | 'bad' | 'plain';

export const STATUS: Record<EmployeeStatus, string> = {
  invited: 'Invited',
  probation: 'On probation',
  active: 'Active',
  suspended: 'Suspended',
  notice: 'On notice',
  exited: 'Left',
};
export const STATUS_TONE: Record<EmployeeStatus, Tone> = {
  invited: 'warn',
  probation: 'good',
  active: 'good',
  suspended: 'bad',
  notice: 'warn',
  exited: 'plain',
};
export const EMPLOYMENT: Record<EmploymentType, string> = {
  permanent: 'Permanent',
  fixed_term: 'Fixed term',
  casual: 'Casual',
  intern: 'Intern',
};
export const LEAVING: Record<(typeof LEAVING_REASONS)[number], string> = {
  resignation: 'Resignation',
  redundancy: 'Redundancy',
  dismissal: 'Dismissal',
  retirement: 'Retirement',
  contract_ended: 'Contract ended',
  death: 'Death',
  other: 'Other',
};
export const SENSITIVE: Record<SensitiveField, string> = {
  nationalId: 'ID or passport number',
  kraPin: 'KRA PIN',
  nssfNumber: 'NSSF number',
  shaNumber: 'SHA number',
  payment: 'Bank account or M-Pesa number',
};
export const JOB_FIELD: Record<JobFieldName, string> = {
  status: 'Status',
  branch: 'Branch',
  department: 'Department',
  job_title: 'Job title',
  manager: 'Manager',
};
export const DOCUMENT: Record<DocumentState, [string, Tone]> = {
  pending: ['Waiting for HR', 'warn'],
  verified: ['Verified', 'good'],
  rejected: ['Rejected', 'bad'],
  expired: ['Expired', 'bad'],
};
export const APPROVAL: Record<ApprovalState, [string, Tone]> = {
  pending: ['Waiting', 'warn'],
  approved: ['Approved', 'good'],
  rejected: ['Rejected', 'bad'],
  returned: ['Sent back', 'warn'],
  withdrawn: ['Withdrawn', 'plain'],
};
export const APPROVAL_KIND: Record<ApprovalKind, string> = {
  profile_change: 'Change of details',
  leave: 'Leave',
  leave_hr: 'Leave that HR also approves',
  claim: 'Claim',
};
export const APPROVAL_ACTION: Record<ApprovalView['actions'][number]['action'], string> = {
  submitted: 'sent it',
  approved: 'approved it',
  rejected: 'rejected it',
  returned: 'sent it back',
  withdrawn: 'withdrew it',
  moved: 'moved it',
};
export const APPROVER: Record<ApproverKind, string> = {
  line_manager: 'Their manager',
  managers_manager: 'Their manager’s manager',
  role: 'Anyone with a role',
  person: 'One person',
};
export const LEAVE: Record<LeaveState, [string, Tone]> = { ...APPROVAL, cancelled: ['Cancelled', 'plain'] };
export const HALF: Record<HalfDay, string> = { morning: 'Morning', afternoon: 'Afternoon' };
export const LEDGER: Record<LedgerKind, string> = {
  opening: 'Opening balance',
  accrual: 'Earned',
  grant: 'Given by HR',
  carry_out: 'Carried to the next year',
  carry_in: 'Carried from last year',
  taken: 'Leave taken',
  returned: 'Days returned',
  expired: 'Expired',
  adjustment: 'Adjusted by HR',
};
export const LEAVE_UNIT: Record<LeaveUnit, string> = {
  working_days: 'Working days',
  calendar_days: 'Calendar days',
  calendar_months: 'Calendar months',
};
export const LEAVE_EARNED: Record<LeaveEarned, string> = {
  monthly: 'A share each month',
  yearly: 'All at the start of the year',
  manual: 'Only when HR gives them',
  per_event: 'For each event, such as a birth',
  no_balance: 'No limit',
};
export const MONTHS = Array.from({ length: 12 }, (_, i) =>
  new Intl.DateTimeFormat('en-KE', { month: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2026, i, 1))),
);
/** By ISO number: Monday is 1. */
export const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

export const CLAIM: Record<ClaimState, [string, Tone]> = {
  draft: ['Draft', 'plain'],
  submitted: ['Waiting', 'warn'],
  returned: ['Sent back', 'warn'],
  rejected: ['Rejected', 'bad'],
  withdrawn: ['Withdrawn', 'plain'],
  approved: ['Approved, not paid', 'good'],
  paid: ['Paid', 'good'],
};
export const CLAIM_FLAG: Record<ClaimFlag, string> = {
  over_limit: 'Over the limit',
  no_receipt: 'No receipt',
  duplicate: 'Possible duplicate',
  old: 'Old expense',
};
export const PAYMENT_METHOD: Record<PaymentMethod, string> = { mpesa: 'M-Pesa', bank: 'Bank transfer', cash: 'Cash' };
