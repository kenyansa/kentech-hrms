import { type Dataset, NO_FILTERS, type Period, type ReportDefinition, type StandardReport } from '@hrms/shared';

type Names = Exclude<Period, { name: 'custom' }>['name'];
const report = (
  key: string,
  group: string,
  name: string,
  about: string,
  dataset: Dataset,
  columns: string,
  period: Names,
  more: Partial<ReportDefinition> = {},
) => ({
  key,
  group,
  name,
  about,
  definition: {
    dataset,
    columns: columns.split(' '),
    period: { name: period },
    filters: NO_FILTERS,
    dateField: null,
    conditions: [],
    groupBy: null,
    summary: false,
    sort: null,
    ...more,
  } satisfies ReportDefinition,
});

const WORKING = { filters: { ...NO_FILTERS, statuses: ['invited', 'probation', 'active', 'suspended', 'notice'] as ReportDefinition['filters']['statuses'] } };
const is = (field: string, value: string) => [{ field, kind: 'is' as const, value }];
const up = (field: string) => ({ field, down: false });
const PERSON = 'staffNumber employee department branch';

const CLAIMS_BY = (key: string, name: string, groupBy: string) =>
  report(`claims_by_${key}`, 'Claims', `Claims by ${name}`, 'Totals for claims sent in the period.', 'claim_lines', `${groupBy} amount allowed`, 'this_month', {
    dateField: 'submittedOn',
    groupBy,
    summary: true,
  });

