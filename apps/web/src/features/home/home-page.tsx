import type { Page } from '@hrms/shared';
import { Link } from 'react-router';
import { PageTitle, useSignedIn } from '../../components/app-layout.tsx';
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
