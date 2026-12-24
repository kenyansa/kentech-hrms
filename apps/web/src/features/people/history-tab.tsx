import type { JobFieldName, JobHistoryEntry, JobOnDate } from '@hrms/shared';
import { useState } from 'react';
import { Field } from '../../components/field.tsx';
import { Loading, Notice } from '../../components/notice.tsx';
import { Details, Empty, Section } from '../../components/section.tsx';
import { messageOf } from '../../lib/api.ts';
import { formatDate } from '../../lib/format.ts';
import { JOB_FIELD, STATUS } from '@hrms/shared/labels';
import { useGet } from '../../lib/options.ts';
import { useEmployee } from './record-page.tsx';

const show = (field: JobFieldName, value: string | null) =>
  value === null ? 'none' : field === 'status' ? STATUS[value as keyof typeof STATUS] : value;

export function HistoryTab() {
  const { id } = useEmployee();
  const history = useGet<JobHistoryEntry[]>(`/employees/${id}/history`);
  if (history.error) return <Notice kind="error">{messageOf(history.error)}</Notice>;
  if (!history.data) return <Loading />;
  return (
    <div className="space-y-5">
      <OnDate id={id} />
      <Section title="Changes">
        <ol className="divide-y divide-line text-sm">
          {history.data.map((entry) => (
            <li key={entry.id} className="py-3 sm:grid sm:grid-cols-[8rem_1fr] sm:gap-4">
              <span className="text-muted">{formatDate(entry.effectiveDate)}</span>
              <div>
                <p>
                  <span className="font-medium">{JOB_FIELD[entry.field]}:</span>{' '}
                  {entry.from && `${show(entry.field, entry.from)} to `}
                  {show(entry.field, entry.to)}
                </p>
                <p className="text-muted">
                  {[entry.reason, entry.changedBy && `Recorded by ${entry.changedBy}`].filter(Boolean).join(' · ')}
                </p>
              </div>
            </li>
          ))}
        </ol>
      </Section>
    </div>
  );
}

function OnDate({ id }: { id: string }) {
  const [date, setDate] = useState('');
  const on = useGet<{ job: JobOnDate | null }>(`/employees/${id}/job?on=${date}`, date !== '');
  return (
    <Section title="Their job on a date">
      <div className="max-w-52">
        <Field label="Date" type="date" value={date} onChange={(event) => setDate(event.target.value)} />
      </div>
      <div aria-live="polite" className="mt-3">
        {on.error && <Notice kind="error">{messageOf(on.error)}</Notice>}
        {on.data &&
          (on.data.job ? (
            <Details
              items={(Object.keys(JOB_FIELD) as JobFieldName[]).map((field) => [
                JOB_FIELD[field],
                on.data.job && show(field, on.data.job[field]),
              ])}
            />
          ) : (
            <Empty>They had not started yet.</Empty>
          ))}
      </div>
    </Section>
  );
}
