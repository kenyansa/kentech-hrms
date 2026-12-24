import { documentDecisionInput } from '@hrms/shared';
import { useState } from 'react';
import { Button, buttonStyle } from '../../components/button.tsx';
import { Dialog } from '../../components/dialog.tsx';
import { TextArea } from '../../components/field.tsx';
import { ConfirmDialog, finish, FormDialog } from '../../components/form-dialog.tsx';
import { api } from '../../lib/api.ts';
import { useApiForm } from '../../lib/use-api-form.ts';

interface Props {
  document: { id: string; title: string };
  canCheck: boolean;
  onClose: () => void;
}

/** Shows the file, with the decision beside it for those who check documents. */
export function DocumentDialog({ document, canCheck, onClose }: Props) {
  const [deciding, setDeciding] = useState<'verified' | 'rejected'>();
  const url = `/api/v1/documents/${document.id}/file`;
  if (deciding === 'verified') {
    return (
      <ConfirmDialog
        title="Verify this document?"
        text={`${document.title}. It counts towards their complete record.`}
        label="Verify"
        run={() => api.post(`/documents/${document.id}/decision`, { decision: 'verified', reason: '' })}
        done="Document verified."
        onClose={onClose}
      />
    );
  }
  if (deciding === 'rejected') return <RejectDialog document={document} onClose={onClose} />;
  return (
    <Dialog title={document.title} wide onClose={onClose}>
      <iframe
        src={url}
        title={document.title}
        className="h-[55dvh] w-full rounded-lg border border-line bg-page"
      />
      <div className="mt-4 flex flex-wrap justify-end gap-3">
        <a href={`${url}?download=1`} className={buttonStyle({ look: 'plain' })}>
          Download
        </a>
        {canCheck && (
          <>
            <Button look="danger" onClick={() => setDeciding('rejected')}>
              Reject
            </Button>
            <Button onClick={() => setDeciding('verified')}>Verify</Button>
          </>
        )}
      </div>
    </Dialog>
  );
}

function RejectDialog({ document, onClose }: Omit<Props, 'canCheck'>) {
  const form = useApiForm(documentDecisionInput, { decision: 'rejected', reason: '' }, async (values) => {
    await api.post(`/documents/${document.id}/decision`, values);
    finish(onClose, 'Document rejected.');
  });
  return (
    <FormDialog title="Reject this document" description={document.title} form={form} submit="Reject" onClose={onClose}>
      <TextArea
        label="Reason"
        hint="They see this, so say what to send instead."
        error={form.errors.reason?.message}
        {...form.register('reason')}
      />
    </FormDialog>
  );
}
