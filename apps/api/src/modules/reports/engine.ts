import {
  type Cell,
  CONDITION_LABELS,
  type Dataset,
  type DatasetInfo,
  DATASETS,
  holds,
  parseMoney,
  PERIOD_LABELS,
  periodDates,
  type ReportColumn,
  type ReportDefinition,
  type ReportGroup,
} from '@hrms/shared';
import { EMPLOYMENT, STATUS } from '@hrms/shared/labels';
import { formatDate } from '../../lib/dates.ts';
import type { Tx } from '../../lib/db.ts';
import { ApiError } from '../../lib/errors.ts';
import type { Current } from '../auth/session.ts';
import { mask } from '../people/details.ts';
import { displayName } from '../people/job.ts';
import { type DatasetSpec, type Field, SPECS } from './datasets.ts';
import type { Run } from './staff.ts';

/** A finished report. The screen, Excel and PDF are all made from this, so their totals agree. */
export interface Table {
  columns: ReportColumn[];
  rows: { group: number | null; cells: Cell[] }[];
  groups: ReportGroup[];
  totals: Cell[];
  notes: { label: string; value: string }[];
  hidden: string[];
  /** Whether it holds private details in full. */
  secret: boolean;
  /** Whether a file of it may leave by email. Anything it uses counts, because a filter tells too. */
  attachable: boolean;
}

/** Reports are about others. Data that someone sees only for themselves is not offered. */
const covers = (me: Current, permission: DatasetSpec<unknown>['permission']) =>
  permission === 'audit.read'
    ? me.grants[permission]?.includes('company')
    : me.grants[permission]?.some((scope) => scope !== 'own');

export const mayUse = (me: Current, dataset: Dataset) => Boolean(covers(me, SPECS[dataset].permission));
const maySee = (me: Current, { needs }: Field<unknown>) => !needs || Boolean(covers(me, needs));

/**
 * Whether someone may run this report as it is. A shared one may use fields that they may not see.
 * Columns can be left out, but not anything that decides which rows are shown: that would mislead.
 */
export function mayRun(me: Current, { dataset, columns, sort, groupBy, conditions, dateField }: ReportDefinition) {
  const seen = (key: string | null | undefined) => !key || maySee(me, SPECS[dataset].fields[key]!);
  return mayUse(me, dataset) && columns.some(seen) && [groupBy, sort?.field, dateField, ...conditions.map((c) => c.field)].every(seen);
}

/** The datasets and fields someone can build a report from. */
export const datasetsFor = (me: Current): DatasetInfo[] =>
  DATASETS.filter((key) => mayUse(me, key)).map((key) => {
    const { label, fields, undated, ofPeople } = SPECS[key];
    return {
      key,
      label,
      undated: undated ?? null,
      ofPeople: ofPeople ?? false,
      fields: Object.entries(fields)
        .filter(([, field]) => maySee(me, field))
        .map(([key, { label, type, secret, choices }]) => ({ key, label, type, secret: secret ?? false, choices: choices ?? null })),
    };
  });

/** Checks a definition against the list of fields. What a person may see is checked when it runs. */
export function checkDefinition(definition: ReportDefinition) {
  const { fields, undated } = SPECS[definition.dataset];
  const { columns, groupBy, sort, conditions, dateField } = definition;
  const used = [...columns, ...(groupBy ? [groupBy] : []), ...(sort ? [sort.field] : []), ...conditions.map((c) => c.field)];
  const wrong =
    used.some((key) => !Object.hasOwn(fields, key)) ||
    new Set(columns).size !== columns.length ||
    (dateField === null ? undated === undefined : !Object.hasOwn(fields, dateField) || !['date', 'time'].includes(fields[dateField]!.type)) ||
    // Sorting or searching by a private number would give it away bit by bit.
    [groupBy, sort?.field, ...conditions.filter((c) => c.kind !== 'empty' && c.kind !== 'not_empty').map((c) => c.field)].some(
      (key) => key && fields[key]!.secret,
    ) ||
    (groupBy !== null && fields[groupBy]!.type !== 'text') ||
    conditions.some((c) => !allowsCondition(fields[c.field]!, c.kind) || (needsValue(c.kind) && conditionValue(fields[c.field]!, c.value) === null));
  if (wrong) throw new ApiError(400, 'report_fields');
  return definition;
}

