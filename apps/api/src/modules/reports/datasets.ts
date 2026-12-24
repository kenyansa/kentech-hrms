import {
  allowed,
  batchNumber,
  type Cell,
  CLAIM_STATES,
  type ClaimFlag,
  CLAIM_FLAGS,
  type Dataset,
  type FieldType,
  type Permission,
  SENSITIVE_FIELDS,
  todayIn,
} from '@hrms/shared';
import {
  CLAIM,
  CLAIM_FLAG,
  DOCUMENT,
  EMPLOYMENT,
  LEAVE,
  LEAVE_UNIT,
  LEAVING,
  LEDGER,
  PAYMENT_METHOD,
  SENSITIVE,
  STATUS,
} from '@hrms/shared/labels';
import type { Prisma } from '../../generated/prisma/client.ts';
import { fromDate, fromDateOrNull, toDate } from '../../lib/dates.ts';
import type { Tx } from '../../lib/db.ts';
import { type LeavePerson, loadPeople } from '../leave/book.ts';
import { countDays, toHundredths, type WorkCalendar } from '../leave/rules.ts';
import { balancesOf, payFor } from '../leave/views.ts';
import { readSensitive } from '../people/details.ts';
import { type Movement, movements, type Run, type Staff, staffFor, statusText, turnover } from './staff.ts';

export interface Field<Row> {
  label: string;
  type: FieldType;
  value: (row: Row) => Cell;
  /** How to total it. Without this it has no total. */
  total?: 'sum' | ((rows: Row[]) => number | null);
  /** Left out for people without this permission. */
  needs?: Permission;
  /** Shown in part on screen. */
  secret?: boolean;
  /** Never attached to an email, such as a kind of leave, which can tell of an illness. */
  inside?: boolean;
  choices?: string[];
}

/** What reports can be made from. People choose from this list and never write a query. */
export interface DatasetSpec<Row> {
  label: string;
  /** Whose rows someone sees follows from this permission together with `report.run`. */
  permission: Permission;
  fields: Record<string, Field<Row>>;
  /** What the period means without a date field. Without this, one has to be chosen. */
  undated?: string;
  ofPeople?: boolean;
  /** The same, for everything in it. */
  inside?: boolean;
  load: (run: Run) => Promise<Row[]>;
}

const yes = (value: boolean) => (value ? 'Yes' : 'No');
const YES_NO = ['Yes', 'No'];
const words = (labels: Record<string, string | [string, unknown]>) => Object.values(labels).map((l) => (typeof l === 'string' ? l : l[0]));
const sum = (rows: { days: number }[]) => rows.reduce((total, row) => total + row.days, 0);
const latest = (a: string, b: string | null) => (b !== null && b > a ? b : a);
const earliest = (a: string, b: string | null) => (b !== null && b < a ? b : a);

/** Fields about the person, which every dataset about people starts with. */
const personal = <Row extends { who: Staff }>(): Record<string, Field<Row>> => ({
  staffNumber: { label: 'Staff number', type: 'text', value: (r) => r.who.e.staffNumber },
  employee: { label: 'Employee', type: 'text', value: (r) => r.who.name },
  department: { label: 'Department', type: 'text', value: (r) => r.who.department },
  branch: { label: 'Branch', type: 'text', value: (r) => r.who.branch },
  jobTitle: { label: 'Job title', type: 'text', value: (r) => r.who.jobTitle },
  manager: { label: 'Manager', type: 'text', value: (r) => r.who.manager },
  status: { label: 'Status', type: 'text', value: (r) => statusText(r.who), choices: [...words(STATUS), 'On leave'] },
  employmentType: { label: 'Employment type', type: 'text', value: (r) => EMPLOYMENT[r.who.e.employmentType], choices: words(EMPLOYMENT) },
});

/** Joins rows to the people a report is about, and drops the rest. */
const withStaff = <T extends { employeeId: string }>(rows: T[], staff: Map<string, Staff>) =>
  rows.flatMap((row) => {
    const who = staff.get(row.employeeId);
    return who ? [{ ...row, who }] : [];
  });

const list = <Row>(spec: DatasetSpec<Row>) => spec as unknown as DatasetSpec<unknown>;

// ---- People ----

