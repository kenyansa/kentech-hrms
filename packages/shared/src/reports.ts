import { z } from 'zod';
import { addDays, addMonths, dateOnly } from './dates.ts';
import { EMPLOYEE_STATUSES, EMPLOYMENT_TYPES, type PersonRef } from './people.ts';

export const DATASETS = [
  'employees',
  'departments',
  'branches',
  'documents',
  'document_checks',
  'leave_requests',
  'leave_balances',
  'leave_ledger',
  'claims',
  'claim_lines',
  'payments',
  'pay_inputs',
  'audit',
] as const;
export type Dataset = (typeof DATASETS)[number];

// ---- Periods ----

export const PERIODS = [
  'today',
  'this_week',
  'this_month',
  'last_month',
  'this_year',
  'last_year',
  'next_30_days',
  'next_60_days',
  'any',
  'custom',
] as const;
export type PeriodName = (typeof PERIODS)[number];
export const PERIOD_LABELS: Record<PeriodName, string> = {
  today: 'Today',
  this_week: 'This week',
  this_month: 'This month',
  last_month: 'Last month',
  this_year: 'This year',
  last_year: 'Last year',
  next_30_days: 'The next 30 days',
  next_60_days: 'The next 60 days',
  any: 'Any time',
  custom: 'Choose dates',
};

const period = z
  .discriminatedUnion('name', [
    z.object({ name: z.literal('custom'), from: dateOnly, to: dateOnly }),
    z.object({ name: z.enum(PERIODS).exclude(['custom']) }),
  ])
  .refine((p) => p.name !== 'custom' || p.from <= p.to, { path: ['to'], error: 'Choose a day after the first one' });
export type Period = z.infer<typeof period>;

/** The first and last day. Null where there is no end. Worked out again at each run. */
export function periodDates(p: Period, today: string): { from: string | null; to: string | null } {
  const month = `${today.slice(0, 7)}-01`;
  const year = Number(today.slice(0, 4));
  switch (p.name) {
    case 'custom':
      return { from: p.from, to: p.to };
    case 'today':
      return { from: today, to: today };
    case 'this_week': {
      const monday = addDays(today, 1 - (new Date(`${today}T00:00:00Z`).getUTCDay() || 7));
      return { from: monday, to: addDays(monday, 6) };
    }
    case 'this_month':
      return { from: month, to: addDays(addMonths(month, 1), -1) };
    case 'last_month':
      return { from: addMonths(month, -1), to: addDays(month, -1) };
    case 'this_year':
      return { from: `${year}-01-01`, to: `${year}-12-31` };
    case 'last_year':
      return { from: `${year - 1}-01-01`, to: `${year - 1}-12-31` };
    case 'next_30_days':
      return { from: today, to: addDays(today, 30) };
    case 'next_60_days':
      return { from: today, to: addDays(today, 60) };
    case 'any':
      return { from: null, to: null };
  }
}

// ---- What a report is ----

export const CONDITIONS = ['is', 'contains', 'at_least', 'at_most', 'empty', 'not_empty'] as const;
export type ConditionKind = (typeof CONDITIONS)[number];
export const CONDITION_LABELS: Record<ConditionKind, string> = {
  is: 'is',
  contains: 'contains',
  at_least: 'is at least',
  at_most: 'is at most',
  empty: 'is empty',
  not_empty: 'is not empty',
};

const field = z.string().max(60);
const ids = z.array(z.uuid()).max(100);

export const REPORT_STATUSES = [...EMPLOYEE_STATUSES, 'on_leave'] as const;

export const reportFilters = z.object({
  departmentIds: ids,
  branchIds: ids,
  jobTitleIds: ids,
  managerIds: ids,
  statuses: z.array(z.enum(REPORT_STATUSES)),
  employmentTypes: z.array(z.enum(EMPLOYMENT_TYPES)),
});
export type ReportFilters = z.infer<typeof reportFilters>;
export const NO_FILTERS: ReportFilters = {
  departmentIds: [],
  branchIds: [],
  jobTitleIds: [],
  managerIds: [],
  statuses: [],
  employmentTypes: [],
};

/** Every report, standard or custom. The dataset and fields are checked against a list in the API. */
export const reportDefinition = z.object({
  dataset: z.enum(DATASETS),
  columns: z.array(field).min(1, 'Choose at least one column').max(30, 'Choose at most 30 columns'),
  /** The date the period applies to. Null uses the period in the way that suits the dataset. */
  dateField: field.nullable().default(null),
  period,
  filters: reportFilters,
  conditions: z
    .array(z.object({ field, kind: z.enum(CONDITIONS), value: z.string().trim().max(200).default('') }))
    .max(20)
    .default([]),
  groupBy: field.nullable().default(null),
  /** Only the totals of each group, without the rows. */
  summary: z.boolean().default(false),
  sort: z.object({ field, down: z.boolean() }).nullable().default(null),
});
export type ReportDefinition = z.infer<typeof reportDefinition>;

