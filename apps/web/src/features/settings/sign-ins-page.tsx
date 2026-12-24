import type { SignInView } from '@hrms/shared';
import { PageTitle } from '../../components/app-layout.tsx';
import { Badge } from '../../components/badge.tsx';
import { type Column, DataTable } from '../../components/data-table.tsx';
import { formatDateTime } from '../../lib/format.ts';
import { useList } from '../../lib/use-list.ts';

const OUTCOME = {
  signed_in: <Badge tone="good">Signed in</Badge>,
  wrong_password: <Badge tone="bad">Wrong password</Badge>,
  wrong_code: <Badge tone="bad">Wrong code</Badge>,
};

/** A rough name for the browser, such as "Chrome on Windows". */
function browserName(userAgent: string) {
  const browser = /Edg\/|OPR\/|Firefox\/|Chrome\/|Safari\//.exec(userAgent)?.[0];
  const system = /Android|iPhone|iPad|Windows|Mac OS|Linux/.exec(userAgent)?.[0];
  const names: Record<string, string> = { 'Edg/': 'Edge', 'OPR/': 'Opera', 'Mac OS': 'Mac' };
  // Edge and Opera also say Chrome, so look for them first.
  const special = /Edg\/|OPR\//.exec(userAgent)?.[0] ?? browser;
  const parts = [special && (names[special] ?? special.replace('/', '')), system && (names[system] ?? system)];
  return parts.filter(Boolean).join(' on ') || 'Unknown';
}

export const signInColumns: Column<SignInView>[] = [
  { title: 'When', cell: (e) => <span className="whitespace-nowrap">{formatDateTime(e.at)}</span> },
  { title: 'Person', cell: (e) => e.name },
  { title: 'Result', cell: (e) => OUTCOME[e.outcome] },
  { title: 'Browser', cell: (e) => browserName(e.userAgent) },
  { title: 'Address', cell: (e) => <span className="font-mono text-xs">{e.ip}</span> },
];

export function SignInsPage() {
  const list = useList<SignInView>('/sign-ins');
  return (
    <>
      <PageTitle title="Sign-ins" intro="Everyone’s sign-ins and failed attempts." />
      <DataTable
        label="Sign-ins"
        list={list}
        columns={signInColumns}
        empty="No sign-ins yet."
        searchLabel="Search by name"
      />
    </>
  );
}
