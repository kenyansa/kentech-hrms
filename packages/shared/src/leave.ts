import { z } from 'zod';
import { addDays, addMonths, dateOnly, optionalDate } from './dates.ts';
import { nameText, optionalId } from './organisation.ts';
import { EMPLOYMENT_TYPES, type PersonRef, reason, SEXES } from './people.ts';

export const LEAVE_UNITS = ['working_days', 'calendar_days', 'calendar_months'] as const;
export type LeaveUnit = (typeof LEAVE_UNITS)[number];
/** `per_event` is checked for each request, such as maternity. `no_balance` has no limit, such as unpaid. */
export const LEAVE_EARNED = ['monthly', 'yearly', 'manual', 'per_event', 'no_balance'] as const;
export type LeaveEarned = (typeof LEAVE_EARNED)[number];
export const CARRY_OVER = ['none', 'limited', 'unlimited'] as const;
export const HALF_DAYS = ['morning', 'afternoon'] as const;
export type HalfDay = (typeof HALF_DAYS)[number];
/** Which approval steps a kind of leave follows. */
export const LEAVE_APPROVALS = ['leave', 'leave_hr'] as const;
export type LeaveApproval = (typeof LEAVE_APPROVALS)[number];

/** The last day of leave given in months. */
export const monthsEnd = (startsOn: string, months: number) => addDays(addMonths(startsOn, months), -1);

/** Whether days are counted in a balance at all. */
export const hasBalance = (earned: LeaveEarned) => earned !== 'per_event' && earned !== 'no_balance';

/** "1 day", "2.5 days", "3 months". */
export const formatDays = (count: number, word = 'day') => `${count} ${word}${count === 1 ? '' : 's'}`;

/** Days travel as numbers with at most two decimals, such as 1.75. */
const twoDecimals = (value: number) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-6;
const days = z.number('Enter a number').min(0, 'Enter 0 or more').max(366).refine(twoDecimals, 'Use at most two decimals');
const whole = (max: number) => z.number('Enter a whole number').int('Enter a whole number').min(0).max(max);

export const payBand = z.object({
  /** Null for all the days after the bands before it. */
  days: days.nullable(),
  percent: whole(100),
});
export type PayBand = z.infer<typeof payBand>;

const rules = z.object({
  /** A year, or for each event. A number of months when the unit is calendar months. */
  days,
  unit: z.enum(LEAVE_UNITS),
  earned: z.enum(LEAVE_EARNED),
  joiners: z.enum(['share', 'full']),
  payBands: z.array(payBand).min(1).max(4),
  minServiceMonths: whole(120),
  sex: z.union([z.literal('').transform(() => null), z.enum(SEXES)]).nullable(),
  carryOver: z.enum(CARRY_OVER),
  carryMax: days.nullable(),
  /** How long carried days last after the year ends. Null means they do not expire. */
  carryMonths: whole(60).nullable(),
  overdraw: days,
  halfDays: z.boolean(),
  noticeDays: whole(365),
  /** A document is needed for leave longer than this. 0 is always, null is never. */
  documentAfter: whole(366).nullable(),
  approval: z.enum(LEAVE_APPROVALS),
});
export type LeaveRules = z.infer<typeof rules>;

export const leavePolicyInput = rules
  .extend({
    branchId: optionalId,
    departmentId: optionalId,
    employmentType: z.union([z.literal('').transform(() => null), z.enum(EMPLOYMENT_TYPES)]).nullable(),
    /** When several policies cover someone, the highest wins. */
    priority: whole(100),
    startsOn: dateOnly,
    /** Needed when the policy gives less than the law. */
    legalReason: z.string().trim().max(500),
  })
  .refine((p) => p.unit !== 'calendar_months' || p.earned === 'per_event', {
    path: ['unit'],
    error: 'Months work only for leave given for each event',
  })
  .refine((p) => p.unit !== 'calendar_months' || Number.isInteger(p.days), { path: ['days'], error: 'Use whole months' })
  .refine((p) => p.carryOver !== 'limited' || p.carryMax !== null, { path: ['carryMax'], error: 'Enter the most days' })
  .refine((p) => p.payBands.every((b, i) => (b.days === null) === (i === p.payBands.length - 1)), {
    path: ['payBands'],
    error: 'Only the last pay band covers the remaining days',
  });
