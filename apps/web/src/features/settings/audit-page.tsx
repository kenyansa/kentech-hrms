import type { AuditEntry } from '@hrms/shared';
import { PageTitle } from '../../components/app-layout.tsx';
import { type Column, DataTable } from '../../components/data-table.tsx';
import { formatDateTime, words } from '../../lib/format.ts';
import { useList } from '../../lib/use-list.ts';

const show = (value: unknown) =>
  Object.entries((value ?? {}) as Record<string, unknown>)
    .map(([key, v]) => `${words(key)}: ${Array.isArray(v) ? v.join(', ') : String(v)}`)
    .join(' · ');

const columns: Column<AuditEntry>[] = [
  { title: 'When', cell: (e) => <span className="whitespace-nowrap">{formatDateTime(e.at)}</span> },
  { title: 'Who', cell: (e) => e.actor ?? 'The system' },
  { title: 'Action', cell: (e) => <span className="first-letter:uppercase inline-block">{words(e.action)}</span> },
  { title: 'Record', cell: (e) => e.subject ?? '–' },
  {
    title: 'Details',
    cell: (e) => (
      <span className="text-muted">
        {e.before ? (
          <>
            <del className="no-underline">{show(e.before)}</del> → {show(e.after)}
          </>
        ) : (
          show(e.after)
        )}
      </span>
    ),
  },
];

export function AuditPage() {
  const list = useList<AuditEntry>('/audit-log');
  return (
    <>
      <PageTitle title="Audit log" intro="Who did what, and when. Nobody can change or delete these entries." />
      <DataTable
        label="Audit log"
        list={list}
        columns={columns}
        empty="Nothing has been recorded yet."
        searchLabel="Search by person or action"
      />
    </>
  );
}
