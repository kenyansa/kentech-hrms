import { useEffect, useRef } from 'react';
import { NavLink, useLocation } from 'react-router';
import { cn } from '../lib/cn.ts';

/** Links that look like tabs. Each one is a page with its own address. */
export function Tabs({ label, items }: { label: string; items: { to: string; label: string; end?: boolean }[] }) {
  const nav = useRef<HTMLElement>(null);
  const { pathname } = useLocation();
  // On a phone the current tab may be further along than the screen shows.
  useEffect(() => {
    nav.current?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'center' });
  }, [pathname]);
  return (
    <nav ref={nav} aria-label={label} className="relative mb-8 flex gap-1 overflow-x-auto border-b border-line">
      {items.map(({ to, label: text, end }) => (
        <NavLink
          key={to}
          to={to}
          end={end}
          className={({ isActive }) =>
            cn(
              'min-h-11 border-b-2 border-transparent px-4 py-2.5 text-sm font-medium whitespace-nowrap text-muted -outline-offset-2 hover:text-ink',
              isActive && 'border-accent text-ink',
            )
          }
        >
          {text}
        </NavLink>
      ))}
    </nav>
  );
}