const needsValue = (kind: string) => kind !== 'empty' && kind !== 'not_empty';
const allowsCondition = ({ type }: Field<unknown>, kind: string) =>
  !needsValue(kind) || (type === 'text' ? kind === 'is' || kind === 'contains' : kind === 'is' || kind === 'at_least' || kind === 'at_most');

/** Turns what was typed into the same form as the cells. Null if it makes no sense. */
function conditionValue({ type }: Field<unknown>, value: string): string | number | null {
  if (value === '') return null;
  if (type === 'text') return value.toLowerCase();
  if (type === 'date' || type === 'time') return /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null;
  if (type === 'money') return parseMoney(value) ?? null;
  const number = Number(value.replaceAll(',', ''));
  if (!Number.isFinite(number)) return null;
  return type === 'number' ? number : Math.round(number * 100);
}

function matches(field: Field<unknown>, kind: ReportDefinition['conditions'][number]['kind'], typed: string, cell: Cell) {
  if (kind === 'empty') return cell === null || cell === '';
  if (kind === 'not_empty') return cell !== null && cell !== '';
  if (cell === null || cell === '') return false;
  const wanted = conditionValue(field, typed)!;
  const actual = typeof cell === 'string' ? (field.type === 'time' ? cell.slice(0, 10) : cell.toLowerCase()) : cell;
  if (kind === 'contains') return String(actual).includes(String(wanted));
  if (kind === 'is') return actual === wanted;
  return kind === 'at_least' ? actual >= wanted : actual <= wanted;
}

const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
/** Empty cells come last, whichever way it is sorted. */
function compare(a: Cell, b: Cell, down: boolean) {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  const order = typeof a === 'number' && typeof b === 'number' ? a - b : collator.compare(String(a), String(b));
  return down ? -order : order;
}

/** What narrows this report, in words. */
async function notesFor(tx: Tx, me: Current, definition: ReportDefinition, { from, to }: Pick<Run, 'from' | 'to'>) {
  const { filters, period, conditions, dateField, dataset } = definition;
  const { fields, undated, ofPeople } = SPECS[dataset];
  const dates =
    from === null || to === null ? PERIOD_LABELS.any : from === to ? formatDate(from) : `${formatDate(from)} to ${formatDate(to)}`;
  const names = async (find: (ids: { in: string[] }) => Promise<{ name: string }[]>, ids: string[]) =>
    ids.length === 0 ? '' : (await find({ in: ids })).map((row) => row.name).join(', ');
  const scopes = me.grants['report.run'] ?? [];
  const permission = me.grants[SPECS[dataset].permission] ?? [];
  const partial = !scopes.includes('company') || !permission.includes('company');
  const notes = [
    { label: dateField ? fields[dateField]!.label : 'Period', value: period.name === 'custom' || period.name === 'any' ? dates : `${PERIOD_LABELS[period.name]}: ${dates}` },
    ...(dateField === null && undated ? [{ label: 'Shows', value: undated }] : []),
    { label: 'People', value: partial && dataset !== 'audit' ? `Only those ${me.name} may see` : '' },
  ];
  if (ofPeople || filters.employmentTypes.length + filters.departmentIds.length > 0) {
    notes.push(
      { label: 'Department', value: await names((id) => tx.department.findMany({ where: { id } }), filters.departmentIds) },
      { label: 'Branch', value: await names((id) => tx.branch.findMany({ where: { id } }), filters.branchIds) },
      { label: 'Job title', value: await names((id) => tx.jobTitle.findMany({ where: { id } }), filters.jobTitleIds) },
      {
        label: 'Manager',
        value: await names(
          async (id) => (await tx.employee.findMany({ where: { id } })).map((e) => ({ name: displayName(e) })),
          filters.managerIds,
        ),
      },
      { label: 'Status', value: filters.statuses.map((s) => (s === 'on_leave' ? 'On leave' : STATUS[s])).join(', ') },
      { label: 'Employment type', value: filters.employmentTypes.map((t) => EMPLOYMENT[t]).join(', ') },
    );
  }
  for (const { field, kind, value } of conditions) {
    notes.push({ label: fields[field]!.label, value: `${CONDITION_LABELS[kind]} ${needsValue(kind) ? value : ''}`.trim() });
  }
  return notes.filter((note) => note.value !== '');
}

