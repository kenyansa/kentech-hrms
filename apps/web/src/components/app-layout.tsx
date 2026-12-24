import type { Me, Permission } from '@hrms/shared';
import { BookUser, CalendarDays, ChartColumn, CircleCheck, Ellipsis, House, IdCard, LogOut, type LucideIcon, Receipt, Settings, UserRound, UsersRound, X } from 'lucide-react';
import { DropdownMenu } from 'radix-ui';
import type { ReactNode } from 'react';
import { Link, NavLink, Outlet, useOutletContext } from 'react-router';
import { announce, useAnnouncement } from '../lib/announce.ts';
import { cn } from '../lib/cn.ts';
import { useWaiting } from '../features/approvals/use-waiting.ts';
import { usesClaims } from '../features/claims/claim-tabs.tsx';
import { NotificationBell } from '../features/notifications/notifications.tsx';
import { can, seesOthers, signOut } from '../lib/session.ts';
import { Logo } from './logo.tsx';

interface NavItem {
  to: string;
  label: string;
  /** Shown to people who hold any of these. Without it, everyone sees it. */
  needs?: Permission[];
  /** For anything a permission alone cannot say. */
  when?: (me: Me) => boolean;
}

/** Later modules add one line here. */
const MAIN_NAV: (NavItem & { icon: LucideIcon })[] = [
  { to: '/app', label: 'Home', icon: House },
  { to: '/app/leave', label: 'Leave', icon: CalendarDays },
  { to: '/app/claims', label: 'Claims', icon: Receipt, when: usesClaims },
  { to: '/app/approvals', label: 'Approvals', icon: CircleCheck },
  { to: '/app/directory', label: 'Directory', icon: BookUser },
  { to: '/app/people', label: 'People', icon: UsersRound, when: seesOthers },
  { to: '/app/reports', label: 'Reports', icon: ChartColumn, needs: ['report.run'] },
  { to: '/app/profile', label: 'My profile', icon: IdCard, when: (me) => me.employeeId !== null },
  {
    to: '/app/settings',
    label: 'Settings',
    icon: Settings,
    needs: ['user.invite', 'role.manage', 'audit.read', 'company.settings', 'workflow.manage', 'policy.manage'],
  },
];

export const SETTINGS_NAV: NavItem[] = [
  { to: '/app/settings/users', label: 'Users', needs: ['user.invite'] },
  { to: '/app/settings/roles', label: 'Roles', needs: ['user.invite'] },
  { to: '/app/settings/company', label: 'Company', needs: ['company.settings'] },
  { to: '/app/settings/organisation', label: 'Organisation', needs: ['company.settings'] },
  { to: '/app/settings/working-days', label: 'Working days', needs: ['company.settings'] },
  { to: '/app/settings/leave', label: 'Leave', needs: ['policy.manage'] },
  { to: '/app/settings/claims', label: 'Claims', needs: ['policy.manage'] },
  { to: '/app/settings/documents', label: 'Documents', needs: ['company.settings'] },
  { to: '/app/settings/approvals', label: 'Approval steps', needs: ['workflow.manage'] },
  { to: '/app/settings/sign-ins', label: 'Sign-ins', needs: ['role.manage'] },
  { to: '/app/settings/audit-log', label: 'Audit log', needs: ['audit.read'] },
];

export const visible = <T extends NavItem>(items: T[], me: Me) =>
  items.filter(
    ({ needs, when }) => (!needs || needs.some((permission) => can(me, permission))) && (!when || when(me)),
  );

/** As many as fit across a phone. */
const PHONE_ITEMS = 5;

/** For pages inside the app, where someone is always signed in. */
export const useSignedIn = () => useOutletContext<Me>();

