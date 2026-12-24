import {
  documentUploadInput,
  type DocumentTypeView,
  type DocumentView,
  type EmployeeDocuments,
  type FamilyView,
  FILE_TYPES,
  MAX_FILE_BYTES,
} from '@hrms/shared';
import { useState } from 'react';
import { useWatch } from 'react-hook-form';
import { Badge } from '../../components/badge.tsx';
import { Button } from '../../components/button.tsx';
import { Field, SelectField } from '../../components/field.tsx';
import { finish, FormDialog } from '../../components/form-dialog.tsx';
import { Loading, Notice } from '../../components/notice.tsx';
import { Empty, Section } from '../../components/section.tsx';
import { api, messageOf } from '../../lib/api.ts';
import { formatDate, formatDateTime } from '../../lib/format.ts';
import { DOCUMENT } from '@hrms/shared/labels';
import { toOptions, useGet } from '../../lib/options.ts';
import { useApiForm } from '../../lib/use-api-form.ts';
import { DocumentDialog } from './document-dialog.tsx';
import { useEmployee } from './record-page.tsx';

const titleOf = (d: DocumentView) => (d.person ? `${d.type.name} for ${d.person.name}` : d.type.name);

export function DocumentsTab() {
  const { id, canEdit, isMe } = useEmployee();
  const documents = useGet<EmployeeDocuments>(`/employees/${id}/documents`);
  const [showing, setShowing] = useState<DocumentView>();
  const [uploading, setUploading] = useState<{ replaces?: DocumentView }>();
  if (documents.error) return <Notice kind="error">{messageOf(documents.error)}</Notice>;
  if (!documents.data) return <Loading />;

  const { required, documents: all } = documents.data;
  const current = all.filter((d) => !d.replaced);
  const older = all.filter((d) => d.replaced);
  const missing = required.filter((r) => !r.done);
  const canUpload = isMe || canEdit;
  return (
    <div className="space-y-5">
      {required.length > 0 && (
        <Notice kind={missing.length > 0 ? 'warn' : 'info'}>
          {missing.length === 0
            ? 'Every required document is verified.'
            : `${required.length - missing.length} of ${required.length} required documents are verified. Still needed: ${missing.map((m) => m.name).join(', ')}.`}
        </Notice>
      )}
      <Section title="Documents" action={canUpload && <Button onClick={() => setUploading({})}>Upload</Button>}>
        {current.length === 0 ? (
          <Empty>Nothing uploaded yet.</Empty>
        ) : (
          <ul className="divide-y divide-line">
            {current.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3 text-sm">
                <div className="min-w-48 flex-1">
                  <p className="font-medium">{titleOf(d)}</p>
                  <p className="text-muted">
                    Uploaded {formatDateTime(d.uploadedAt)} by {d.uploadedBy}
                    {d.expiresOn && ` · Expires ${formatDate(d.expiresOn)}`}
                  </p>
                  {d.rejectionReason && <p className="text-danger">{d.rejectionReason}</p>}
                </div>
                <Badge tone={DOCUMENT[d.state][1]}>{DOCUMENT[d.state][0]}</Badge>
                <div className="flex gap-1">
                  <Button look="quiet" onClick={() => setShowing(d)}>
                    {d.canCheck ? 'Check' : 'View'}
                    <span className="sr-only"> {titleOf(d)}</span>
                  </Button>
                  {canUpload && (
                    <Button look="quiet" onClick={() => setUploading({ replaces: d })}>
                      Replace<span className="sr-only"> {titleOf(d)}</span>
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Section>
      {older.length > 0 && (
        <details className="rounded-xl border border-line bg-white p-5 text-sm">
          <summary className="cursor-pointer font-medium">Older versions</summary>
          <ul className="mt-3 divide-y divide-line">
            {older.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center justify-between gap-3 py-2">
                {titleOf(d)}, version {d.version}, {formatDateTime(d.uploadedAt)}
                <Button look="quiet" onClick={() => setShowing(d)}>
                  View
                  <span className="sr-only">
                    {' '}
                    {titleOf(d)}, version {d.version}
                  </span>
                </Button>
              </li>
            ))}
          </ul>
        </details>
      )}
      {showing && (
        <DocumentDialog
          document={{ id: showing.id, title: titleOf(showing) }}
          canCheck={showing.canCheck}
          onClose={() => setShowing(undefined)}
        />
      )}
      {uploading && <UploadDialog id={id} replaces={uploading.replaces} onClose={() => setUploading(undefined)} />}
    </div>
  );
}

function UploadDialog({ id, replaces, onClose }: { id: string; replaces?: DocumentView; onClose: () => void }) {
  const types = useGet<DocumentTypeView[]>('/document-types');
  const family = useGet<FamilyView>(`/employees/${id}/family`);
  const [file, setFile] = useState<File>();
  const form = useApiForm(
    documentUploadInput,
    { typeId: replaces?.type.id ?? '', personId: replaces?.person?.id ?? '', replacesId: replaces?.id ?? '', expiresOn: '', fileName: '' },
    async (values) => {
      const query = Object.entries(values).flatMap(([name, value]) => (value === null ? [] : [[name, value]]));
      await api.upload(`/employees/${id}/documents?${new URLSearchParams(query)}`, file!);
      finish(onClose, 'Uploaded. HR will check it.');
    },
  );
  const { register, errors } = form;
  const typeId = useWatch({ control: form.control, name: 'typeId' });
  const type = types.data?.find((t) => t.id === typeId);
  const choose = (chosen?: File) => {
    const problem = !chosen
      ? 'Choose a file'
      : !(FILE_TYPES as readonly string[]).includes(chosen.type)
        ? 'Choose a PDF, JPEG or PNG file'
        : chosen.size > MAX_FILE_BYTES
          ? 'Choose a file of 10 MB or less'
          : undefined;
    setFile(problem ? undefined : chosen);
    form.setValue('fileName', problem ? '' : (chosen?.name ?? ''));
    if (problem) form.setError('fileName', { message: problem });
    else form.clearErrors('fileName');
  };
  return (
    <FormDialog title={replaces ? `Replace ${titleOf(replaces)}` : 'Upload a document'} form={form} submit="Upload" onClose={onClose}>
      {!replaces && (
        <SelectField
          label="Kind of document"
          none="Choose one"
          options={toOptions(types.data)}
          error={errors.typeId?.message}
          {...register('typeId')}
        />
      )}
      {type?.aboutRelative && !replaces && (
        <SelectField
          label="Who is it about?"
          none="Not in the list"
          hint="Add people on the Family tab."
          options={toOptions(family.data?.people)}
          {...register('personId')}
        />
      )}
      {type?.expires && (
        <Field label="Expires on" type="date" error={errors.expiresOn?.message} {...register('expiresOn')} />
      )}
      <Field
        label="File"
        type="file"
        accept={FILE_TYPES.join(',')}
        hint="A PDF, JPEG or PNG of up to 10 MB."
        error={errors.fileName && (errors.fileName.type === 'too_small' ? 'Choose a file' : errors.fileName.message)}
        className="py-2"
        onChange={(event) => choose(event.target.files?.[0])}
      />
    </FormDialog>
  );
}
