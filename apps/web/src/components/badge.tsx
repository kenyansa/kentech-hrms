import type { ReactNode } from 'react';
import { cn } from '../lib/cn.ts';

/** Always a word as well as a colour. */
export function Badge({ tone = 'plain', children }: { tone?: 'good' | 'warn' | 'bad' | 'plain'; children: ReactNode }) {
  return (
    <span
      className={cn('inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium whitespace-nowrap', {
        'bg-accent-soft text-accent-deep': tone === 'good',
        'bg-warn-soft text-warn': tone === 'warn',
        'bg-danger-soft text-danger': tone === 'bad',
        'bg-page text-muted ring-1 ring-line ring-inset': tone === 'plain',
      })}
    >
      {children}
    </span>
  );
}
