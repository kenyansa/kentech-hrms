import { type ComponentProps, useId } from 'react';
import { cn } from '../lib/cn.ts';

type Props = ComponentProps<'input'> & { label: string; hint?: string; error?: string };

/** A labelled text input. Works with React Hook Form's `register`. */
export function Field({ label, hint, error, className, ...props }: Props) {
  const id = useId();
  const note = error ?? hint;
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-sm font-medium">
        {label}
      </label>
      <input
        id={id}
        aria-invalid={error ? true : undefined}
        aria-describedby={note ? `${id}-note` : undefined}
        className={cn(
          'block min-h-11 w-full rounded-lg border border-field bg-white px-3 text-base sm:text-sm',
          error && 'border-danger',
          className,
        )}
        {...props}
      />
      {note && (
        <p id={`${id}-note`} className={cn('mt-1.5 text-sm', error ? 'text-danger' : 'text-muted')}>
          {note}
        </p>
      )}
    </div>
  );
}
