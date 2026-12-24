import { cva, type VariantProps } from 'class-variance-authority';
import type { ComponentProps } from 'react';
import { cn } from '../lib/cn.ts';

export const buttonStyle = cva(
  'inline-flex min-h-11 items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold transition-colors disabled:opacity-60 sm:min-h-10',
  {
    variants: {
      look: {
        primary: 'bg-accent text-white hover:bg-accent-deep',
        plain: 'border border-line bg-white text-ink hover:bg-page',
        quiet: 'text-accent hover:bg-accent-soft',
        bright: 'bg-mint text-ink-deep outline-mint hover:bg-white',
        danger: 'bg-danger text-white hover:bg-danger/90',
      },
    },
    defaultVariants: { look: 'primary' },
  },
);

type Props = ComponentProps<'button'> & VariantProps<typeof buttonStyle> & { busy?: boolean };

export function Button({ look, busy, className, children, ...props }: Props) {
  return (
    <button
      type="button"
      {...props}
      disabled={busy || props.disabled}
      aria-busy={busy}
      className={cn(buttonStyle({ look }), className)}
    >
      {children}
    </button>
  );
}