/** The reports everyone starts with. They use the same definitions and engine as custom ones. */
export const STANDARD_REPORTS: (StandardReport & { definition: ReportDefinition })[] = [
  report('employees', 'People', 'Employee list', 'Everyone who works here.', 'employees', `${PERSON} jobTitle manager status employmentType startDate`, 'today', { ...WORKING, sort: up('employee') }),
  report('headcount_department', 'People', 'Headcount and vacancies by department', 'People, approved headcount and vacancies.', 'departments', 'department closing approved vacancies', 'today'),
  report('headcount_branch', 'People', 'Headcount by branch', 'How many people work at each branch.', 'branches', 'branch closing', 'today'),
  report('joiners', 'People', 'Joiners', 'People who started in the period.', 'employees', `${PERSON} jobTitle employmentType startDate`, 'this_month', { dateField: 'startDate', sort: up('startDate') }),
  report('leavers', 'People', 'Leavers', 'People whose last day is in the period.', 'employees', `${PERSON} startDate lastDay yearsWorked leavingReason`, 'this_month', { dateField: 'lastDay', sort: up('lastDay') }),
  report('turnover', 'People', 'Turnover', 'People who left, compared with how many work here on average.', 'departments', 'department opening joined left closing turnover', 'this_year'),
  report('endings_probation', 'People', 'Probation ending', 'Probation that ends in the period.', 'employees', `${PERSON} manager startDate probationEnd`, 'next_60_days', { dateField: 'probationEnd', sort: up('probationEnd') }),
  report('endings_contract', 'People', 'Contracts ending', 'Contracts that end in the period.', 'employees', `${PERSON} manager employmentType contractEnd`, 'next_60_days', { dateField: 'contractEnd', sort: up('contractEnd') }),
  report('birthdays', 'People', 'Birthdays', 'The day only, not the year.', 'employees', 'employee department branch birthday', 'next_30_days', { ...WORKING, dateField: 'birthday', sort: up('birthday') }),
  report('anniversaries', 'People', 'Work anniversaries', 'People who started on these days in earlier years.', 'employees', 'employee department branch startDate anniversary', 'next_30_days', { ...WORKING, dateField: 'anniversary', sort: up('anniversary') }),

  report('documents_complete', 'Documents', 'Completeness', 'How many of each person’s required documents are verified.', 'document_checks', 'employee done share', 'today', { ...WORKING, groupBy: 'employee', summary: true }),
  report('documents_missing', 'Documents', 'Missing documents', 'Required documents that nobody has uploaded.', 'document_checks', `${PERSON} type state`, 'today', { ...WORKING, conditions: is('state', 'Missing'), sort: up('employee') }),
  report('documents_waiting', 'Documents', 'Waiting to be checked', 'Uploaded, and not yet verified or rejected.', 'documents', `${PERSON} type person uploadedOn`, 'any', { dateField: 'uploadedOn', conditions: is('state', 'Waiting for HR'), sort: up('uploadedOn') }),
  report('documents_expiring', 'Documents', 'Expiring documents', 'Verified documents that expire in the period.', 'documents', `${PERSON} type person expiresOn`, 'next_60_days', { ...WORKING, dateField: 'expiresOn', conditions: is('state', 'Verified'), sort: up('expiresOn') }),
  report('beneficiaries_missing', 'Documents', 'No beneficiaries recorded', 'People who have not named anyone.', 'employees', `${PERSON} startDate beneficiaries`, 'today', { ...WORKING, conditions: is('beneficiaries', 'No'), sort: up('employee') }),

  report('leave_balances', 'Leave', 'Leave balances', 'What each person has, has booked and can still use.', 'leave_balances', 'staffNumber employee department type balance booked pending available', 'today', { ...WORKING, sort: up('employee') }),
  report('leave_taken', 'Leave', 'Leave taken by type', 'Approved days in the period.', 'leave_requests', 'type inPeriod', 'this_month', { conditions: is('state', 'Approved'), groupBy: 'type', summary: true }),
  report('leave_away', 'Leave', 'Who is away', 'Approved leave with any day in the period.', 'leave_requests', 'employee department branch type startsOn endsOn inPeriod', 'this_week', { conditions: is('state', 'Approved'), sort: up('startsOn') }),
  report('leave_waiting', 'Leave', 'Waiting for approval', 'Leave requests that nobody has decided.', 'leave_requests', 'employee department manager type startsOn endsOn days requestedOn', 'any', { conditions: is('state', 'Waiting'), sort: up('requestedOn') }),
  report('leave_unused', 'Leave', 'Unused leave', 'Days that people can still use, the most first.', 'leave_balances', 'staffNumber employee department manager type entitlement taken available', 'today', { ...WORKING, conditions: [{ field: 'available', kind: 'at_least', value: '0.5' }, { field: 'type', kind: 'contains', value: 'annual' }], sort: { field: 'available', down: true } }),
  report('leave_ledger', 'Leave', 'Leave ledger', 'Every change to every balance.', 'leave_ledger', 'date staffNumber employee type kind days expiresOn by', 'this_month', { dateField: 'date' }),

  CLAIMS_BY('employee', 'employee', 'employee'),
  CLAIMS_BY('category', 'category', 'category'),
  CLAIMS_BY('department', 'department', 'department'),
  CLAIMS_BY('client', 'client or project', 'client'),
  report('claims_to_pay', 'Claims', 'Waiting to be paid', 'Approved claims that nobody has paid.', 'claims', 'staffNumber employee department title approvedOn claimed approved', 'any', { dateField: 'approvedOn', conditions: is('state', 'Approved, not paid'), sort: up('approvedOn') }),
  report('claims_paid', 'Claims', 'Paid claims', 'Payments recorded in the period.', 'payments', 'staffNumber employee claims paidOn method reference amount recordedBy', 'this_month', { dateField: 'paidOn', conditions: is('state', 'Paid'), sort: up('paidOn') }),
  report('claims_over', 'Claims', 'Over the limit', 'Expenses above a limit, and what was allowed.', 'claim_lines', 'employee title date category description amount allowed state', 'this_month', { dateField: 'submittedOn', conditions: [{ field: 'flags', kind: 'contains', value: 'Over the limit' }], sort: up('employee') }),
  report('claims_duplicates', 'Claims', 'Possible duplicates', 'The same receipt twice, or the same amount on the same day.', 'claim_lines', 'employee title date category description amount state', 'this_month', { dateField: 'submittedOn', conditions: [{ field: 'flags', kind: 'contains', value: 'Possible duplicate' }], sort: up('employee') }),

  report('pay_inputs', 'Payroll', 'Pay inputs', 'Joiners, leavers, unpaid and half-pay days, and claims to pay.', 'pay_inputs', 'staffNumber employee department joined left unpaid partPaid deduct claims', 'this_month', { sort: up('employee') }),

  report('audit', 'Control', 'Audit log', 'Who did what, and when.', 'audit', 'at who action area subject requestId', 'this_week', { dateField: 'at' }),
  report('audit_roles', 'Control', 'Changes to roles', 'Who was given access, or lost it.', 'audit', 'at who action subject', 'this_month', { dateField: 'at', conditions: is('area', 'Roles and access') }),
  report('audit_viewed', 'Control', 'Private data viewed', 'Who opened or exported private details.', 'audit', 'at who action subject', 'this_month', { dateField: 'at', conditions: is('area', 'Private data viewed') }),
  report('audit_exceptions', 'Control', 'Exceptions', 'Steps that went round the usual rules, such as an owner acting alone.', 'audit', 'at who action subject', 'this_month', { dateField: 'at', conditions: is('area', 'Exception') }),
];
