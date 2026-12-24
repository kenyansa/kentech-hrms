import { NavLink, Outlet } from 'react-router';
import { SETTINGS_NAV, useSignedIn, visible } from '../../components/app-layout.tsx';
import { cn } from '../../lib/cn.ts';

export function SettingsLayout() {
  const me = useSignedIn();
  return (
    <>
      <nav aria-label="Settings" className="mb-8 flex gap-1 overflow-x-auto border-b border-line">
        {visible(SETTINGS_NAV, me).map(({ to, label }) => (
          <NavLink
            key={to}
            to={to}
            className={({ isActive }) =>
              cn(
                'min-h-11 border-b-2 border-transparent px-4 py-2.5 text-sm font-medium whitespace-nowrap text-muted -outline-offset-2 hover:text-ink',
                isActive && 'border-accent text-ink',
              )
            }
          >
            {label}
          </NavLink>
        ))}
      </nav>
      <Outlet context={me} />
    </>
  );
}
