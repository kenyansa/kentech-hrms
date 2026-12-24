import type {
  ApprovalKind,
  ApprovalState,
  ApprovalView,
  ApproverKind,
  DocumentState,
  EmployeeStatus,
  EmploymentType,
  JobFieldName,
  LEAVING_REASONS,
  SensitiveField,
} from '@hrms/shared';

type Tone = 'good' | 'warn' | 'bad' | 'plain';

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
/** By ISO number: Monday is 1. */
export const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