interface EmployeeRow {
  who: Staff;
  on: string;
  beneficiaries: boolean;
}
/** The next birthday or work anniversary on or after a date. */
function nextTime(date: string, from: string) {
  const year = Number(from.slice(0, 4));
  // Someone born on 29 February has their day on the 28th in most years.
  const inYear = (y: number) =>
    date.slice(5) === '02-29' && new Date(Date.UTC(y, 1, 29)).getUTCMonth() !== 1 ? `${y}-02-28` : `${y}-${date.slice(5)}`;
  return inYear(year) >= from ? inYear(year) : inYear(year + 1);
}
const own = (value: (e: Staff['e']) => Cell) => (r: EmployeeRow) => (r.who.open ? value(r.who.e) : null);

const employees = list<EmployeeRow>({
  label: 'Employees',
  permission: 'employee.read',
  ofPeople: true,
  undated: 'Everyone who had started by the last day',
  fields: {
    ...personal<EmployeeRow>(),
    legalName: { label: 'Legal name', type: 'text', value: (r) => r.who.e.legalName },
    startDate: { label: 'Start date', type: 'date', value: (r) => fromDate(r.who.e.startDate) },
    probationEnd: { label: 'Probation ends', type: 'date', value: (r) => (r.who.status === 'probation' ? fromDateOrNull(r.who.e.probationEnd) : null) },
    contractEnd: { label: 'Contract ends', type: 'date', value: (r) => (r.who.status === 'exited' ? null : fromDateOrNull(r.who.e.contractEnd)) },
    lastDay: { label: 'Last day', type: 'date', value: (r) => fromDateOrNull(r.who.e.lastDay) },
    leavingReason: {
      label: 'Reason for leaving',
      type: 'text',
      value: (r) => (r.who.e.leavingReason ? LEAVING[r.who.e.leavingReason] : null),
      needs: 'employee.write',
      choices: words(LEAVING),
    },
    yearsWorked: {
      label: 'Years worked',
      type: 'number',
      value: (r) => {
        const end = earliest(r.on, fromDateOrNull(r.who.e.lastDay));
        const start = fromDate(r.who.e.startDate);
        const years = Number(end.slice(0, 4)) - Number(start.slice(0, 4)) - (end.slice(5) < start.slice(5) ? 1 : 0);
        return Math.max(0, years);
      },
    },
    anniversary: { label: 'Next work anniversary', type: 'date', value: (r) => nextTime(fromDate(r.who.e.startDate), r.on) },
    birthday: { label: 'Next birthday', type: 'date', value: (r) => (r.who.e.dateOfBirth ? nextTime(fromDate(r.who.e.dateOfBirth), r.on) : null) },
    workEmail: { label: 'Work email', type: 'text', value: (r) => r.who.e.workEmail },
    workPhone: { label: 'Work phone', type: 'text', value: (r) => r.who.e.workPhone },
    dateOfBirth: { label: 'Date of birth', type: 'date', needs: 'employee.read_sensitive', value: own((e) => fromDateOrNull(e.dateOfBirth)) },
    sex: { label: 'Sex', type: 'text', needs: 'employee.read_sensitive', value: own((e) => (e.sex ? { female: 'Female', male: 'Male' }[e.sex] : null)), choices: ['Female', 'Male'] },
    nationality: { label: 'Nationality', type: 'text', needs: 'employee.read_sensitive', value: own((e) => e.nationality) },
    personalEmail: { label: 'Personal email', type: 'text', needs: 'employee.read_sensitive', value: own((e) => e.personalEmail) },
    phone: { label: 'Personal phone', type: 'text', needs: 'employee.read_sensitive', value: own((e) => e.phone) },
    beneficiaries: { label: 'Beneficiaries recorded', type: 'text', needs: 'employee.read_sensitive', value: (r) => yes(r.beneficiaries), choices: YES_NO },
    ...Object.fromEntries(
      SENSITIVE_FIELDS.map((field): [string, Field<EmployeeRow>] => [
        field,
        { label: SENSITIVE[field], type: 'text', needs: 'employee.read_sensitive', secret: true, value: own((e) => readSensitive(e, field)) },
      ]),
    ),
  },
  async load(run) {
    const staff = await staffFor(run, 'employee.read');
    const recorded = new Set((await run.tx.beneficiaryVersion.findMany({ select: { employeeId: true } })).map((b) => b.employeeId));
    const { today } = run.me;
    return [...staff.values()]
      .filter((who) => run.definition.dateField !== null || run.on >= today || fromDate(who.e.startDate) <= run.on)
      .map((who) => ({ who, on: run.on, beneficiaries: recorded.has(who.e.id) }));
  },
});

