import { type ReportExport, type ReportLibrary, type SavedReportRow } from '@hrms/shared';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { PageTitle, useSignedIn } from '../../components/app-layout.tsx';
import { Badge } from '../../components/badge.tsx';
import { Button, buttonStyle } from '../../components/button.tsx';
import { DataTable } from '../../components/data-table.tsx';
import { ConfirmDialog } from '../../components/form-dialog.tsx';
import { Loading, Notice } from '../../components/notice.tsx';
import { Section } from '../../components/section.tsx';
import { Tabs } from '../../components/tabs.tsx';
import { api, messageOf } from '../../lib/api.ts';
import { formatDateTime } from '../../lib/format.ts';
import { useGet } from '../../lib/options.ts';
import { can } from '../../lib/session.ts';
import { useList } from '../../lib/use-list.ts';
import { fileAddress } from './export-buttons.tsx';

const ReportTabs = () => (
  <Tabs
    label="Reports"
    items={[
      { to: '/app/reports', label: 'Reports', end: true },
      { to: '/app/reports/files', label: 'My files' },
    ]}
  />
);
const link = 'font-medium text-accent underline';

export function ReportsPage() {
  const me = useSignedIn();
  const library = useGet<ReportLibrary>('/reports');
  const [deleting, setDeleting] = useState<SavedReportRow>();
  const { standard = [], saved = [] } = library.data ?? {};
  const groups = [...new Set(standard.map((report) => report.group))];
  return (
    <>
      <PageTitle
        title="Reports"
        intro="Each shows only what you may see."
        action={
          can(me, 'report.build') ? (
            <Link to="/app/reports/build" className={buttonStyle()}>
              Build a report
            </Link>
          ) : undefined
        }
      />
      <ReportTabs />
      {library.error && <Notice kind="error">{messageOf(library.error)}</Notice>}
      {library.isPending && <Loading />}
      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-2">
        {saved.length > 0 && (
          <Section title="Saved reports">
            <ul className="divide-y divide-line text-sm">
              {saved.map((r) => (
                <li key={r.id} className="py-2.5">
                  <p className="flex flex-wrap items-center gap-x-3">
                    {r.dataset ? (
                      <Link to={`/app/reports/saved/${r.id}`} className={link}>
                        {r.name}
                      </Link>
                    ) : (
                      <span className="font-medium">{r.name}</span>
                    )}
                    {r.roleIds.length > 0 && <Badge>Shared</Badge>}
                  </p>
                  {!r.isMine && <p className="text-muted">{r.dataset ? `Shared by ${r.owner}` : `Shared by ${r.owner}. It uses details that you may not see.`}</p>}
                  {r.isMine && can(me, 'report.build') && (
                    <p className="-ml-4">
                      <Link to={`/app/reports/build/${r.id}`} className={buttonStyle({ look: 'quiet' })}>
                        Change<span className="sr-only">: {r.name}</span>
                      </Link>
                      <Button look="quiet" onClick={() => setDeleting(r)}>
                        Delete<span className="sr-only">: {r.name}</span>
                      </Button>
                    </p>
                  )}
                </li>
              ))}
            </ul>
          </Section>
        )}
        {groups.map((group) => (
          <Section key={group} title={group}>
            <ul className="divide-y divide-line text-sm">
              {standard.filter((r) => r.group === group).map((r) => (
                <li key={r.key} className="py-2.5">
                  <Link to={`/app/reports/standard/${r.key}`} className={link}>
                    {r.name}
                  </Link>
                  <p className="text-muted">{r.about}</p>
                </li>
              ))}
            </ul>
          </Section>
        ))}
      </div>
      {deleting && (
        <ConfirmDialog
          title={`Delete “${deleting.name}”?`}
          text={deleting.roleIds.length > 0 ? 'People you shared it with lose it too. Files made from it stay.' : 'Files made from it stay.'}
          label="Delete"
          danger
          run={() => api.delete(`/reports/saved/${deleting.id}`)}
          done="Deleted."
          onClose={() => setDeleting(undefined)}
        />
      )}
    </>
  );
}

const STATE = {
  waiting: ['Being made', 'warn'],
  ready: ['Ready', 'good'],
  failed: ['Failed', 'bad'],
  deleted: ['Deleted after 7 days', 'plain'],
} as const;

export function ReportFilesPage() {
  const list = useList<ReportExport>('/reports/exports');
  const waiting = list.data?.items.some((file) => file.state === 'waiting');
  // Looks again while one is being made, so nobody has to reload.
  useQuery({ queryKey: ['report files again'], queryFn: () => list.refetch().then(() => null), refetchInterval: 5_000, enabled: waiting ?? false });
  return (
    <>
      <PageTitle title="My files" intro="Reports you downloaded. Each is kept for 7 days, and only you can open it." />
      <ReportTabs />
      <DataTable
        label="My files"
        list={list}
        empty="No files yet. Open a report, then choose Excel or PDF."
        columns={[
          {
            title: 'Report',
            cell: (file) => (
              <>
                {file.state === 'ready' ? (
                  <a href={fileAddress(file.id)} className={link}>
                    {file.name}
                  </a>
                ) : (
                  <span className="font-medium">{file.name}</span>
                )}
                <span className="block text-muted">{formatDateTime(file.createdAt)}</span>
              </>
            ),
          },
          { title: 'Kind', cell: (file) => (file.format === 'pdf' ? 'PDF' : 'Excel') },
          { title: 'Rows', cell: (file) => file.rows },
          { title: 'Status', cell: (file) => <Badge tone={STATE[file.state][1]}>{STATE[file.state][0]}</Badge> },
        ]}
      />
    </>
  );
}
