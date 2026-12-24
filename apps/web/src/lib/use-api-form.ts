import { zodResolver } from '@hookform/resolvers/zod';
import { useState } from 'react';
import { type DefaultValues, type FieldValues, type Path, useForm } from 'react-hook-form';
import type { z } from 'zod';
import { ApiError, messageOf } from './api.ts';

/** A form that checks the shared Zod rules, sends itself, and shows the API's errors by the right field. */
export function useApiForm<T extends FieldValues>(
  schema: z.ZodType<T, T>,
  defaultValues: DefaultValues<T>,
  send: (values: T) => Promise<unknown>,
) {
  const form = useForm<T>({ resolver: zodResolver(schema), defaultValues });
  const [error, setError] = useState<ApiError | string>();

  const onSubmit = form.handleSubmit(async (values) => {
    setError(undefined);
    try {
      await send(values);
    } catch (err) {
      const fields = err instanceof ApiError ? Object.entries(err.fields).filter(([name]) => name in values) : [];
      for (const [name, message] of fields) form.setError(name as Path<T>, { message }, { shouldFocus: true });
      if (fields.length === 0) setError(err instanceof ApiError ? err : messageOf(err));
    }
  });
  return { ...form, onSubmit, error, busy: form.formState.isSubmitting, errors: form.formState.errors };
}