const movementFields: Record<string, Field<Movement>> = {
  opening: { label: 'At the start', type: 'number', value: (r) => r.opening, total: 'sum' },
  joined: { label: 'Joined', type: 'number', value: (r) => r.joined, total: 'sum' },
  left: { label: 'Left', type: 'number', value: (r) => r.left, total: 'sum' },
  closing: { label: 'People at the end', type: 'number', value: (r) => r.closing, total: 'sum' },
  turnover: { label: 'Turnover', type: 'percent', value: (r) => turnover([r]), total: turnover },
};

const departments = list<Movement>({
  label: 'Departments',
  permission: 'employee.read',
  undated: 'From the first day to the last',
  fields: {
    department: { label: 'Department', type: 'text', value: (r) => r.name },
    ...movementFields,
    approved: { label: 'Approved headcount', type: 'number', value: (r) => r.approved, total: 'sum' },
    vacancies: { label: 'Vacancies', type: 'number', value: (r) => (r.approved === null ? null : Math.max(0, r.approved - r.closing)), total: 'sum' },
  },
  load: (run) => movements(run, 'department'),
});
const branches = list<Movement>({
  label: 'Branches',
  permission: 'employee.read',
  undated: 'From the first day to the last',
  fields: { branch: { label: 'Branch', type: 'text', value: (r) => r.name }, ...movementFields },
  load: (run) => movements(run, 'branch'),
});

// ---- Documents ----

/** Kinds only HR may see are left out for others. */
const typesFor = ({ me }: Run): Prisma.DocumentTypeWhereInput =>
  me.grants['document.verify'] ? {} : { visibility: 'employee_and_hr' };
type DocumentRow = Prisma.DocumentGetPayload<{ include: { type: true; person: true; checkedBy: true } }> & { who: Staff; today: string; timeZone: string };
const stateOf = (d: { status: 'pending' | 'verified' | 'rejected'; expiresOn: Date | null }, today: string) =>
  d.status === 'verified' && d.expiresOn && fromDate(d.expiresOn) < today ? 'expired' : d.status;

const documents = list<DocumentRow>({
  label: 'Documents',
  permission: 'document.read',
  ofPeople: true,
  fields: {
    ...personal<DocumentRow>(),
    type: { label: 'Document', type: 'text', value: (r) => r.type.name },
    person: { label: 'About', type: 'text', value: (r) => r.person?.name ?? null },
    state: { label: 'Document status', type: 'text', value: (r) => DOCUMENT[stateOf(r, r.today)][0], choices: words(DOCUMENT) },
    uploadedOn: { label: 'Uploaded', type: 'date', value: (r) => todayIn(r.timeZone, r.createdAt) },
    expiresOn: { label: 'Expires', type: 'date', value: (r) => fromDateOrNull(r.expiresOn) },
    checkedBy: { label: 'Checked by', type: 'text', value: (r) => r.checkedBy?.name ?? null },
  },
  async load(run) {
    const rows = await run.tx.document.findMany({
      where: { replacedAt: null, type: typesFor(run) },
      include: { type: true, person: true, checkedBy: true },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
    });
    const { today, company } = run.me;
    return withStaff(rows, await staffFor(run, 'document.read')).map((r) => ({ ...r, today, timeZone: company.timeZone }));
  },
});

interface CheckRow {
  who: Staff;
  type: string;
  state: string;
}
const documentChecks = list<CheckRow>({
  label: 'Required documents',
  permission: 'document.read',
  ofPeople: true,
  undated: 'As they are today',
  fields: {
    ...personal<CheckRow>(),
    type: { label: 'Document', type: 'text', value: (r) => r.type },
    state: { label: 'Document status', type: 'text', value: (r) => r.state, choices: ['Missing', ...words(DOCUMENT)] },
    done: { label: 'Complete', type: 'number', value: (r) => (r.state === DOCUMENT.verified[0] ? 1 : 0), total: 'sum' },
    share: {
      label: 'Share complete',
      type: 'percent',
      value: (r) => (r.state === DOCUMENT.verified[0] ? 10_000 : 0),
      total: (rows) => (rows.length === 0 ? null : Math.floor((10_000 * rows.filter((r) => r.state === DOCUMENT.verified[0]).length) / rows.length)),
    },
  },
  async load(run) {
    const types = await run.tx.documentType.findMany({
      where: { archivedAt: null, NOT: { requiredFor: { isEmpty: true } }, ...typesFor(run) },
      orderBy: { name: 'asc' },
    });
    const uploaded = await run.tx.document.findMany({ where: { replacedAt: null }, orderBy: { createdAt: 'asc' } });
    // The best one counts, as it does on the record.
    const rank = { verified: 3, pending: 2, expired: 1, rejected: 0 };
    const best = new Map<string, keyof typeof rank>();
    for (const d of uploaded) {
      const key = `${d.employeeId}:${d.typeId}`;
      const state = stateOf(d, run.me.today);
      const known = best.get(key);
      if (known === undefined || rank[state] >= rank[known]) best.set(key, state);
    }
    return [...(await staffFor(run, 'document.read')).values()].flatMap((who) =>
      types
        .filter((type) => type.requiredFor.includes(who.e.employmentType))
        .map((type) => {
          const state = best.get(`${who.e.id}:${type.id}`);
          return { who, type: type.name, state: state ? DOCUMENT[state][0] : 'Missing' };
        }),
    );
  },
});