/** Which report, and what the person changed on screen before running it. */
export const reportSource = z.object({
  report: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('standard'), key: z.string().max(60) }),
    z.object({ kind: z.literal('saved'), id: z.uuid() }),
    z.object({
      kind: z.literal('custom'),
      name: z.string().trim().max(120).default(''),
      definition: reportDefinition,
    }),
  ]),
  period: period.optional(),
  /** Only the ones to change. An empty list takes that filter away. */
  filters: reportFilters.partial().optional(),
});
export type ReportSource = z.infer<typeof reportSource>;

export const reportRunInput = reportSource.extend({
  page: z.number().int().min(1).max(100_000).default(1),
  pageSize: z.number().int().min(1).max(100).default(50),
});

export const REPORT_FORMATS = ['xlsx', 'pdf'] as const;
export type ReportFormat = (typeof REPORT_FORMATS)[number];
export const reportExportInput = reportSource.extend({ format: z.enum(REPORT_FORMATS) });
/** Larger ones are made in the background. PDFs stop here. */
export const LARGE_REPORT = 5000;

export const savedReportInput = z.object({
  name: z.string().trim().min(1, 'This is required').max(120, 'Use at most 120 characters'),
  definition: reportDefinition,
  /** Roles whose people can run it. Each sees only what they may see anyway. */
  roleIds: z.array(z.uuid()).max(50),
});
export type SavedReportInput = z.infer<typeof savedReportInput>;

// ---- What comes back ----

/** Money is in cents, days and percentages in hundredths, and dates are "2026-12-24". */
export const FIELD_TYPES = ['text', 'date', 'time', 'money', 'days', 'number', 'percent'] as const;
export type FieldType = (typeof FIELD_TYPES)[number];
export type Cell = string | number | null;

export interface ReportColumn {
  key: string;
  label: string;
  type: FieldType;
}
export interface ReportField extends ReportColumn {
  /** Private details, shown in part on screen and in full in a file. */
  secret: boolean;
  /** What it can be, if that is a short list. */
  choices: string[] | null;
}
export interface DatasetInfo {
  key: Dataset;
  label: string;
  fields: ReportField[];
  /** What the period means when no date is chosen. Null if a date has to be chosen. */
  undated: string | null;
  /** Whether it is about people, so that the usual filters apply. */
  ofPeople: boolean;
}
/** For the report builder. */
export interface BuilderSetup {
  datasets: DatasetInfo[];
  /** To share with. */
  roles: PersonRef[];
}
export interface ReportGroup {
  name: string;
  count: number;
  totals: Cell[];
}
export interface ReportResult {
  name: string;
  /** With what the person changed. */
  definition: ReportDefinition;
  columns: ReportColumn[];
  rows: { group: number | null; cells: Cell[] }[];
  groups: ReportGroup[];
  /** One for each column, with null where adding up makes no sense. */
  totals: Cell[];
  total: number;
  page: number;
  pageSize: number;
  /** Everything that narrows the report, in words. The same lines are in the files. */
  notes: { label: string; value: string }[];
  /** Columns left out because this person may not see them. */
  hidden: string[];
  currency: string;
}
export interface StandardReport {
  key: string;
  group: string;
  name: string;
  about: string;
}
export interface SavedReportRow {
  id: string;
  name: string;
  owner: string;
  isMine: boolean;
  /** Only told to its owner. */
  roleIds: string[];
  /** Null if this person may not see the data at all. */
  dataset: Dataset | null;
}
export interface ReportLibrary {
  standard: StandardReport[];
  saved: SavedReportRow[];
}
export interface ReportExport {
  id: string;
  name: string;
  format: ReportFormat;
  state: 'waiting' | 'ready' | 'failed' | 'deleted';
  rows: number | null;
  createdAt: string;
}

const plain = new Intl.NumberFormat('en-KE', { maximumFractionDigits: 2 });
const cents = new Intl.NumberFormat('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const oneDecimal = new Intl.NumberFormat('en-KE', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

/** A cell as text, the same on screen and in a PDF. */
export function cellText(cell: Cell, type: FieldType) {
  if (cell === null) return '';
  if (typeof cell === 'string') {
    if (type === 'date') return day.format(new Date(`${cell}T00:00:00Z`));
    if (type === 'time') return `${day.format(new Date(`${cell.slice(0, 10)}T00:00:00Z`))}, ${cell.slice(11)}`;
    return cell;
  }
  if (type === 'money') return cents.format(cell / 100);
  if (type === 'days') return plain.format(cell / 100);
  if (type === 'percent') return `${oneDecimal.format(cell / 100)}%`;
  return plain.format(cell);
}
