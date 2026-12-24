import { z } from 'zod';
import { addDays, dateOnly } from './dates.ts';
import { amountInput, amountOrZeroInput, formatMoney, optionalAmountInput } from './money.ts';
import { nameText } from './organisation.ts';
import { type PersonRef, reason } from './people.ts';

export const CLAIM_STATES = ['draft', 'submitted', 'returned', 'rejected', 'withdrawn', 'approved', 'paid'] as const;
export type ClaimState = (typeof CLAIM_STATES)[number];

/** What approvers should look at. None of them blocks a claim. */
export const CLAIM_FLAGS = ['over_limit', 'no_receipt', 'duplicate', 'old'] as const;
export type ClaimFlag = (typeof CLAIM_FLAGS)[number];

export const PAYMENT_METHODS = ['mpesa', 'bank', 'cash'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

const limit = optionalAmountInput.refine((amount) => amount !== 0, 'Enter an amount above zero, or nothing');
export const categoryInput = z.object({
  name: nameText,
  lineLimit: limit,
  dayLimit: limit,
  monthLimit: limit,
  /** A receipt is needed above this. Zero means always; empty means never. */
  receiptAbove: optionalAmountInput,
});
export type CategoryInput = z.infer<typeof categoryInput>;

export const claimSettingsInput = z.object({
  maxAgeDays: z.coerce.number('Enter a number of days').int().min(1).max(3650),
});

/** Given to every new company, which can change them. */
export const STARTING_CATEGORIES: CategoryInput[] = [
  'Fare and taxi',
  'Fuel',
  'Parking',
  'Meals',
  'Accommodation',
  'Airtime and data',
  'Office supplies',
  'Client entertainment',
  'Other',
].map((name) => ({
  name,
  lineLimit: null,
  dayLimit: null,
  monthLimit: null,
  // Matatu and boda fares rarely come with a receipt.
  receiptAbove: name === 'Fare and taxi' ? 100_000 : 0,
}));

const text = (max: number) => z.string().trim().max(max, `Use at most ${max} characters`);

export const claimInput = z.object({
  title: nameText,
  purpose: text(500).min(3, 'Say what it was for'),
  client: text(120).transform((v) => v || null).nullable(),
});
export type ClaimInput = z.infer<typeof claimInput>;

export const claimLineInput = z.object({
  date: dateOnly,
  categoryId: z.uuid('Choose a category'),
  amount: amountInput,
  description: text(200).min(1, 'Say what this was'),
  /** From uploading the receipt first. */
  fileId: z.uuid().nullable(),
  /** Why there is no receipt. */
  noReceipt: text(300).transform((v) => v || null).nullable(),
});
export type ClaimLineInput = z.infer<typeof claimLineInput>;

/** An approver for the whole company allows less than was claimed. */
export const claimCutsInput = z
  .array(z.object({ lineId: z.uuid(), amount: amountOrZeroInput, reason }))
  .max(200)
  .default([]);
export type ClaimCuts = z.infer<typeof claimCutsInput>;

export const paymentBatchInput = z.object({ claimIds: z.array(z.uuid()).min(1, 'Choose at least one claim').max(500) });

export const paymentRecordInput = z.object({
  method: z.enum(PAYMENT_METHODS, 'Choose how it was paid'),
  /** The M-Pesa or bank reference, or the voucher number for cash. Spaces and case do not matter. */
  reference: z
    .string()
    .transform((v) => v.replace(/\s+/g, '').toUpperCase())
    .pipe(z.string().min(3, 'Enter the reference').max(60)),
  paidOn: dateOnly,
});
export const paymentReverseInput = z.object({ reason });

// ---- Limits, as plain functions ----

export interface LineToCheck {
  id: string;
  categoryId: string;
  date: string;
  amount: number;
  hasReceipt: boolean;
  /** The receipt is the same file as one on another claim. */
  receiptUsed: boolean;
}
export type Limits = Pick<CategoryInput, 'lineLimit' | 'dayLimit' | 'monthLimit' | 'receiptAbove'>;

export const needsReceipt = ({ receiptAbove }: Pick<Limits, 'receiptAbove'>, amount: number) =>
  receiptAbove !== null && amount > receiptAbove;

/**
 * What to point out on each line. `earlier` is what the same person already claimed elsewhere, so
 * that splitting an expense over several lines or claims does not get round a limit.
 */
export function flagLines(
  lines: LineToCheck[],
  limits: Map<string, Limits>,
  earlier: { categoryId: string; date: string; amount: number }[],
  { today, maxAgeDays }: { today: string; maxAgeDays: number },
): Map<string, ClaimFlag[]> {
  const result = new Map<string, ClaimFlag[]>();
  const before = [...earlier];
  for (const line of lines) {
    const rules = limits.get(line.categoryId)!;
    const same = before.filter((b) => b.categoryId === line.categoryId);
    const sum = (list: typeof same) => list.reduce((total, b) => total + b.amount, line.amount);
    const day = sum(same.filter((b) => b.date === line.date));
    const month = sum(same.filter((b) => b.date.slice(0, 7) === line.date.slice(0, 7)));
    const over = (amount: number, most: number | null) => most !== null && amount > most;
    const flags: ClaimFlag[] = [];
    if (over(line.amount, rules.lineLimit) || over(day, rules.dayLimit) || over(month, rules.monthLimit)) {
      flags.push('over_limit');
    }
    if (!line.hasReceipt && needsReceipt(rules, line.amount)) flags.push('no_receipt');
    if (line.receiptUsed || before.some((b) => b.date === line.date && b.amount === line.amount)) flags.push('duplicate');
    if (line.date < addDays(today, -maxAgeDays)) flags.push('old');
    result.set(line.id, flags);
    before.push(line);
  }
  return result;
}

/** "Up to KES 2,000.00 a day", for showing beside a category. */
export const limitText = (c: Limits, currency: string) =>
  [
    c.lineLimit !== null && `up to ${formatMoney(c.lineLimit, currency)} each`,
    c.dayLimit !== null && `up to ${formatMoney(c.dayLimit, currency)} a day`,
    c.monthLimit !== null && `up to ${formatMoney(c.monthLimit, currency)} a month`,
  ]
    .filter(Boolean)
    .join(', ');

/** What a line is worth now: what was claimed, or less if an approver cut it. */
export const allowed = (line: { amount: number; approvedAmount: number | null }) => line.approvedAmount ?? line.amount;
export const allowedTotal = (lines: Parameters<typeof allowed>[0][]) => lines.reduce((sum, l) => sum + allowed(l), 0);

/** What people call a batch. */
export const batchNumber = (id: string) => id.slice(0, 8).toUpperCase();

// ---- Views ----

export interface CategoryView extends PersonRef, Limits {}
export interface ClaimSetup {
  currency: string;
  maxAgeDays: number;
  categories: CategoryView[];
}
export interface ClaimRow {
  id: string;
  title: string;
  employee: PersonRef;
  state: ClaimState;
  /** Cents. */
  total: number;
  approvedTotal: number | null;
  submittedAt: string | null;
  createdAt: string;
  flagged: boolean;
}
export interface ClaimLineView {
  id: string;
  date: string;
  category: PersonRef;
  amount: number;
  approvedAmount: number | null;
  cutReason: string | null;
  description: string;
  fileId: string | null;
  fileType: string | null;
  noReceipt: string | null;
  flags: ClaimFlag[];
}
export interface ClaimView extends ClaimRow {
  currency: string;
  purpose: string;
  client: string | null;
  lines: ClaimLineView[];
  isMine: boolean;
  approvalId: string | null;
  /** Why it was sent back or rejected. */
  approvalComment: string | null;
  waitingFor: string[];
  payment: { method: PaymentMethod; reference: string; paidOn: string } | null;
  /** Whether this person may change the lines now. */
  canEdit: boolean;
  /** Whether this person may allow less on a line while approving. */
  canCut: boolean;
}
export interface PayableClaim extends ClaimRow {
  approvedTotal: number;
}
export interface BatchRow {
  id: string;
  createdAt: string;
  by: string;
  people: number;
  total: number;
  /** Payments still to record. */
  open: number;
}
export interface PaymentView {
  id: string;
  employee: PersonRef;
  amount: number;
  claims: PersonRef[];
  method: PaymentMethod | null;
  reference: string | null;
  paidOn: string | null;
  recordedBy: string | null;
  reversed: { by: string; at: string; reason: string } | null;
  /** Why this person cannot record it, if they cannot. */
  blocked: string | null;
}
export interface BatchView extends BatchRow {
  currency: string;
  payments: PaymentView[];
}