// ---- Leave ----

/** The days off of each branch, for counting part of a leave. */
async function calendars(tx: Tx) {
  const holidays = await tx.holiday.findMany();
  const byBranch = new Map<string | null, Set<string>>();
  return ({ workDays, branchId }: Pick<LeavePerson, 'workDays' | 'branchId'>): WorkCalendar => {
    let days = byBranch.get(branchId);
    if (!days) {
      days = new Set(holidays.filter((h) => h.branchId === null || h.branchId === branchId).map((h) => fromDate(h.date)));
      byBranch.set(branchId, days);
    }
    return { workDays, holidays: days };
  };
}
const leaveMonth = async ({ tx, me }: Run) =>
  (await tx.company.findUniqueOrThrow({ where: { id: me.company.id } })).leaveYearStartMonth;

type LeaveRow = Prisma.LeaveRequestGetPayload<{ include: { type: true; policy: true } }> & { who: Staff; inPeriod: number; timeZone: string };
const leaveRequests = list<LeaveRow>({
  label: 'Leave requests',
  permission: 'leave.read',
  ofPeople: true,
  undated: 'Leave with any day in the period',
  fields: {
    ...personal<LeaveRow>(),
    type: { label: 'Kind of leave', type: 'text', inside: true, value: (r) => r.type.name },
    startsOn: { label: 'First day', type: 'date', value: (r) => fromDate(r.startsOn) },
    endsOn: { label: 'Last day', type: 'date', value: (r) => fromDate(r.endsOn) },
    days: { label: 'Days', type: 'days', value: (r) => r.days, total: 'sum' },
    inPeriod: { label: 'Days in the period', type: 'days', value: (r) => r.inPeriod, total: 'sum' },
    unit: { label: 'Counted in', type: 'text', value: (r) => LEAVE_UNIT[r.policy.unit], choices: words(LEAVE_UNIT) },
    state: { label: 'Decision', type: 'text', value: (r) => LEAVE[r.state][0], choices: words(LEAVE) },
    requestedOn: { label: 'Requested', type: 'date', value: (r) => todayIn(r.timeZone, r.createdAt) },
  },
  async load(run) {
    const { tx, me, from, to, definition } = run;
    const staff = await staffFor(run, 'leave.read');
    const rows = withStaff(
      await tx.leaveRequest.findMany({
        where:
          definition.dateField === null
            ? { ...(to && { startsOn: { lte: toDate(to) } }), ...(from && { endsOn: { gte: toDate(from) } }) }
            : {},
        include: { type: true, policy: true },
        orderBy: [{ startsOn: 'desc' }, { id: 'asc' }],
      }),
      staff,
    );
    const calendar = await calendars(tx);
    const month = await leaveMonth(run);
    const schedules = await tx.workSchedule.findMany();
    const usual = schedules.find((s) => s.isDefault)!;
    return rows.map((r) => {
      const [first, last] = [fromDate(r.startsOn), fromDate(r.endsOn)];
      const part = { startsOn: latest(first, from), endsOn: earliest(last, to), half: r.half };
      const { workDays } = schedules.find((s) => s.id === r.who.e.workScheduleId) ?? usual;
      const whole = part.startsOn === first && part.endsOn === last;
      const inPeriod =
        definition.dateField !== null || whole ? r.days : sum(countDays(part, r.policy.unit, calendar({ workDays, branchId: r.who.e.branchId }), month));
      return { ...r, inPeriod, timeZone: me.company.timeZone };
    });
  },
});

