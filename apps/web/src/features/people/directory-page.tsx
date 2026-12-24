import type { DirectoryEntry, OrgChartNode } from '@hrms/shared';
import { ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { PageTitle } from '../../components/app-layout.tsx';
import { Avatar } from '../../components/avatar.tsx';
import { ListView } from '../../components/data-table.tsx';
import { Loading, Notice } from '../../components/notice.tsx';
import { Tabs } from '../../components/tabs.tsx';
import { messageOf } from '../../lib/api.ts';
import { cn } from '../../lib/cn.ts';
import { toOptions, useGet, useOrganisation } from '../../lib/options.ts';
import { useList } from '../../lib/use-list.ts';

const TABS = [
  { to: '/app/directory', label: 'Everyone', end: true },
  { to: '/app/directory/chart', label: 'Org chart' },
];
const join = (...parts: (string | null)[]) => parts.filter(Boolean).join(' · ');

export function DirectoryPage() {
  const list = useList<DirectoryEntry>('/directory', ['departmentId', 'branchId']);
  const org = useOrganisation();
  return (
    <>
      <PageTitle title="Directory" intro="Everyone who works here, and how to reach them." />
      <Tabs label="Directory" items={TABS} />
      <ListView
        list={list}
        empty="Nobody has been added yet."
        searchLabel="Search by name, job, department or branch"
        filters={[
          { name: 'departmentId', all: 'Every department', options: toOptions(org.data?.departments) },
          { name: 'branchId', all: 'Every branch', options: toOptions(org.data?.branches) },
        ]}
      >
        {(people) => (
          <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {people.map((person) => (
              <li key={person.id} className="flex gap-4 rounded-xl border border-line bg-white p-4 text-sm">
                <Avatar person={person} />
                <div className="min-w-0">
                  <p className="font-semibold">{person.name}</p>
                  <p>{person.jobTitle}</p>
                  <p className="text-muted">{join(person.department, person.branch)}</p>
                  {person.workEmail && (
                    <a href={`mailto:${person.workEmail}`} className="block truncate py-1 text-accent underline">
                      {person.workEmail}
                    </a>
                  )}
                  {person.workPhone && (
                    <a href={`tel:${person.workPhone.replace(/\s/g, '')}`} className="block py-1 text-accent underline">
                      {person.workPhone}
                    </a>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </ListView>
    </>
  );
}

export function OrgChartPage() {
  return (
    <>
      <PageTitle title="Org chart" intro="Who reports to whom." />
      <Tabs label="Directory" items={TABS} />
      <Branch />
    </>
  );
}

/** One level, loaded when it is opened. */
function Branch({ under, name }: { under?: string; name?: string }) {
  const people = useGet<OrgChartNode[]>(`/org-chart${under ? `?under=${under}` : ''}`);
  if (people.error) return <Notice kind="error">{messageOf(people.error)}</Notice>;
  if (!people.data) return <Loading />;
  if (people.data.length === 0) return <p className="text-sm text-muted">Nobody has been added yet.</p>;
  return (
    <ul
      aria-label={name ? `People who report to ${name}` : 'People with no manager'}
      className={cn('space-y-2', under && 'mt-2 ml-3 border-l border-line pl-3 sm:ml-5 sm:pl-5')}
    >
      {people.data.map((person) => (
        // At the top, someone alone is the head of the company, so their team shows from the start.
        <Person key={person.id} person={person} startOpen={!under && people.data.length === 1} />
      ))}
    </ul>
  );
}

function Person({ person, startOpen }: { person: OrgChartNode; startOpen: boolean }) {
  const [open, setOpen] = useState(startOpen);
  const card = (
    <>
      <Avatar person={person} />
      <span className="min-w-0 flex-1 text-left text-sm">
        <span className="block font-semibold">{person.name}</span>
        <span className="block text-muted">{join(person.jobTitle, person.department)}</span>
      </span>
    </>
  );
  const style = 'flex w-full items-center gap-3 rounded-xl border border-line bg-white p-3 sm:max-w-md';
  if (person.reports === 0) {
    return (
      <li>
        <div className={style}>{card}</div>
      </li>
    );
  }
  return (
    <li>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className={cn(style, 'hover:bg-page')}>
        {card}
        <span className="text-sm text-muted">
          {person.reports}
          <span className="sr-only"> {person.reports === 1 ? 'person reports' : 'people report'} to them</span>
        </span>
        <ChevronRight size={18} aria-hidden className={cn('text-muted transition-transform', open && 'rotate-90')} />
      </button>
      {open && <Branch under={person.id} name={person.name} />}
    </li>
  );
}
