import { type PauseReason, type ScheduleRow, type ScheduleRun, timingText } from '@hrms/shared';
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { PageTitle } from '../../components/app-layout.tsx';
import { Badge } from '../../components/badge.tsx';
import { Button } from '../../components/button.tsx';
import { Dialog } from '../../components/dialog.tsx';
import { ConfirmDialog } from '../../components/form-dialog.tsx';
import { Loading, Notice } from '../../components/notice.tsx';
import { Empty } from '../../components/section.tsx';
import { announce } from '../../lib/announce.ts';
import { api, messageOf } from '../../lib/api.ts';
import { formatDateTime } from '../../lib/format.ts';
import { useGet } from '../../lib/options.ts';
import { refresh } from '../../lib/session.ts';
import { ReportTabs } from './report-tabs.tsx';
import { ScheduleDialog } from './schedule-dialog.tsx';

const PAUSED: Record<PauseReason, string> = {
  by_owner: 'Paused',
  no_access: 'Stopped: you may not see this report',
  report_changed: 'Stopped: check the report',
};

export function SchedulesPage() {
  const schedules = useGet<ScheduleRow[]>('/reports/schedules');
  const [open, setOpen] = useState<{ what: 'change' | 'delete' | 'runs'; row: ScheduleRow }>();
  const close = () => setOpen(undefined);
  const pause = useMutation({
    mutationFn: ({ id, paused }: { id: string; paused: boolean }) => api.put(`/reports/schedules/${id}/pause`, { paused }),
    onSuccess: async (_, { paused }) => {
      announce(paused ? 'Paused.' : 'Turned on again.');
      await refresh();
    },
  });
  const error = schedules.error ?? pause.error;
  return (
    <>
      <PageTitle title="Schedules" intro="Reports that you send by email on set days. To add one, open a report and choose Schedule." />
      <ReportTabs />
      {error && <Notice kind="error">{messageOf(error)}</Notice>}
      {schedules.isPending && <Loading />}
      {schedules.data?.length === 0 && <Empty>Nothing is scheduled.</Empty>}
      {schedules.data && schedules.data.length > 0 && (
        <ul className="divide-y divide-line rounded-xl border border-line bg-white text-sm">
          {schedules.data.map((row) => (
            <li key={row.id} className="p-5">
              <h2 className="flex flex-wrap items-center gap-3 text-base">
                {row.name} {row.paused && <Badge tone={row.paused === 'by_owner' ? 'plain' : 'bad'}>{PAUSED[row.paused]}</Badge>}
              </h2>
              <p className="mt-1">
                {timingText(row)}, as {row.format === 'pdf' ? 'PDF' : 'Excel'}
              </p>
              <p className="text-muted">To {row.recipients.map((r) => r.name).join(', ')}</p>
              {row.nextRunAt && <p className="text-muted">Next: {formatDateTime(row.nextRunAt)}</p>}
              <p className="mt-1 -ml-4 flex flex-wrap">
                {(
                  [
                    ['Change', () => setOpen({ what: 'change', row })],
                    [row.paused ? 'Turn on' : 'Pause', () => pause.mutate({ id: row.id, paused: !row.paused })],
                    ['Last runs', () => setOpen({ what: 'runs', row })],
                    ['Delete', () => setOpen({ what: 'delete', row })],
                  ] as const
                ).map(([label, act]) => (
                  <Button key={label} look="quiet" onClick={act}>
                    {label}
                    <span className="sr-only">: {row.name}</span>
                  </Button>
                ))}
              </p>
            </li>
          ))}
        </ul>
      )}
      {open?.what === 'change' && (
        <ScheduleDialog name={open.row.name} source={{ report: open.row.report, period: open.row.period, filters: open.row.filters }} schedule={open.row} onClose={close} />
      )}
      {open?.what === 'runs' && <Runs row={open.row} onClose={close} />}
      {open?.what === 'delete' && (
        <ConfirmDialog
          title={`Stop sending “${open.row.name}”?`}
          text="The report itself stays, and so do files already sent."
          label="Delete schedule"
          danger
          run={() => api.delete(`/reports/schedules/${open.row.id}`)}
          done="Schedule deleted."
          onClose={close}
        />
      )}
    </>
  );
}

const STATE = { waiting: ['Being made', 'warn'], ready: ['Made', 'good'], failed: ['Failed', 'bad'] } as const;

function Runs({ row, onClose }: { row: ScheduleRow; onClose: () => void }) {
  const runs = useGet<ScheduleRun[]>(`/reports/schedules/${row.id}/runs`);
  return (
    <Dialog title={`Last runs of “${row.name}”`} onClose={onClose}>
      {runs.error && <Notice kind="error">{messageOf(runs.error)}</Notice>}
      {runs.isPending && <Loading />}
      {runs.data?.length === 0 && <Empty>It has not run yet.</Empty>}
      <ul className="divide-y divide-line text-sm">
        {runs.data?.map((run) => (
          <li key={run.id} className="flex items-center justify-between gap-4 py-2.5">
            <span>
              {run.to}
              <span className="block text-muted">{formatDateTime(run.at)}</span>
            </span>
            <Badge tone={STATE[run.state][1]}>{STATE[run.state][0]}</Badge>
          </li>
        ))}
      </ul>
    </Dialog>
  );
}