interface BalanceRow {
  who: Staff;
  type: string;
  entitlement: number;
  balance: number | null;
  booked: number;
  pending: number;
  available: number | null;
  taken: number;
}
const leaveBalances = list<BalanceRow>({
  label: 'Leave balances',
  permission: 'leave.read',
  ofPeople: true,
  undated: 'Balances on the last day of the period, or today',
  fields: {
    ...personal<BalanceRow>(),
    type: { label: 'Kind of leave', type: 'text', inside: true, value: (r) => r.type },
    entitlement: { label: 'Days a year', type: 'days', value: (r) => r.entitlement, total: 'sum' },
    taken: { label: 'Taken this leave year', type: 'days', value: (r) => r.taken, total: 'sum' },
    balance: { label: 'Balance', type: 'days', value: (r) => r.balance, total: 'sum' },
    booked: { label: 'Booked', type: 'days', value: (r) => r.booked, total: 'sum' },
    pending: { label: 'Waiting for approval', type: 'days', value: (r) => r.pending, total: 'sum' },
    available: { label: 'Available', type: 'days', value: (r) => r.available, total: 'sum' },
  },
  async load(run) {
    const { tx, me, on } = run;
    const staff = await staffFor(run, 'leave.read');
    const people = await loadPeople(tx, me.company.id, [...staff.keys()], me.today);
    const types = await tx.leaveType.findMany({ where: { isActive: true }, orderBy: [{ position: 'asc' }, { name: 'asc' }] });
    return [...staff].flatMap(([id, who]) =>
      balancesOf(people.get(id)!, types, on).map((b) => ({
        who,
        type: b.type.name,
        entitlement: toHundredths(b.entitlement),
        taken: toHundredths(b.takenThisYear),
        balance: b.balance === null ? null : toHundredths(b.balance),
        booked: toHundredths(b.booked),
        pending: toHundredths(b.pending),
        available: b.available === null ? null : toHundredths(b.available),
      })),
    );
  },
});

type LedgerEntryRow = Prisma.LeaveLedgerGetPayload<{ include: { type: true; createdBy: true } }> & { who: Staff };
const leaveLedger = list<LedgerEntryRow>({
  label: 'Leave ledger',
  permission: 'leave.read',
  ofPeople: true,
  fields: {
    ...personal<LedgerEntryRow>(),
    type: { label: 'Kind of leave', type: 'text', inside: true, value: (r) => r.type.name },
    date: { label: 'Date', type: 'date', value: (r) => fromDate(r.date) },
    kind: { label: 'Entry', type: 'text', value: (r) => LEDGER[r.kind], choices: words(LEDGER) },
    days: { label: 'Days', type: 'days', value: (r) => r.days, total: 'sum' },
    expiresOn: { label: 'Use by', type: 'date', value: (r) => fromDateOrNull(r.expiresOn) },
    by: { label: 'Added by', type: 'text', value: (r) => r.createdBy?.name ?? 'Automatic' },
  },
  async load(run) {
    const { from, to, definition, tx } = run;
    const within = definition.dateField === 'date' ? { ...(from && { gte: toDate(from) }), ...(to && { lte: toDate(to) }) } : {};
    const rows = await tx.leaveLedger.findMany({
      where: { date: within },
      include: { type: true, createdBy: true },
      orderBy: [{ date: 'desc' }, { createdAt: 'desc' }, { id: 'asc' }],
    });
    return withStaff(rows, await staffFor(run, 'leave.read'));
  },
});

// ---- Claims ----

const claimParts = { lines: { include: { category: true } }, payment: true } as const satisfies Prisma.ClaimInclude;
type ClaimLoaded = Prisma.ClaimGetPayload<{ include: typeof claimParts }>;
const flagText = (flags: string[]) =>
  CLAIM_FLAGS.filter((flag) => flags.includes(flag)).map((flag: ClaimFlag) => CLAIM_FLAG[flag]).join(', ') || null;
const paidOn = (c: ClaimLoaded) => (c.state === 'paid' ? fromDateOrNull(c.payment?.paidOn ?? null) : null);
const SENT_STATES = CLAIM_STATES.filter((state) => state !== 'draft').map((state) => CLAIM[state][0]);

async function claimsFor(run: Run) {
  const rows = await run.tx.claim.findMany({
    where: { state: { not: 'draft' } },
    include: claimParts,
    orderBy: [{ submittedAt: 'desc' }, { id: 'asc' }],
  });
  return withStaff(rows, await staffFor(run, 'claim.read')).map((r) => ({ ...r, timeZone: run.me.company.timeZone }));
}
type ClaimReportRow = Awaited<ReturnType<typeof claimsFor>>[number];

