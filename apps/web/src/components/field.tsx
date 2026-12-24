import { type ComponentProps, type ReactNode, useId } from 'react';
import { cn } from '../lib/cn.ts';
import type { Option } from '../lib/options.ts';

interface Labels {
  label: string;
  hint?: string;
  error?: string;
}

const box = 'block min-h-11 w-full rounded-lg border border-field bg-white px-3 text-base sm:text-sm';

/** The label above, and the hint or error below, joined to the input for screen readers. */
function Labelled({
  label,
  hint,
  error,
  children,
}: Labels & { children: (input: { id: string; 'aria-invalid'?: true; 'aria-describedby'?: string }) => ReactNode }) {
  const id = useId();
  const note = error ?? hint;
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-sm font-medium">
        {label}
      </label>
      {children({
        id,
        'aria-invalid': error ? true : undefined,
        'aria-describedby': note ? `${id}-note` : undefined,
      })}
      {note && (
        <p id={`${id}-note`} className={cn('mt-1.5 text-sm', error ? 'text-danger' : 'text-muted')}>
          {note}
        </p>
      )}
    </div>
  );
}

/** A labelled text input. Works with React Hook Form's `register`, like the ones below. */
export const Field = ({ label, hint, error, className, ...props }: ComponentProps<'input'> & Labels) => (
  <Labelled label={label} hint={hint} error={error}>
    {(input) => <input {...input} className={cn(box, error && 'border-danger', className)} {...props} />}
  </Labelled>
);

export const TextArea = ({ label, hint, error, className, ...props }: ComponentProps<'textarea'> & Labels) => (
  <Labelled label={label} hint={hint} error={error}>
    {(input) => (
      <textarea rows={3} {...input} className={cn(box, 'py-2.5', error && 'border-danger', className)} {...props} />
    )}
  </Labelled>
);

type SelectProps = ComponentProps<'select'> & Labels & { options: readonly Option[]; none?: string };

/** `none` adds an empty first choice with that text. */
export const SelectField = ({ label, hint, error, options, none, className, ...props }: SelectProps) => (
  <Labelled label={label} hint={hint} error={error}>
    {(input) => (
      <select
        // Choices may load after the form opens. Starting again lets the form select the right one.
        key={options.length}
        {...input}
        className={cn(box, error && 'border-danger', className)}
        {...props}
      >
        {none !== undefined && <option value="">{none}</option>}
        {options.map(([value, text]) => (
          <option key={value} value={value}>
            {text}
          </option>
        ))}
      </select>
    )}
  </Labelled>
);

export const CheckField = ({ label, hint, ...props }: ComponentProps<'input'> & { label: string; hint?: string }) => (
  <label className="flex min-h-11 items-start gap-3 py-2 text-sm">
    <input type="checkbox" className="size-5 shrink-0 accent-accent" {...props} />
    <span>
      {label}
      {hint && <span className="block text-muted">{hint}</span>}
    </span>
  </label>
);

export const CheckGroup = ({ label, error, children }: Omit<Labels, 'hint'> & { children: ReactNode }) => (
  <fieldset>
    <legend className="mb-1 text-sm font-medium">{label}</legend>
    <div className="grid grid-cols-2 gap-x-4">{children}</div>
    {error && (
      <p role="alert" className="mt-1.5 text-sm text-danger">
        {error}
      </p>
    )}
  </fieldset>
);
