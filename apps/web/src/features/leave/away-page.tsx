import { addDays, addMonths, type AwayEntry } from '@hrms/shared';
import { useState } from 'react';
import { PageTitle, useSignedIn } from '../../components/app-layout.tsx';
import { Button } from '../../components/button.tsx';
import { Loading, Notice } from '../../components/notice.tsx';
import { messageOf } from '../../lib/api.ts';
import { formatDates } from '../../lib/format.ts';
import { useGet } from '../../lib/options.ts';
import { LeaveTabs } from './leave-tabs.tsx';

const monthName = new Intl.DateTimeFormat('en-KE', { month: 'long', year: 'numeric', timeZone: 'UTC' });

/** One month at a time. The bars show the same as the words beside them, so readers can skip them. */
export function AwayPage() {
  const me = useSignedIn();
  const [first, setFirst] = useState(`${me.today.slice(0, 7)}-01`);
  const last = addDays(addMonths(first, 1), -1);
  const away = useGet<AwayEntry[]>(`/leave/away?from=${first}&to=${last}`);
  const length = Number(last.slice(8));
  const dayOf = (date: string) => (date < first ? 1 : date > last ? length : Number(date.slice(8)));
  const people = new Map<string, { name: string; entries: AwayEntry[] }>();
  for (const entry of away.data ?? []) {
    const person = people.get(entry.employee.id) ?? { name: entry.employee.name, entries: [] };
    person.entries.push(entry);
    people.set(entry.employee.id, person);
  }
  return (
    <>
      <PageTitle title="Who is away" intro="People you work with. Colleagues see that someone is away, not why." />
      <LeaveTabs me={me} />
      <div className="mb-4 flex items-center justify-between gap-3">
        <Button look="plain" onClick={() => setFirst(addMonths(first, -1))}>
          Previous<span className="sr-only"> month</span>
        </Button>
        <h2 aria-live="polite" className="text-center text-lg">
          {monthName.format(new Date(first))}
        </h2>
        <Button look="plain" onClick={() => setFirst(addMonths(first, 1))}>
          Next<span className="sr-only"> month</span>
        </Button>
      </div>
      {away.error && <Notice kind="error">{messageOf(away.error)}</Notice>}
      {away.isPending && <Loading />}
      {away.data?.length === 0 && (
        <p className="rounded-xl border border-dashed border-line py-12 text-center text-sm text-muted">Nobody is away this month.</p>
      )}
      {people.size > 0 && (
        <ul aria-label="People away" className="divide-y divide-line rounded-xl border border-line bg-white">
          {[...people].map(([id, { name, entries }]) => (
            <li key={id} className="px-5 py-3 text-sm sm:grid sm:grid-cols-[14rem_1fr] sm:items-center sm:gap-5">
              <div>
                <p className="font-medium">{name}</p>
                {entries.map((e) => (
                  <p key={e.id} className="text-muted">
                    {formatDates(e)}
                    {e.type && ` · ${e.type}`}
                  </p>
                ))}
              </div>
              <div aria-hidden className="relative mt-2 h-5 rounded bg-page sm:mt-0">
                {me.today >= first && me.today <= last && (
                  <span
                    className="absolute inset-y-0 w-px bg-danger"
                    style={{ left: `${((dayOf(me.today) - 0.5) / length) * 100}%` }}
                  />
                )}
                {entries.map((e) => (
                  <span
                    key={e.id}
                    className="absolute inset-y-1 rounded bg-accent"
                    style={{
                      left: `${((dayOf(e.startsOn) - 1) / length) * 100}%`,
                      width: `${((dayOf(e.endsOn) - dayOf(e.startsOn) + 1) / length) * 100}%`,
                    }}
                  />
                ))}
              </div>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