/** Shared by claims and their lines. */
const claimFields = <Row extends { who: Staff }>(claim: (row: Row) => ClaimReportRow): Record<string, Field<Row>> => ({
  ...personal<Row>(),
  title: { label: 'Claim', type: 'text', value: (r) => claim(r).title },
  client: { label: 'Client or project', type: 'text', value: (r) => claim(r).client },
  state: { label: 'Claim status', type: 'text', value: (r) => CLAIM[claim(r).state][0], choices: SENT_STATES },
  submittedOn: { label: 'Sent', type: 'date', value: (r) => todayIn(claim(r).timeZone, claim(r).submittedAt!) },
  approvedOn: { label: 'Approved', type: 'date', value: (r) => (claim(r).approvedAt ? todayIn(claim(r).timeZone, claim(r).approvedAt!) : null) },
  paidOn: { label: 'Paid on', type: 'date', value: (r) => paidOn(claim(r)) },
});
const claims = list<ClaimReportRow>({
  label: 'Claims',
  permission: 'claim.read',
  ofPeople: true,
  fields: {
    ...claimFields<ClaimReportRow>((r) => r),
    purpose: { label: 'What it was for', type: 'text', value: (r) => r.purpose },
    claimed: { label: 'Claimed', type: 'money', value: (r) => r.total, total: 'sum' },
    approved: { label: 'Approved amount', type: 'money', value: (r) => r.approvedTotal, total: 'sum' },
    reference: { label: 'Payment reference', type: 'text', value: (r) => (r.state === 'paid' ? (r.payment?.reference ?? null) : null) },
    flags: { label: 'To check', type: 'text', value: (r) => flagText(r.lines.flatMap((l) => l.flags)) },
  },
  load: claimsFor,
});

type LineRow = ClaimLoaded['lines'][number] & { who: Staff; claim: ClaimReportRow };
const claimLines = list<LineRow>({
  label: 'Claim lines',
  permission: 'claim.read',
  ofPeople: true,
  fields: {
    ...claimFields<LineRow>((r) => r.claim),
    date: { label: 'Date of expense', type: 'date', value: (r) => fromDate(r.date) },
    category: { label: 'Category', type: 'text', value: (r) => r.category.name },
    description: { label: 'Description', type: 'text', value: (r) => r.description },
    amount: { label: 'Claimed', type: 'money', value: (r) => r.amount, total: 'sum' },
    allowed: {
      label: 'Approved amount',
      type: 'money',
      value: (r) => (r.claim.state === 'approved' || r.claim.state === 'paid' ? allowed(r) : null),
      total: 'sum',
    },
    receipt: { label: 'Receipt', type: 'text', value: (r) => yes(r.fileId !== null), choices: YES_NO },
    flags: { label: 'To check', type: 'text', value: (r) => flagText(r.flags) },
  },
  async load(run) {
    return (await claimsFor(run)).flatMap((claim) => claim.lines.map((line) => ({ ...line, claim, who: claim.who })));
  },
});

type PaymentRow = Prisma.PaymentGetPayload<{ include: { claims: { include: { claim: true } }; recordedBy: true } }> & { who: Staff; timeZone: string };
const payments = list<PaymentRow>({
  label: 'Payments',
  permission: 'claim.read',
  ofPeople: true,
  fields: {
    ...personal<PaymentRow>(),
    claims: { label: 'Claims', type: 'text', value: (r) => r.claims.map((c) => c.claim.title).join(', ') },
    batch: { label: 'Batch', type: 'text', value: (r) => batchNumber(r.batchId) },
    // Apart, so that a total never counts money that was taken back.
    amount: { label: 'Amount', type: 'money', value: (r) => (r.reversedAt ? null : r.amount), total: 'sum' },
    reversed: { label: 'Reversed amount', type: 'money', value: (r) => (r.reversedAt ? r.amount : null), total: 'sum' },
    state: {
      label: 'Payment status',
      type: 'text',
      value: (r) => (r.reversedAt ? 'Reversed' : r.recordedAt ? 'Paid' : 'To pay'),
      choices: ['To pay', 'Paid', 'Reversed'],
    },
    createdOn: { label: 'Prepared', type: 'date', value: (r) => todayIn(r.timeZone, r.createdAt) },
    paidOn: { label: 'Paid on', type: 'date', value: (r) => fromDateOrNull(r.paidOn) },
    method: { label: 'Paid by', type: 'text', value: (r) => (r.method ? PAYMENT_METHOD[r.method] : null), choices: words(PAYMENT_METHOD) },
    reference: { label: 'Reference', type: 'text', value: (r) => r.reference },
    recordedBy: { label: 'Recorded by', type: 'text', value: (r) => r.recordedBy?.name ?? null },
    payTo: {
      label: 'Pay to',
      type: 'text',
      needs: 'employee.read_sensitive',
      secret: true,
      value: (r) => (r.who.open ? readSensitive(r.who.e, 'payment') : null),
    },
  },
  async load(run) {
    const rows = await run.tx.payment.findMany({
      include: { claims: { include: { claim: true } }, recordedBy: true },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
    });
    return withStaff(rows, await staffFor(run, 'claim.read')).map((r) => ({ ...r, timeZone: run.me.company.timeZone }));
  },
});

