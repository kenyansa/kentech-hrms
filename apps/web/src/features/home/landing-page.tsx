import { Link } from 'react-router';
import { buttonStyle } from '../../components/button.tsx';
import { Logo } from '../../components/logo.tsx';
import { cn } from '../../lib/cn.ts';

export function LandingPage() {
  return (
    <div className="relative flex min-h-dvh flex-col overflow-hidden bg-ink text-white">
      <title>KenTech HRMS</title>
      <header className="relative z-10 mx-auto flex w-full max-w-6xl items-center justify-between px-5 py-6">
        <Logo dark />
        <Link to="/sign-in" className="rounded px-3 py-2 text-sm font-semibold outline-mint hover:text-mint">
          Sign in
        </Link>
      </header>
      <main className="relative z-10 mx-auto grid w-full max-w-6xl flex-1 items-center gap-12 px-5 pb-20 lg:grid-cols-[7fr_5fr]">
        <div>
          <h1 className="text-5xl leading-[1.05] font-bold sm:text-6xl">Where happy teams thrive.</h1>
          <p className="mt-6 max-w-lg text-lg text-white/80">
            One place for your company’s people, with each person seeing only what their role allows.
          </p>
          <Link
            to="/sign-up"
            className={cn(buttonStyle({ look: 'bright' }), 'mt-10 px-6 text-base')}
          >
            Set up your company
          </Link>
        </div>
        <img src="/logo-mark.svg" alt="" className="mx-auto w-48 lg:w-full lg:max-w-sm" />
      </main>
    </div>
  );
}