export type LeavePolicyInput = z.infer<typeof leavePolicyInput>;

/** Ends a policy, so that from this day the next one down applies. */
export const leavePolicyEndInput = z.object({ startsOn: dateOnly });

export const leaveTypeInput = z.object({ name: nameText, isActive: z.boolean() });
export const leaveSettingsInput = z.object({ yearStartMonth: z.number().int().min(1).max(12) });

export const LEAVE_LAWS = ['annual', 'sick', 'maternity', 'paternity', 'pre_adoptive'] as const;
export type LeaveLaw = (typeof LEAVE_LAWS)[number];

/**
 * What a policy gives below the Employment Act 2007, sections 28 to 30, as a list of short
 * sentences. Empty when it is at or above it.
 */
export function belowTheLaw(law: LeaveLaw | null, p: LeaveRules): string[] {
  const problems: string[] = [];
  const need = (fine: boolean, text: string) => {
    if (!fine) problems.push(text);
  };
  /** Days at or above a rate of pay. */
  const paid = (percent: number) =>
    p.payBands.reduce((sum, b) => sum + (b.percent >= percent ? (b.days ?? Infinity) : 0), 0);
  const fullPay = p.payBands.every((b) => b.percent === 100);
  if (law === 'annual') {
    need(p.unit === 'working_days' && p.days >= 21, 'Annual leave is at least 21 working days a year.');
    need(fullPay, 'Annual leave is at full pay.');
    need(p.minServiceMonths <= 12, 'Annual leave is due after at most 12 months.');
    need(
      p.carryOver === 'unlimited' && (p.carryMonths === null || p.carryMonths >= 18),
      'Unused annual leave can be taken for 18 months after the year ends.',
    );
  }
  if (law === 'sick') {
    need(p.days >= 14 && paid(100) >= 7 && paid(50) >= 14, 'Sick leave is at least 7 days at full pay, then 7 at half pay.');
    need(p.minServiceMonths <= 2, 'Sick leave is due after 2 months of service.');
  }
  if (law === 'maternity') {
    need((p.unit === 'calendar_months' ? p.days : p.days / 31) >= 3, 'Maternity leave is at least 3 months.');
    need(fullPay, 'Maternity leave is at full pay.');
    need(p.noticeDays <= 7, 'Maternity leave needs at most 7 days’ notice.');
  }
  if (law === 'paternity') {
    need(p.unit === 'calendar_months' ? p.days >= 1 : p.days >= 14, 'Paternity leave is at least 2 weeks.');
    need(fullPay, 'Paternity leave is at full pay.');
  }
  if (law === 'pre_adoptive') {
    need((p.unit === 'calendar_months' ? p.days : p.days / 31) >= 1, 'Pre-adoptive leave is at least 1 month.');
    need(fullPay, 'Pre-adoptive leave is at full pay.');
  }
  return problems;
}

const FULL_PAY: PayBand[] = [{ days: null, percent: 100 }];
const base: LeaveRules = {
  days: 0,
  unit: 'working_days',
  earned: 'yearly',
  joiners: 'full',
  payBands: FULL_PAY,
  minServiceMonths: 0,
  sex: null,
  carryOver: 'none',
  carryMax: null,
  carryMonths: null,
  overdraw: 0,
  halfDays: false,
  noticeDays: 0,
  documentAfter: null,
  approval: 'leave',
};