// ---- Payroll ----

interface PayRow {
  who: Staff;
  joined: string | null;
  left: string | null;
  unpaid: number;
  partPaid: number;
  deduct: number;
  claims: number;
}
const payInputs = list<PayRow>({
  label: 'Pay inputs',
  // Whoever runs payroll needs both leave and claims, though neither HR nor Finance reads both.
  permission: 'employee.read_sensitive',
  ofPeople: true,
  undated: 'What happened in the period',
  fields: {
    ...personal<PayRow>(),
    joined: { label: 'Joined', type: 'date', value: (r) => r.joined },
    left: { label: 'Left', type: 'date', value: (r) => r.left },
    unpaid: { label: 'Unpaid days', type: 'days', inside: true, value: (r) => r.unpaid, total: 'sum' },
    partPaid: { label: 'Half-pay days', type: 'days', inside: true, value: (r) => r.partPaid, total: 'sum' },
    deduct: { label: 'Days’ pay to take off', type: 'days', inside: true, value: (r) => r.deduct, total: 'sum' },
    claims: { label: 'Approved claims to pay', type: 'money', value: (r) => r.claims, total: 'sum' },
    payTo: { label: 'Pay to', type: 'text', secret: true, value: (r) => (r.who.open ? readSensitive(r.who.e, 'payment') : null) },
  },
  async load(run) {
    const { tx, me } = run;
    const from = run.from ?? '0001-01-01';
    const to = run.to ?? run.on;
    const staff = await staffFor(run, 'employee.read_sensitive');
    const people = await loadPeople(tx, me.company.id, [...staff.keys()], me.today);
    const calendar = await calendars(tx);
    const month = await leaveMonth(run);
    const due = await tx.claim.groupBy({ by: ['employeeId'], where: { state: 'approved' }, _sum: { approvedTotal: true } });
    const claimsDue = new Map(due.map((d) => [d.employeeId, d._sum.approvedTotal ?? 0]));
    const within = (date: string | null) => (date !== null && date >= from && date <= to ? date : null);

    return [...staff.values()].flatMap((who) => {
      const person = people.get(who.e.id)!;
      const byRate = new Map<number, number>();
      for (const [typeId, requests] of person.requests) {
        for (const r of requests) {
          const [first, last] = [fromDate(r.startsOn), fromDate(r.endsOn)];
          if (r.state !== 'approved' || last < from || first > to) continue;
          const policy = person.books.get(typeId)!.policies.find((p) => p.id === r.policyId)!;
          // Sick leave turns to half pay part of the way through, so what came before the period counts.
          const payUntil = (endsOn: string) =>
            endsOn < first
              ? []
              : payFor(person, typeId, r.policyId, countDays({ startsOn: first, endsOn, half: r.half }, policy.unit, calendar(person), month), r.id);
          const dayBefore = fromDate(new Date(toDate(latest(first, from)).getTime() - 86_400_000));
          for (const { percent, days } of payUntil(earliest(last, to))) byRate.set(percent, (byRate.get(percent) ?? 0) + toHundredths(days));
          for (const { percent, days } of payUntil(dayBefore)) byRate.set(percent, (byRate.get(percent) ?? 0) - toHundredths(days));
        }
      }
      const rates = [...byRate];
      const row = {
        who,
        joined: within(fromDate(who.e.startDate)),
        left: within(fromDateOrNull(who.e.lastDay)),
        unpaid: byRate.get(0) ?? 0,
        partPaid: rates.filter(([percent]) => percent > 0 && percent < 100).reduce((total, [, days]) => total + days, 0),
        deduct: Math.round(rates.reduce((total, [percent, days]) => total + (days * (100 - percent)) / 100, 0)),
        claims: claimsDue.get(who.e.id) ?? 0,
      };
      return row.joined || row.left || row.unpaid || row.partPaid || row.claims ? [row] : [];
    });
  },
});

