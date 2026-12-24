import { zodResolver } from '@hookform/resolvers/zod';
import { useState } from 'react';
import { type DefaultValues, type FieldValues, type Path, useForm } from 'react-hook-form';
import type { z } from 'zod';
import { ApiError, messageOf } from './api.ts';

/**
 * A form that checks the shared Zod rules, sends itself, and shows the API's errors by the right
 * field. `send` also gets only the values that the person changed.
 */
export function useApiForm<In extends FieldValues, Out extends object>(
  schema: z.ZodType<Out, In>,
  defaultValues: DefaultValues<In>,
  send: (values: Out, changed: Partial<Out>) => Promise<unknown>,
) {
  const form = useForm<In, unknown, Out>({ resolver: zodResolver(schema), defaultValues });
  const { isSubmitting, errors, dirtyFields } = form.formState;
  const [error, setError] = useState<ApiError | string>();

  const onSubmit = form.handleSubmit(async (values) => {
    setError(undefined);
    const changed = Object.fromEntries(Object.entries(values).filter(([name]) => name in dirtyFields));
    try {
      await send(values, changed as Partial<Out>);
    } catch (err) {
      const fields = err instanceof ApiError ? Object.entries(err.fields).filter(([name]) => name in values) : [];
      for (const [name, message] of fields) form.setError(name as Path<In>, { message }, { shouldFocus: true });
      if (fields.length === 0) setError(err instanceof ApiError ? err : messageOf(err));
    }
  });
  return { ...form, onSubmit, error, busy: isSubmitting, errors };
}
