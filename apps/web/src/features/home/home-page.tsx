import { type AwayEntry, type ClaimRow, type EmployeeDocuments, formatDays, formatMoney, type HomeFigures, type LeaveBalance, type LeaveRequestRow, type Page } from '@hrms/shared';
import { CLAIM } from '@hrms/shared/labels';
import { Link } from 'react-router';
import { PageTitle, useSignedIn } from '../../components/app-layout.tsx';
import { Badge } from '../../components/badge.tsx';
import { Loading, Notice } from '../../components/notice.tsx';
import { Empty, Section } from '../../components/section.tsx';
import { messageOf } from '../../lib/api.ts';
import { formatDate, formatDates } from '../../lib/format.ts';
import { useGet } from '../../lib/options.ts';
import { can } from '../../lib/session.ts';
import { useWaiting } from '../approvals/use-waiting.ts';

export function HomePage() {
  const me = useSignedIn();
  const waiting = useWaiting();
  const checks = can(me, 'document.verify');
  const toCheck = useGet<Page<unknown>>('/documents/to-check', checks).data?.total ?? 0;
  const next = [
    waiting > 0 && {
      to: '/app/approvals',
      title: waiting === 1 ? '1 request waits for you' : `${waiting} requests wait for you`,
      text: 'Approve them, or send them back.',
    },
    toCheck > 0 && {
      to: '/app/people/to-check',
      title: toCheck === 1 ? '1 document to check' : `${toCheck} documents to check`,
      text: 'Verify them, or say what is wrong.',
    },
    me.employeeId !== null && {
      to: '/app/profile',
      title: 'Keep your record up to date',
      text: 'Your details, documents, emergency contacts and beneficiaries.',
    },
    can(me, 'employee.write') && {
      to: '/app/people',
      title: 'Your people',
      text: 'Add employees and look after their records. Set up departments and job titles in Settings first.',
    },
    can(me, 'user.invite') && {
      to: '/app/settings/users',
      title: 'Invite people to sign in',
      text: 'Each person gets a link by email and chooses their own password.',
    },
    can(me, 'audit.read') && {
      to: '/app/settings/audit-log',
      title: 'See what has changed',
      text: 'The audit log records who did what, and when.',
    },
    {
      to: '/app/account',
      title: 'Check your account',
      text: me.twoFactorOn ? 'See your recent sign-ins.' : 'Turn on two-factor login and see your recent sign-ins.',
    },
  ].filter((item) => item !== false);
  return (
    <>
      <PageTitle title={`Hello, ${me.name.split(' ')[0]}`} intro={`${me.company.name} · ${me.roles.join(', ')}`} />
      <div className="mb-5 grid grid-cols-1 gap-5 lg:grid-cols-2">
        {me.employeeId && <MyLeave employeeId={me.employeeId} today={me.today} />}
        <AwayToday today={me.today} />
        {me.employeeId && <Mine employeeId={me.employeeId} currency={me.company.currency} />}
        {can(me, 'report.run') && <Figures />}
      </div>
      <ul className="divide-y divide-line rounded-xl border border-line bg-white">
        {next.map((item) => (
          <li key={item.to}>
            <Link to={item.to} className="block px-5 py-4 hover:bg-page">
              <span className="font-semibold">{item.title}</span>
              <span className="mt-0.5 block text-sm text-muted">{item.text}</span>
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}

const link = 'text-sm font-semibold text-accent underline';

function MyLeave({ employeeId, today }: { employeeId: string; today: string }) {
  const balances = useGet<LeaveBalance[]>(`/employees/${employeeId}/leave`);
  const requests = useGet<Page<LeaveRequestRow>>(`/leave/requests?employeeId=${employeeId}&state=approved`);
  const next = requests.data?.items.filter((r) => r.endsOn >= today).at(-1);
  return (
    <Section title="Your leave" action={<Link to="/app/leave" className={link}>See all</Link>}>
      {balances.isPending && <Loading />}
      <dl className="divide-y divide-line text-sm">
        {balances.data
          ?.filter((b) => b.available !== null)
          .map((b) => (
            <div key={b.type.id} className="flex justify-between gap-4 py-2">
              <dt>{b.type.name}</dt>
              <dd className="font-medium">{formatDays(b.available ?? 0)}</dd>
            </div>
          ))}
      </dl>
      {next && (
        <p className="border-t border-line pt-3 text-sm">
          Next: {next.type.name.toLowerCase()}, {formatDates(next)}.
        </p>
      )}
    </Section>
  );
}

function AwayToday({ today }: { today: string }) {
  const away = useGet<AwayEntry[]>(`/leave/away?from=${today}&to=${today}`);
  const shown = away.data?.slice(0, 6) ?? [];
  const more = (away.data?.length ?? 0) - shown.length;
  return (
    <Section title="Away today" action={<Link to="/app/leave/away" className={link}>See the month</Link>}>
      {away.isPending && <Loading />}
      {away.data?.length === 0 && <Empty>Nobody you work with.</Empty>}
      <ul className="divide-y divide-line text-sm">
        {shown.map((e) => (
          <li key={e.id} className="flex justify-between gap-4 py-2">
            <span>{e.employee.name}</span>
            <span className="text-muted">{e.half ? `This ${e.half}` : `Until ${formatDate(e.endsOn)}`}</span>
          </li>
        ))}
      </ul>
      {more > 0 && <p className="pt-2 text-sm text-muted">And {more} more.</p>}
    </Section>
  );
}

/** Their own claims and documents that still need something. */
function Mine({ employeeId, currency }: { employeeId: string; currency: string }) {
  const claims = useGet<Page<ClaimRow>>('/claims?mine=1');
  const documents = useGet<EmployeeDocuments>(`/employees/${employeeId}/documents`);
  const open = claims.data?.items.filter((c) => !['paid', 'rejected', 'withdrawn'].includes(c.state)).slice(0, 4) ?? [];
  const missing = documents.data?.required.filter((r) => !r.done) ?? [];
  return (
    <Section title="Your claims and documents">
      {(claims.isPending || documents.isPending) && <Loading />}
      <ul className="divide-y divide-line text-sm">
        {open.map((c) => (
          <li key={c.id} className="flex items-center justify-between gap-4 py-2">
            <span className="min-w-0">
              <Link to={`/app/claims/${c.id}`} className="font-medium break-words text-accent underline">
                {c.title}
              </Link>
              <span className="block text-muted">{formatMoney(c.approvedTotal ?? c.total, currency)}</span>
            </span>
            <Badge tone={CLAIM[c.state][1]}>{CLAIM[c.state][0]}</Badge>
          </li>
        ))}
        {missing.length > 0 && (
          <li className="py-2">
            <Link to="/app/profile/documents" className="font-medium text-accent underline">
              Documents still needed
            </Link>
            <span className="block text-muted">{missing.map((m) => m.name).join(', ')}</span>
          </li>
        )}
      </ul>
      {claims.data && documents.data && open.length + missing.length === 0 && <Empty>Nothing is waiting.</Empty>}
    </Section>
  );
}

/** Figures for managers, HR and Finance. Each opens the report it comes from. */
function Figures() {
  const { data, error, isPending } = useGet<HomeFigures>('/reports/figures');
  return (
    <>
      <Section title="At a glance" action={<Link to="/app/reports" className={link}>All reports</Link>}>
        {isPending && <Loading />}
        {error && <Notice kind="error">{messageOf(error)}</Notice>}
        <ul className="divide-y divide-line text-sm">
          {data?.figures.map(({ report, label, value }) => (
            <li key={report}>
              <Link to={`/app/reports/standard/${report}`} className="flex min-h-11 items-center justify-between gap-4 py-2 hover:bg-page">
                <span className="text-accent underline">{label}</span>
                <span className="font-semibold">{value}</span>
              </Link>
            </li>
          ))}
        </ul>
      </Section>
      {data?.spending && (
        <Section title="Claimed this month" action={<Link to="/app/reports/standard/claims_by_category" className={link}>See the report</Link>}>
          {data.spending.length === 0 && <Empty>No claims yet.</Empty>}
          <dl className="divide-y divide-line text-sm">
            {data.spending.slice(0, 6).map(({ name, amount }) => (
              <div key={name} className="flex justify-between gap-4 py-2">
                <dt>{name}</dt>
                <dd className="font-medium">{amount}</dd>
              </div>
            ))}
          </dl>
        </Section>
      )}
    </>
  );
}
