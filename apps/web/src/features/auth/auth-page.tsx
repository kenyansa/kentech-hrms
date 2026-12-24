import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { Logo } from '../../components/logo.tsx';

/** The frame around every page before the app itself. */
export function AuthPage({ title, intro, children }: { title: string; intro?: ReactNode; children: ReactNode }) {
  return (
    <div className="grid min-h-dvh lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
      <aside className="relative hidden overflow-hidden bg-ink p-12 lg:flex lg:flex-col lg:justify-between">
        <Link to="/" className="relative self-start rounded">
          <Logo dark />
        </Link>
        <img
          src="/logo-mark.svg"
          alt=""
          className="pointer-events-none absolute -right-40 bottom-24 size-[30rem] rotate-6 opacity-25"
        />
        <p className="relative max-w-xs font-display text-3xl leading-tight font-semibold text-white">
          Where happy teams thrive.
        </p>
      </aside>
      <main className="flex flex-col px-5 py-8 sm:px-10 lg:justify-center">
        <Link to="/" className="mb-10 self-start rounded lg:hidden">
          <Logo />
        </Link>
        <title>{`${title} · KenTech HRMS`}</title>
        <div className="mx-auto w-full max-w-md">
          <h1 className="text-2xl">{title}</h1>
          {intro && <p className="mt-2 text-sm text-muted">{intro}</p>}
          <div className="mt-8 space-y-5">{children}</div>
        </div>
      </main>
    </div>
  );
}

export const TextLink = ({ to, children }: { to: string; children: ReactNode }) => (
  <Link to={to} className="font-semibold text-accent underline-offset-4 hover:underline">
    {children}
  </Link>
);
