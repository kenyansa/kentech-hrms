import type { LeaveBalanceRow, LeaveRequestRow, LeaveTypeRef } from '@hrms/shared';
import { Link } from 'react-router';
import { PageTitle, useSignedIn } from '../../components/app-layout.tsx';
import { Badge } from '../../components/badge.tsx';
import { DataTable } from '../../components/data-table.tsx';
import { formatDates } from '../../lib/format.ts';
import { LEAVE } from '../../lib/labels.ts';
import { toOptions, useGet } from '../../lib/options.ts';
import { useList } from '../../lib/use-list.ts';
import { LeaveTabs } from './leave-tabs.tsx';

const useTypes = () => useGet<LeaveTypeRef[]>('/leave/types').data ?? [];

const STATES = Object.entries(LEAVE).map(([state, [label]]) => [state, label] as const);

export function LeaveRequestsPage() {
  const me = useSignedIn();
  const list = useList<LeaveRequestRow>('/leave/requests', ['state', 'typeId']);
  return (
    <>
      <PageTitle title="Leave requests" intro="The latest dates are first." />
      <LeaveTabs me={me} />
      <DataTable
        label="Leave requests"
        list={list}
        empty="No leave has been asked for yet."
        searchLabel="Search by name"
        filters={[
          { name: 'state', all: 'Every status', options: STATES },
          { name: 'typeId', all: 'Every kind', options: toOptions(useTypes()) },
        ]}
        columns={[
          {
            title: 'Person',
            cell: (r) => (
              <Link to={`/app/leave/requests/${r.id}`} className="font-medium text-accent underline">
                {r.employee.name}
              </Link>
            ),
          },
          { title: 'Leave', cell: (r) => r.type.name },
          { title: 'Dates', cell: (r) => <span className="whitespace-nowrap">{formatDates(r)}</span> },
          { title: 'Days', cell: (r) => r.days },
          { title: 'Status', cell: (r) => <Badge tone={LEAVE[r.state][1]}>{LEAVE[r.state][0]}</Badge> },
        ]}
      />
    </>
  );
}

export function BalancesPage() {
  const me = useSignedIn();
  const types = useTypes().filter((t) => t.hasBalance);
  const list = useList<LeaveBalanceRow>('/leave/balances', ['typeId']);
  const [first, ...others] = types;
  return (
    <>
      <PageTitle title="Leave balances" intro="Days, as they stand today." />
      <LeaveTabs me={me} />
      <DataTable
        label="Leave balances"
        list={list}
        empty="Nobody is here yet."
        searchLabel="Search by name"
        filters={[{ name: 'typeId', all: first?.name ?? 'Annual leave', options: toOptions(others) }]}
        columns={[
          {
            title: 'Person',
            cell: (r) => (
              <Link to={`/app/people/${r.id}/leave`} className="font-medium text-accent underline">
                {r.name}
              </Link>
            ),
          },
          { title: 'To use', cell: (r) => <span className="font-medium">{r.available}</span> },
          { title: 'Balance', cell: (r) => r.balance },
          { title: 'Booked', cell: (r) => r.booked },
          { title: 'Waiting', cell: (r) => r.pending },
        ]}
      />
    </>
  );
}