/** Runs a report for one person. `full` shows private details whole, for files that are logged. */
export async function runReport(tx: Tx, me: Current, definition: ReportDefinition, { full }: { full: boolean }): Promise<Table> {
  checkDefinition(definition);
  const spec = SPECS[definition.dataset];
  if (!holds(me.grants, 'report.run') || !mayUse(me, definition.dataset)) throw new ApiError(403, 'forbidden');
  const { from, to } = periodDates(definition.period, me.today);
  const on = to !== null && to < me.today ? to : me.today;

  const seen = (key: string) => maySee(me, spec.fields[key]!);
  const { sort, groupBy, conditions, dateField } = definition;
  if (!mayRun(me, definition)) throw new ApiError(403, 'report_private');
  const keys = definition.columns.filter(seen);
  const hidden = definition.columns.filter((key) => !seen(key)).map((key) => spec.fields[key]!.label);

  let rows = await spec.load({ tx, me, definition, from, to, on });
  if (dateField !== null && (from !== null || to !== null)) {
    rows = rows.filter((row) => {
      const value = spec.fields[dateField]!.value(row);
      const date = typeof value === 'string' ? value.slice(0, 10) : null;
      return date !== null && (from === null || date >= from) && (to === null || date <= to);
    });
  }
  for (const { field: key, kind, value } of conditions) {
    const field = spec.fields[key]!;
    rows = rows.filter((row) => matches(field, kind, value, field.value(row)));
  }
  const orders = [
    ...(groupBy ? [{ field: spec.fields[groupBy]!, down: false }] : []),
    ...(sort ? [{ field: spec.fields[sort.field]!, down: sort.down }] : []),
  ];
  if (orders.length > 0) {
    const sortable = rows.map((row) => ({ row, by: orders.map(({ field }) => field.value(row)) }));
    sortable.sort((a, b) => orders.reduce((order, { down }, i) => order || compare(a.by[i]!, b.by[i]!, down), 0));
    rows = sortable.map(({ row }) => row);
  }

  const fields = keys.map((key) => spec.fields[key]!);
  const cellOf = (field: Field<unknown>, row: unknown) => {
    const cell = field.value(row);
    return field.secret && !full ? mask(cell === null ? null : String(cell)) : cell;
  };
  const totalsOf = (some: unknown[]) =>
    fields.map(({ total, value }): Cell => {
      if (!total) return null;
      if (total !== 'sum') return total(some);
      const numbers = some.map(value).filter((cell) => typeof cell === 'number');
      return numbers.length === 0 ? null : numbers.reduce((sum, cell) => sum + cell, 0);
    });
  const groups: ReportGroup[] = [];
  const groupOf: (number | null)[] = [];
  if (groupBy) {
    const field = spec.fields[groupBy]!;
    const members: unknown[][] = [];
    let last: string | undefined;
    for (const row of rows) {
      const name = String(field.value(row) ?? 'None');
      if (name !== last) {
        groups.push({ name, count: 0, totals: [] });
        members.push([]);
        last = name;
      }
      members.at(-1)!.push(row);
      groupOf.push(groups.length - 1);
    }
    groups.forEach((group, i) => {
      group.count = members[i]!.length;
      group.totals = totalsOf(members[i]!);
    });
  }
  return {
    columns: keys.map((key, i) => ({ key, label: fields[i]!.label, type: fields[i]!.type })),
    rows: rows.map((row, i) => ({ group: groupOf[i] ?? null, cells: fields.map((field) => cellOf(field, row)) })),
    groups,
    totals: totalsOf(rows),
    notes: await notesFor(tx, me, definition, { from, to }),
    hidden,
    secret: full && fields.some((field) => field.secret),
    attachable:
      !spec.inside &&
      ![...keys, groupBy, sort?.field, dateField, ...conditions.map((c) => c.field)].some((key) => {
        const field = key ? spec.fields[key]! : undefined;
        return field && (field.secret || field.inside || field.needs);
      }),
  };
}
