import { Link } from 'react-router';
import { PageTitle, useSignedIn } from '../../components/app-layout.tsx';
import { can } from '../../lib/session.ts';

export function HomePage() {
  const me = useSignedIn();
  const next = [
    can(me, 'user.invite') && {
      to: '/app/settings/users',
      title: 'Invite your team',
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
