import type { Period, ReportFilters, ReportResult, ReportSource } from '@hrms/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { PageTitle, useSignedIn } from '../../components/app-layout.tsx';
import { Button } from '../../components/button.tsx';
import { Loading, Notice } from '../../components/notice.tsx';
import { api, messageOf } from '../../lib/api.ts';
import { can } from '../../lib/session.ts';
import { ExportButtons } from './export-buttons.tsx';
import { PeopleFields, PeriodFields } from './report-filters.tsx';
import { ScheduleDialog } from './schedule-dialog.tsx';
import { ReportTable } from './report-table.tsx';

/** What was changed on screen, kept in the address so that it survives a reload and can be sent on. */
interface Change {
  period?: Period;
  filters?: Partial<ReportFilters>;
}
function readChange(text: string | null): Change {
  try {
    return text ? (JSON.parse(text) as Change) : {};
  } catch {
    return {};
  }
}

export function ReportPage({ kind }: { kind: 'standard' | 'saved' }) {
  const me = useSignedIn();
  const { key = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const change = readChange(params.get('with'));
  const page = Math.max(1, Math.trunc(Number(params.get('page'))) || 1);
  const source: ReportSource = { report: kind === 'standard' ? { kind, key } : { kind, id: key }, ...change };
  const result = useQuery({
    queryKey: ['/reports/run', source, page],
    queryFn: () => api.post<ReportResult>('/reports/run', { ...source, page }),
    placeholderData: keepPreviousData,
  });
  const update = (next: Change) =>
    setParams({ with: JSON.stringify({ ...change, ...next, filters: { ...change.filters, ...next.filters } }) }, { replace: true });
  const [scheduling, setScheduling] = useState(false);
  const r = result.data;
  return (
    <div className="space-y-5">
      <Link to="/app/reports" className="inline-block py-1 text-sm text-accent underline">
        Reports
      </Link>
      <PageTitle
        title={r?.name ?? 'Report'}
        action={
          r && (
            <div className="flex flex-wrap gap-3">
              {can(me, 'report.schedule') && (
                <Button look="plain" onClick={() => setScheduling(true)}>
                  Schedule
                </Button>
              )}
              <ExportButtons send={(format) => api.post('/reports/exports', { ...source, format })} />
            </div>
          )
        }
      />
      {scheduling && r && <ScheduleDialog name={r.name} source={source} onClose={() => setScheduling(false)} />}
      {result.error && <Notice kind="error">{messageOf(result.error)}</Notice>}
      {result.isPending && <Loading />}
      {r && (
        <>
          <section aria-label="Filters" className="grid grid-cols-1 gap-4 rounded-xl border border-line bg-white p-5 min-[420px]:grid-cols-2 lg:grid-cols-4">
            <PeriodFields period={r.definition.period} today={me.today} onChange={(period) => update({ period })} />
            {r.definition.dataset !== 'audit' && <PeopleFields filters={r.definition.filters} onChange={(filters) => update({ filters })} />}
          </section>
          <Notes report={r} />
          <div aria-busy={result.isFetching} className={result.isPlaceholderData ? 'opacity-60' : undefined}>
            <ReportTable
              report={r}
              onPage={(next) =>
                setParams((old) => {
                  const params = new URLSearchParams(old);
                  params.set('page', String(next));
                  return params;
                })
              }
            />
          </div>
        </>
      )}
    </div>
  );
}

/** What narrows the report. The files say the same. */
export const Notes = ({ report: { notes, hidden } }: { report: ReportResult }) => (
  <div className="space-y-3 text-sm text-muted">
    <ul className="flex flex-wrap gap-x-5 gap-y-1">
      {notes.map(({ label, value }, i) => (
        <li key={i}>
          <span className="font-medium text-ink">{label}:</span> {value}
        </li>
      ))}
    </ul>
    {hidden.length > 0 && <Notice>Left out, because you may not see it: {hidden.join(', ')}.</Notice>}
  </div>
);
