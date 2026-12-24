import type { ReactNode } from 'react';
import { cn } from '../lib/cn.ts';

/** A message about something that just happened. Screen readers announce it. */
export function Notice({ kind = 'info', children }: { kind?: 'info' | 'error' | 'warn'; children: ReactNode }) {
  return (
    <div
      role={kind === 'error' ? 'alert' : 'status'}
      className={cn('rounded-lg px-4 py-3 text-sm', {
        'bg-accent-soft text-accent-deep': kind === 'info',
        'bg-danger-soft text-danger': kind === 'error',
        'bg-warn-soft text-warn': kind === 'warn',
      })}
    >
      {children}
    </div>
  );
}

export function Loading() {
  return (
    <p role="status" className="py-12 text-center text-sm text-muted">
      Loading…
    </p>
  );
}
