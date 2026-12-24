import { useMutation } from '@tanstack/react-query';
import type { ReactNode, SyntheticEvent } from 'react';
import { announce } from '../lib/announce.ts';
import { type ApiError, messageOf } from '../lib/api.ts';
import { refresh } from '../lib/session.ts';
import { Button } from './button.tsx';
import { Dialog } from './dialog.tsx';
import { Notice } from './notice.tsx';

/** Closes a dialog after a change, says what happened and loads the page's data again. */
export function finish(onClose: () => void, message: string) {
  onClose();
  announce(message);
  void refresh();
}

interface FormDialogProps {
  title: string;
  description?: string;
  /** From `useApiForm`. */
  form: { onSubmit: (event: SyntheticEvent) => Promise<void>; error?: ApiError | string; busy: boolean };
  submit: string;
  onClose: () => void;
  children: ReactNode;
}

export function FormDialog({ title, description, form, submit, onClose, children }: FormDialogProps) {
  return (
    <Dialog title={title} description={description} onClose={onClose}>
      <form onSubmit={(event) => void form.onSubmit(event)} noValidate className="space-y-5">
        {children}
        {form.error && (
          <Notice kind="error">{typeof form.error === 'string' ? form.error : messageOf(form.error)}</Notice>
        )}
        <Button type="submit" busy={form.busy} className="w-full">
          {submit}
        </Button>
      </form>
    </Dialog>
  );
}

interface ConfirmDialogProps {
  title: string;
  text: string;
  label: string;
  danger?: boolean;
  run: () => Promise<unknown>;
  done: string;
  onClose: () => void;
}

export function ConfirmDialog({ title, text, label, danger, run, done, onClose }: ConfirmDialogProps) {
  const change = useMutation({ mutationFn: run, onSuccess: () => finish(onClose, done) });
  return (
    <Dialog title={title} description={text} onClose={onClose}>
      <div className="space-y-4">
        {change.error && <Notice kind="error">{messageOf(change.error)}</Notice>}
        <div className="flex justify-end gap-3">
          <Button look="plain" onClick={onClose}>
            Cancel
          </Button>
          <Button look={danger ? 'danger' : 'primary'} busy={change.isPending} onClick={() => change.mutate()}>
            {label}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