/** Side navigation on computers, bottom navigation on phones. */
export function AppLayout({ me }: { me: Me }) {
  const items = visible(MAIN_NAV, me);
  const waiting = useWaiting();
  // When there are too many for a phone, the last ones move into a menu there.
  const fits = items.length > PHONE_ITEMS ? PHONE_ITEMS - 1 : items.length;
  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[15rem_minmax(0,1fr)]">
      <a
        href="#content"
        className="sr-only z-50 rounded-lg bg-white px-4 py-2 focus:not-sr-only focus:fixed focus:top-3 focus:left-3"
      >
        Skip to content
      </a>
      <div className="flex items-center justify-between bg-ink px-5 py-3 text-white lg:sticky lg:top-0 lg:h-dvh lg:flex-col lg:items-stretch lg:px-4 lg:py-6">
        <div className="lg:px-2">
          <Logo dark />
        </div>
        <nav
          aria-label="Main"
          className="fixed inset-x-0 bottom-0 z-30 flex border-t border-white/10 bg-ink pb-[env(safe-area-inset-bottom)] lg:static lg:mt-10 lg:flex-1 lg:flex-col lg:gap-1 lg:border-0 lg:pb-0"
        >
          {items.map(({ to, label, icon: Icon }, i) => (
            <NavLink
              key={to}
              to={to}
              end={to === '/app'}
              className={({ isActive }) =>
                cn(
                  'relative flex min-h-14 flex-1 flex-col items-center justify-center gap-1 text-xs font-medium text-white/75 outline-mint hover:text-white lg:min-h-11 lg:flex-none lg:flex-row lg:justify-start lg:gap-3 lg:rounded-lg lg:px-3 lg:text-sm',
                  isActive && 'text-mint lg:bg-white/10',
                  i >= fits && 'max-lg:hidden',
                )
              }
            >
              <Icon size={20} aria-hidden />
              {label}
              {to === '/app/approvals' && waiting > 0 && (
                <span className="absolute top-1.5 ml-7 min-w-5 rounded-full bg-mint px-1.5 text-center text-xs font-semibold text-ink-deep lg:static lg:ml-auto">
                  <span className="sr-only">: waiting for you, </span>
                  {waiting}
                </span>
              )}
            </NavLink>
          ))}
          {fits < items.length && <MoreMenu items={items.slice(fits)} />}
        </nav>
        <div className="flex flex-wrap items-center gap-1 lg:border-t lg:border-white/10 lg:px-2 lg:pt-4">
          <div className="hidden w-full pb-1 lg:block">
            <p className="truncate text-sm font-semibold">{me.name}</p>
            <p className="truncate text-xs text-white/70">{me.company.name}</p>
          </div>
          <NotificationBell />
          <NavLink
            to="/app/account"
            aria-label="My account"
            title="My account"
            className="grid size-11 place-items-center rounded-lg text-white/75 outline-mint hover:bg-white/10 hover:text-white"
          >
            <UserRound size={20} aria-hidden />
          </NavLink>
          <button
            type="button"
            aria-label="Sign out"
            title="Sign out"
            onClick={() => void signOut()}
            className="grid size-11 place-items-center rounded-lg text-white/75 outline-mint hover:bg-white/10 hover:text-white"
          >
            <LogOut size={20} aria-hidden />
          </button>
        </div>
      </div>
      <main id="content" tabIndex={-1} className="px-5 pt-8 pb-28 outline-none sm:px-8 lg:px-12 lg:py-10">
        <div className="mx-auto max-w-5xl">
          <Outlet context={me} />
        </div>
      </main>
      <Announcement />
    </div>
  );
}

const MoreMenu = ({ items }: { items: typeof MAIN_NAV }) => (
  <DropdownMenu.Root>
    <DropdownMenu.Trigger className="flex min-h-14 flex-1 flex-col items-center justify-center gap-1 text-xs font-medium text-white/75 outline-mint lg:hidden">
      <Ellipsis size={20} aria-hidden />
      More
    </DropdownMenu.Trigger>
    <DropdownMenu.Portal>
      <DropdownMenu.Content align="end" sideOffset={8} className="z-40 min-w-48 rounded-lg bg-white p-1 shadow-xl">
        {items.map(({ to, label, icon: Icon }) => (
          <DropdownMenu.Item key={to} asChild>
            <Link to={to} className="flex min-h-11 items-center gap-3 rounded-md px-3 text-sm data-highlighted:bg-page">
              <Icon size={20} aria-hidden />
              {label}
            </Link>
          </DropdownMenu.Item>
        ))}
      </DropdownMenu.Content>
    </DropdownMenu.Portal>
  </DropdownMenu.Root>
);

/** The live region is always there, because screen readers miss one that appears with its message. */
function Announcement() {
  const message = useAnnouncement();
  return (
    <div
      role="status"
      className="pointer-events-none fixed inset-x-0 bottom-20 z-60 flex justify-center px-5 lg:bottom-6"
    >
      {message && (
        <p className="pointer-events-auto flex items-center gap-2 rounded-lg bg-ink py-1 pr-1 pl-4 text-sm font-medium text-white shadow-xl">
          {message}
          <button
            type="button"
            aria-label="Close message"
            onClick={() => announce('')}
            className="grid size-10 place-items-center rounded-md outline-mint hover:bg-white/10"
          >
            <X size={16} aria-hidden />
          </button>
        </p>
      )}
    </div>
  );
}

export function PageTitle({ title, intro, action }: { title: string; intro?: string; action?: ReactNode }) {
  return (
    <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <title>{`${title} · KenTech HRMS`}</title>
      <div>
        <h1 className="text-2xl">{title}</h1>
        {intro && <p className="mt-1 text-sm text-muted">{intro}</p>}
      </div>
      {action}
    </header>
  );
}