/** Given to every new company, which can change them. */
export const STARTING_LEAVE: { name: string; law: LeaveLaw | null; isActive: boolean; rules: LeaveRules }[] = [
  {
    name: 'Annual leave',
    law: 'annual',
    isActive: true,
    rules: { ...base, days: 21, earned: 'monthly', joiners: 'share', carryOver: 'unlimited', carryMonths: 18, halfDays: true },
  },
  {
    name: 'Sick leave',
    law: 'sick',
    isActive: true,
    rules: {
      ...base,
      days: 14,
      payBands: [
        { days: 7, percent: 100 },
        { days: null, percent: 50 },
      ],
      minServiceMonths: 2,
      documentAfter: 0,
    },
  },
  {
    name: 'Maternity leave',
    law: 'maternity',
    isActive: true,
    rules: { ...base, days: 3, unit: 'calendar_months', earned: 'per_event', sex: 'female', noticeDays: 7 },
  },
  {
    name: 'Paternity leave',
    law: 'paternity',
    isActive: true,
    rules: { ...base, days: 14, unit: 'calendar_days', earned: 'per_event', sex: 'male' },
  },
  {
    name: 'Pre-adoptive leave',
    law: 'pre_adoptive',
    isActive: true,
    rules: { ...base, days: 1, unit: 'calendar_months', earned: 'per_event', noticeDays: 14, documentAfter: 0 },
  },
  { name: 'Compassionate leave', law: null, isActive: true, rules: { ...base, days: 5 } },
  { name: 'Study leave', law: null, isActive: false, rules: { ...base, days: 0, earned: 'manual' } },
  {
    name: 'Unpaid leave',
    law: null,
    isActive: true,
    rules: { ...base, earned: 'no_balance', payBands: [{ days: null, percent: 0 }], approval: 'leave_hr' },
  },
];

const half = z.union([z.literal('').transform(() => null), z.enum(HALF_DAYS)]).nullable();
type Check<T> = [(value: T) => boolean, { path: string[]; error: string }];
const datesInOrder: Check<{ startsOn: string; endsOn: string }> = [
  (r) => r.endsOn >= r.startsOn,
  { path: ['endsOn'], error: 'The last day cannot be before the first' },
];
const oneDay: Check<{ startsOn: string; endsOn: string; half: HalfDay | null }> = [
  (r) => r.half === null || r.startsOn === r.endsOn,
  { path: ['half'], error: 'A half day is for one day only' },
];
const dates = { typeId: z.uuid('Choose a kind of leave'), startsOn: dateOnly, endsOn: dateOnly, half };

export const leaveQuoteInput = z
  .object({ ...dates, half: half.default(null), requestId: z.uuid().optional() })
  .refine(...datesInOrder)
  .refine(...oneDay);
export const leaveRequestInput = z
  .object({ ...dates, note: z.string().trim().max(500, 'Use at most 500 characters'), fileId: optionalId })
  .refine(...datesInOrder)
  .refine(...oneDay);
export type LeaveRequestInput = z.infer<typeof leaveRequestInput>;
export const leaveFileInput = z.object({ fileName: z.string().trim().min(1).max(200) });
/** Leave that HR writes down for someone, such as a sick day reported by phone. */
export const leaveRecordInput = z
  .object({ ...dates, reason })
  .refine(...datesInOrder)
  .refine(...oneDay);
export const leaveShortenInput = z.object({ endsOn: dateOnly, reason });
export const leaveCancelInput = z.object({ reason: z.string().trim().max(500) });

const signedDays = z
  .number('Enter a number')
  .min(-366)
  .max(366)
  .refine(twoDecimals, 'Use at most two decimals');
const afterStart: Check<{ date: string; expiresOn: string | null }> = [
  (g) => !g.expiresOn || g.expiresOn >= g.date,
  { path: ['expiresOn'], error: 'The last day to use them cannot be before they are given' },
];
export const leaveAdjustmentInput = z
  .object({
    typeId: z.uuid('Choose a kind of leave'),
    /** `opening` is the whole balance on that day, for someone who already worked here. */
    kind: z.enum(['adjustment', 'opening']),
    days: signedDays,
    date: dateOnly,
    expiresOn: optionalDate,
    reason,
  })
  .refine((a) => a.kind === 'opening' || a.days !== 0, { path: ['days'], error: 'Enter a number other than 0' })
  .refine(...afterStart);
export type LeaveAdjustmentInput = z.infer<typeof leaveAdjustmentInput>;

const grant = {
  typeId: z.uuid('Choose a kind of leave'),
  days: signedDays.refine((v) => v > 0, 'Enter more than 0'),
  date: dateOnly,
  expiresOn: optionalDate,
  reason,
};
export const leaveGrantPreviewInput = z
  .object({
    ...grant,
    branchId: optionalId,
    departmentId: optionalId,
    employmentType: z.union([z.literal('').transform(() => null), z.enum(EMPLOYMENT_TYPES)]).nullable(),
  })
  .refine(...afterStart);
