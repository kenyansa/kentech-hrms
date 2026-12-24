import { z } from 'zod';
import { ageOn, dateOnly, optionalDate } from './dates.ts';

export const EMPLOYEE_STATUSES = ['invited', 'probation', 'active', 'suspended', 'notice', 'exited'] as const;
export type EmployeeStatus = (typeof EMPLOYEE_STATUSES)[number];
export const EMPLOYMENT_TYPES = ['permanent', 'fixed_term', 'casual', 'intern'] as const;
export type EmploymentType = (typeof EMPLOYMENT_TYPES)[number];
export const SEXES = ['female', 'male'] as const;
export const LEAVING_REASONS = [
  'resignation',
  'redundancy',
  'dismissal',
  'retirement',
  'contract_ended',
  'death',
  'other',
] as const;

/** Where each status can go next. From "exited", either choice is a rehire. */
export const NEXT_STATUSES: Record<EmployeeStatus, EmployeeStatus[]> = {
  invited: ['probation', 'active'],
  probation: ['active', 'notice', 'exited'],
  active: ['suspended', 'notice', 'exited'],
  suspended: ['active', 'notice', 'exited'],
  notice: ['active', 'exited'],
  exited: ['probation', 'active'],
};

const name = z.string().trim().min(1, 'This is required').max(120, 'Use at most 120 characters');
const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Use at most ${max} characters`)
    .transform((v) => v || null)
    .nullable();
const optionalEmail = z
  .union([z.literal('').transform(() => null), z.string().trim().toLowerCase().pipe(z.email('Enter a valid email address'))])
  .nullable();
const phone = z
  .union([z.literal('').transform(() => null), z.string().trim().regex(/^\+?[\d\s()-]{7,20}$/, 'Enter a valid phone number')])
  .nullable();
const optionalId = z.union([z.literal('').transform(() => null), z.uuid()]).nullable();
export const reason = z.string().trim().min(3, 'Give a reason').max(500, 'Use at most 500 characters');

/** Encrypted, shown with only the last three characters, and each full view is logged. */
export const SENSITIVE_FIELDS = ['nationalId', 'kraPin', 'nssfNumber', 'shaNumber', 'payment'] as const;
export type SensitiveField = (typeof SENSITIVE_FIELDS)[number];

const sensitive = {
  nationalId: text(40),
  kraPin: z
    .union([
      z.literal('').transform(() => null),
      z.string().trim().toUpperCase().regex(/^[A-Z]\d{9}[A-Z]$/, 'A KRA PIN looks like A012345678Z'),
    ])
    .nullable(),
  nssfNumber: text(40),
  shaNumber: text(40),
  payment: text(120),
};
const identity = {
  legalName: name,
  preferredName: text(120),
  dateOfBirth: optionalDate,
  sex: z.union([z.literal('').transform(() => null), z.enum(SEXES)]).nullable(),
  nationality: text(60),
};
const contact = { personalEmail: optionalEmail, phone, address: text(300) };

/** What employees change themselves, at once. */
export const contactInput = z.object(contact);

/** What employees may only ask to change. */
export const PROFILE_CHANGE_FIELDS = [
  'legalName',
  'preferredName',
  'dateOfBirth',
  'sex',
  'nationality',
  ...SENSITIVE_FIELDS,
] as const;
export type ProfileChangeField = (typeof PROFILE_CHANGE_FIELDS)[number];
export const profileChangeInput = z
  .object({ ...identity, ...sensitive })
  .partial()
  .strict()
  .refine((changes) => Object.keys(changes).length > 0, 'Change at least one detail');
export type ProfileChanges = z.infer<typeof profileChangeInput>;

/** What HR changes directly. Branch, department, title, manager and status have dated history instead. */
export const employeeDetailsInput = z
  .object({
    ...identity,
    ...contact,
    staffNumber: z.string().trim().min(1, 'This is required').max(40),
    workEmail: optionalEmail,
    workPhone: phone,
    employmentType: z.enum(EMPLOYMENT_TYPES),
    workScheduleId: optionalId,
    probationEnd: optionalDate,
    contractEnd: optionalDate,
  })
  .partial()
  .strict();

export const sensitiveInput = z.object(sensitive).partial().strict();
export const revealInput = z.object({ field: z.enum(SENSITIVE_FIELDS) });

export const newEmployeeInput = z
  .object({
    legalName: name,
    staffNumber: z.string().trim().min(1, 'This is required').max(40),
    workEmail: optionalEmail,
    employmentType: z.enum(EMPLOYMENT_TYPES),
    startDate: dateOnly,
    probationEnd: optionalDate,
    branchId: optionalId,
    departmentId: optionalId,
    jobTitleId: optionalId,
    managerId: optionalId,
    /** Sends an invitation to the work email. */
    invite: z.boolean(),
  })
  .refine((e) => !e.invite || e.workEmail, { path: ['workEmail'], error: 'An invitation needs a work email' })
  .refine((e) => !e.probationEnd || e.probationEnd >= e.startDate, {
    path: ['probationEnd'],
    error: 'Probation cannot end before the start date',
  });
export type NewEmployeeInput = z.infer<typeof newEmployeeInput>;

/** Gives someone a login: an existing user of the company, or a new invitation to their work email. */
export const loginInput = z.object({ userId: optionalId });

export const jobChangeInput = z.object({
  effectiveDate: dateOnly,
  reason,
  branchId: optionalId,
  departmentId: optionalId,
  jobTitleId: optionalId,
  managerId: optionalId,
});
export type JobChangeInput = z.infer<typeof jobChangeInput>;

export const statusChangeInput = z
  .object({
    status: z.enum(EMPLOYEE_STATUSES),
    effectiveDate: dateOnly,
    reason,
    leavingReason: z.union([z.literal('').transform(() => null), z.enum(LEAVING_REASONS)]).nullable(),
    lastDay: optionalDate,
    leavingNotes: text(2000),
    /** Who takes over the team of someone who leaves. */
    newManagerId: optionalId,
  })
  .refine((c) => !['notice', 'exited'].includes(c.status) || c.leavingReason, {
    path: ['leavingReason'],
    error: 'Choose a reason for leaving',
  })
  .refine((c) => c.status !== 'notice' || (c.lastDay && c.lastDay >= c.effectiveDate), {
    path: ['lastDay'],
    error: 'Enter their last day, on or after the start of notice',
  });
export type StatusChangeInput = z.infer<typeof statusChangeInput>;

export const emergencyContactInput = z.object({
  name,
  relationship: name,
  phone: z.string().trim().regex(/^\+?[\d\s()-]{7,20}$/, 'Enter a valid phone number'),
});

export const relatedPersonInput = z.object({
  name,
  relationship: name,
  dateOfBirth: optionalDate,
  phone,
  isNextOfKin: z.boolean(),
  isDependant: z.boolean(),
});

export const WHOLE_SHARE = 10_000;
const share = z.object({
  personId: z.uuid(),
  /** Hundredths of a percent. */
  share: z.number('Enter a percentage').int('Use at most two decimals').min(1, 'Enter more than 0').max(WHOLE_SHARE),
  guardianName: text(120),
  guardianPhone: phone,
});
export const beneficiariesInput = z.object({
  shares: z
    .array(share)
    .min(1, 'Add at least one beneficiary')
    .max(30)
    .refine((list) => new Set(list.map((s) => s.personId)).size === list.length, 'Each person can appear once')
    .refine((list) => sharesTotal(list) === WHOLE_SHARE, 'The shares must add up to exactly 100%'),
});
export type BeneficiariesInput = z.infer<typeof beneficiariesInput>;

export const sharesTotal = (list: { share: number }[]) => list.reduce((sum, s) => sum + s.share, 0);
/** Someone whose age is unknown counts as an adult, because dates of birth are optional. */
export const needsGuardian = (dateOfBirth: string | null, today: string) =>
  dateOfBirth !== null && ageOn(dateOfBirth, today) < 18;

export const documentUploadInput = z.object({
  typeId: z.uuid('Choose the kind of document'),
  personId: optionalId.default(null),
  /** The document this one replaces. */
  replacesId: optionalId.default(null),
  expiresOn: optionalDate.default(null),
  fileName: z.string().trim().min(1).max(200),
});
export const documentDecisionInput = z
  .object({ decision: z.enum(['verified', 'rejected']), reason: text(500) })
  .refine((d) => d.decision === 'verified' || d.reason, { path: ['reason'], error: 'Say why, so they can fix it' });

export const MAX_FILE_BYTES = 10 * 1024 * 1024;
export const FILE_TYPES = ['application/pdf', 'image/jpeg', 'image/png'] as const;

export interface PersonRef {
  id: string;
  name: string;
}
export interface DirectoryEntry extends PersonRef {
  jobTitle: string | null;
  department: string | null;
  branch: string | null;
  workEmail: string | null;
  workPhone: string | null;
  hasPhoto: boolean;
}
export interface OrgChartNode extends PersonRef {
  jobTitle: string | null;
  department: string | null;
  hasPhoto: boolean;
  /** How many people report to them directly. */
  reports: number;
}
export interface EmployeeRow extends PersonRef {
  staffNumber: string;
  status: EmployeeStatus;
  employmentType: EmploymentType;
  jobTitle: string | null;
  department: string | null;
  branch: string | null;
  startDate: string;
}
export interface EmployeeView extends PersonRef {
  isMe: boolean;
  canEdit: boolean;
  /** Has a login, and which one. */
  userId: string | null;
  staffNumber: string;
  legalName: string;
  preferredName: string | null;
  dateOfBirth: string | null;
  sex: (typeof SEXES)[number] | null;
  nationality: string | null;
  hasPhoto: boolean;
  workEmail: string | null;
  workPhone: string | null;
  personalEmail: string | null;
  phone: string | null;
  address: string | null;
  /** Last three characters only. Missing for people who may not see them. */
  sensitive: Record<SensitiveField, string | null> | null;
  status: EmployeeStatus;
  branch: PersonRef | null;
  department: PersonRef | null;
  jobTitle: PersonRef | null;
  manager: PersonRef | null;
  workScheduleId: string | null;
  employmentType: EmploymentType;
  startDate: string;
  probationEnd: string | null;
  contractEnd: string | null;
  leavingReason: (typeof LEAVING_REASONS)[number] | null;
  noticeDate: string | null;
  lastDay: string | null;
  leavingNotes: string | null;
  /** How many people report to them directly. */
  reports: number;
}
export type JobFieldName = 'status' | 'branch' | 'department' | 'job_title' | 'manager';
export interface JobHistoryEntry {
  id: string;
  field: JobFieldName;
  effectiveDate: string;
  from: string | null;
  to: string | null;
  reason: string | null;
  changedBy: string | null;
  changedAt: string;
}
/** Someone's job on one date. Values are names. */
export type JobOnDate = Record<JobFieldName, string | null>;

export interface EmergencyContactView extends PersonRef {
  relationship: string;
  phone: string;
}
export interface RelatedPersonView extends PersonRef {
  relationship: string;
  dateOfBirth: string | null;
  phone: string | null;
  isNextOfKin: boolean;
  isDependant: boolean;
}
export interface BeneficiaryVersionView {
  id: string;
  version: number;
  submittedAt: string;
  submittedBy: string;
  shares: {
    personId: string;
    name: string;
    relationship: string;
    share: number;
    guardianName: string | null;
    guardianPhone: string | null;
  }[];
}
export interface FamilyView {
  contacts: EmergencyContactView[];
  people: RelatedPersonView[];
  /** Newest first. */
  beneficiaries: BeneficiaryVersionView[];
}

export type DocumentState = 'pending' | 'verified' | 'rejected' | 'expired';
export interface DocumentView {
  id: string;
  type: PersonRef;
  person: PersonRef | null;
  version: number;
  state: DocumentState;
  expiresOn: string | null;
  rejectionReason: string | null;
  fileName: string;
  fileType: string;
  uploadedAt: string;
  uploadedBy: string;
  checkedBy: string | null;
  /** Replaced by a newer version. */
  replaced: boolean;
  canCheck: boolean;
}
export interface EmployeeDocuments {
  documents: DocumentView[];
  /** Kinds this person must provide, and whether a verified one in date exists. */
  required: { typeId: string; name: string; done: boolean }[];
}
export interface DocumentToCheck extends PersonRef {
  employee: PersonRef;
  uploadedAt: string;
  person: string | null;
}
export interface IncompleteEmployee extends PersonRef {
  /** Whole percent. */
  complete: number;
  missing: string[];
}

export const documentState = (
  doc: { status: 'pending' | 'verified' | 'rejected'; expiresOn: string | null },
  today: string,
): DocumentState => (doc.status === 'verified' && doc.expiresOn && doc.expiresOn < today ? 'expired' : doc.status);
