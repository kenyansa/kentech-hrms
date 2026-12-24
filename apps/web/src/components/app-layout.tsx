import type { Me, Permission } from '@hrms/shared';
import { House, LogOut, type LucideIcon, Settings, UserRound } from 'lucide-react';
import type { ReactNode } from 'react';
import { NavLink, Outlet, useOutletContext } from 'react-router';
import { cn } from '../lib/cn.ts';
import { can, signOut } from '../lib/session.ts';
import { Logo } from './logo.tsx';

interface NavItem {
  to: string;
  label: string;
  /** Shown to people who hold any of these. Without it, everyone sees it. */
  needs?: Permission[];
}

/** Later modules add one line here. */
const MAIN_NAV: (NavItem & { icon: LucideIcon })[] = [
  { to: '/app', label: 'Home', icon: House },
  { to: '/app/settings', label: 'Settings', icon: Settings, needs: ['user.invite', 'role.manage', 'audit.read'] },
  { to: '/app/account', label: 'My account', icon: UserRound },
];

export const SETTINGS_NAV: NavItem[] = [
  { to: '/app/settings/users', label: 'Users', needs: ['user.invite'] },
  { to: '/app/settings/roles', label: 'Roles', needs: ['user.invite'] },
  { to: '/app/settings/sign-ins', label: 'Sign-ins', needs: ['role.manage'] },
  { to: '/app/settings/audit-log', label: 'Audit log', needs: ['audit.read'] },
];

export const visible = <T extends NavItem>(items: T[], me: Me) =>
  items.filter(({ needs }) => !needs || needs.some((permission) => can(me, permission)));

/** For pages inside the app, where someone is always signed in. */
export const useSignedIn = () => useOutletContext<Me>();

/** Side navigation on computers, bottom navigation on phones. */
export function AppLayout({ me }: { me: Me }) {
  const items = visible(MAIN_NAV, me);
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
          {items.map(({ to, label, icon: Icon }) => (
            <NavLink
              key={to}
              to={to}
              end={to === '/app'}
              className={({ isActive }) =>
                cn(
                  'flex min-h-14 flex-1 flex-col items-center justify-center gap-1 text-xs font-medium text-white/75 outline-mint hover:text-white lg:min-h-11 lg:flex-none lg:flex-row lg:justify-start lg:gap-3 lg:rounded-lg lg:px-3 lg:text-sm',
                  isActive && 'text-mint lg:bg-white/10',
                )
              }
            >
              <Icon size={20} aria-hidden />
              {label}
            </NavLink>
          ))}
        </nav>
        <div className="flex items-center gap-3 lg:border-t lg:border-white/10 lg:px-2 lg:pt-4">
          <div className="hidden min-w-0 flex-1 lg:block">
            <p className="truncate text-sm font-semibold">{me.name}</p>
            <p className="truncate text-xs text-white/70">{me.company.name}</p>
          </div>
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