export const leaveGrantInput = z
  .object({ ...grant, employeeIds: z.array(z.uuid()).min(1, 'Choose at least one person').max(5000) })
  .refine(...afterStart);

export type LeaveState = 'pending' | 'approved' | 'returned' | 'rejected' | 'withdrawn' | 'cancelled';
export type LedgerKind =
  | 'opening'
  | 'accrual'
  | 'grant'
  | 'carry_out'
  | 'carry_in'
  | 'taken'
  | 'returned'
  | 'expired'
  | 'adjustment';

export interface LeavePolicyView extends LeaveRules {
  id: string;
  seriesId: string;
  branchId: string | null;
  departmentId: string | null;
  employmentType: (typeof EMPLOYMENT_TYPES)[number] | null;
  priority: number;
  /** Null for the policy the company started with. */
  startsOn: string | null;
  legalReason: string | null;
}
export interface LeaveTypeView extends PersonRef {
  law: LeaveLaw | null;
  isActive: boolean;
  /** In force today, then any that start later. */
  policies: LeavePolicyView[];
}

export interface LeaveSetup {
  yearStartMonth: number;
  /** False once any leave has been recorded. */
  canChangeYear: boolean;
  types: LeaveTypeView[];
}

/** For filters and choices. */
export interface LeaveTypeRef extends PersonRef {
  /** Whether its days are counted in a balance for at least some people. */
  hasBalance: boolean;
}

export interface LeaveBalance {
  type: PersonRef;
  unit: LeaveUnit;
  earned: LeaveEarned;
  /** The days a year or an event. */
  entitlement: number;
  halfDays: boolean;
  noticeDays: number;
  documentAfter: number | null;
  /** The rest is null when this leave has no balance. */
  balance: number | null;
  /** Approved, but later than the date asked about. */
  booked: number;
  pending: number;
  available: number | null;
  /** Days carried over and not yet used, and when the first of them expire. */
  carried: number;
  expiresOn: string | null;
  takenThisYear: number;
}
export interface LeaveQuote {
  days: number;
  byYear: { year: string; days: number }[];
  before: number | null;
  after: number | null;
  pay: { percent: number; days: number }[];
  needsDocument: boolean;
  /** Why it cannot be sent, if it cannot. */
  problem: string | null;
  /** Others in the team who are away then. */
  away: string[];
  approvers: string[];
}
export interface LeaveRequestRow {
  id: string;
  employee: PersonRef;
  type: PersonRef;
  startsOn: string;
  endsOn: string;
  half: HalfDay | null;
  days: number;
  unit: LeaveUnit;
  state: LeaveState;
  createdAt: string;
}
export interface LeaveRequestView extends LeaveRequestRow {
  isMine: boolean;
  note: string | null;
  hasDocument: boolean;
  canOpenDocument: boolean;
  /** The request in the approval system. Missing when HR wrote the leave down. */
  approvalId: string | null;
  approvalComment: string | null;
  byYear: { year: string; days: number }[];
  pay: { percent: number; days: number }[];
  canCancel: boolean;
  canShorten: boolean;
}
export interface LedgerRow {
  id: string;
  date: string;
  kind: LedgerKind;
  days: number;
  /** The balance after it. */
  balance: number;
  expiresOn: string | null;
  reason: string | null;
  by: string | null;
}
export interface AwayEntry {
  id: string;
  employee: PersonRef;
  startsOn: string;
  endsOn: string;
  half: HalfDay | null;
  /** Only for people who may read this person's leave. */
  type: string | null;
}
export interface LeaveBalanceRow extends PersonRef {
  balance: number;
  booked: number;
  pending: number;
  available: number;
}
export interface GrantPreviewRow extends PersonRef {
  before: number;
  after: number;
}
export interface GrantBatchView {
  id: string;
  type: string;
  days: number;
  date: string;
  expiresOn: string | null;
  reason: string;
  people: number;
  by: string;
  createdAt: string;
  reversedAt: string | null;
}