// ---- Control ----

const AREAS: Record<string, string> = {
  company: 'Company',
  user: 'Users',
  role: 'Roles and access',
  employee: 'Employees',
  document: 'Documents',
  organisation: 'Settings',
  workflow: 'Approval steps',
  approval: 'Approvals',
  leave: 'Leave',
  claim: 'Claims',
  payment: 'Payments',
  report: 'Reports',
  schedule: 'Reports',
};
const VIEWED = 'Private data viewed';
const EXCEPTION = 'Exception';
/** Things an owner did alone, or that go round the usual steps. */
const EXCEPTIONS = ['user.two_factor_reset', 'user.recovery_code_used', 'payment.reversed', 'leave.grant_reversed', 'leave.recorded'];

type AuditRow = Prisma.AuditLogGetPayload<{ include: { actor: true } }> & { subject: string | null; at: string };
function areaOf({ action, entity, after }: AuditRow) {
  if (action.endsWith('_viewed') || action === 'report.exported' || action === 'report.sent') return VIEWED;
  const alone = typeof after === 'object' && after !== null && 'soleApprover' in after;
  if (alone || EXCEPTIONS.includes(action)) return EXCEPTION;
  if (action === 'user.roles_changed' || action === 'user.invited') return AREAS.role!;
  return AREAS[entity] ?? entity;
}
/** "leave.recorded" as "Leave: recorded". */
const actionText = (action: string) => {
  const [about = '', what = ''] = action.split('.');
  const text = `${about.replaceAll('_', ' ')}: ${what.replaceAll('_', ' ')}`;
  return text[0]!.toUpperCase() + text.slice(1);
};
const audit = list<AuditRow>({
  label: 'Audit log',
  permission: 'audit.read',
  inside: true,
  fields: {
    at: { label: 'When', type: 'time', value: (r) => r.at },
    who: { label: 'Who', type: 'text', value: (r) => r.actor?.name ?? 'Automatic' },
    action: { label: 'What', type: 'text', value: (r) => actionText(r.action) },
    area: { label: 'Area', type: 'text', value: areaOf, choices: [...new Set(Object.values(AREAS)), VIEWED, EXCEPTION] },
    subject: { label: 'About', type: 'text', value: (r) => r.subject },
    // Reasons are left out, because people write private things in them. The log itself has them.
    requestId: { label: 'Request number', type: 'text', value: (r) => r.requestId },
  },
  async load({ tx, me, from, to }) {
    const DAY = 86_400_000;
    const rows = await tx.auditLog.findMany({
      // A day wider on each side, because these times are UTC. The period then cuts it exactly.
      where: { createdAt: { ...(from && { gte: new Date(toDate(from).getTime() - DAY) }), ...(to && { lt: new Date(toDate(to).getTime() + 2 * DAY) }) } },
      include: { actor: true },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
    });
    const ids = (entity: string) => ({ where: { id: { in: [...new Set(rows.flatMap((r) => (r.entity === entity && r.entityId ? [r.entityId] : [])))] } } });
    const names = new Map(
      [
        ...(await tx.user.findMany(ids('user'))).map((u) => [u.id, u.name] as const),
        ...(await tx.role.findMany(ids('role'))).map((r) => [r.id, r.name] as const),
        ...(await tx.employee.findMany(ids('employee'))).map((e) => [e.id, e.legalName] as const),
        ...(await tx.claim.findMany(ids('claim'))).map((c) => [c.id, c.title] as const),
      ],
    );
    const clock = new Intl.DateTimeFormat('en-GB', { timeZone: me.company.timeZone, hour: '2-digit', minute: '2-digit' });
    return rows.map((r) => ({
      ...r,
      subject: (r.entityId && names.get(r.entityId)) ?? null,
      at: `${todayIn(me.company.timeZone, r.createdAt)} ${clock.format(r.createdAt)}`,
    }));
  },
});

export const SPECS: Record<Dataset, DatasetSpec<unknown>> = {
  employees,
  departments,
  branches,
  documents,
  document_checks: documentChecks,
  leave_requests: leaveRequests,
  leave_balances: leaveBalances,
  leave_ledger: leaveLedger,
  claims,
  claim_lines: claimLines,
  payments,
  pay_inputs: payInputs,
  audit,
};
