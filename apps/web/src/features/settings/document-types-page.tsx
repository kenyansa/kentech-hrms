import { documentTypeInput, type DocumentTypeView } from '@hrms/shared';
import { useState } from 'react';
import { PageTitle } from '../../components/app-layout.tsx';
import { Button } from '../../components/button.tsx';
import { CheckField, CheckGroup, Field, SelectField } from '../../components/field.tsx';
import { finish, FormDialog } from '../../components/form-dialog.tsx';
import { Loading, Notice } from '../../components/notice.tsx';
import { Section } from '../../components/section.tsx';
import { api, messageOf } from '../../lib/api.ts';
import { EMPLOYMENT } from '@hrms/shared/labels';
import { optionsOf, useGet } from '../../lib/options.ts';
import { useApiForm } from '../../lib/use-api-form.ts';
import { ArchiveDialog, ItemRow } from './organisation-page.tsx';

const noteOf = (t: DocumentTypeView) =>
  [
    t.requiredFor.length === 0
      ? 'Optional'
      : t.requiredFor.length === Object.keys(EMPLOYMENT).length
        ? 'Needed from everyone'
        : `Needed from: ${t.requiredFor.map((type) => EMPLOYMENT[type].toLowerCase()).join(', ')}`,
    t.expires && 'has an expiry date',
    t.aboutRelative && 'about a relative',
    t.visibility === 'hr_only' && 'only HR and owners see it',
  ]
    .filter(Boolean)
    .join(', ');

export function DocumentTypesPage() {
  const types = useGet<DocumentTypeView[]>('/document-types');
  const [editing, setEditing] = useState<{ item?: DocumentTypeView }>();
  const [archiving, setArchiving] = useState<DocumentTypeView>();
  return (
    <>
      <PageTitle title="Documents" intro="The kinds you keep, and who must provide them." />
      {types.error && <Notice kind="error">{messageOf(types.error)}</Notice>}
      {types.isPending && <Loading />}
      {types.data && (
        <Section title="Kinds of document" action={<Button onClick={() => setEditing({})}>Add a kind</Button>}>
          <ul className="divide-y divide-line">
            {types.data.map((item) => (
              <ItemRow
                key={item.id}
                name={item.name}
                note={noteOf(item)}
                onEdit={() => setEditing({ item })}
                onRemove={() => setArchiving(item)}
              />
            ))}
          </ul>
        </Section>
      )}
      {editing && <TypeDialog item={editing.item} onClose={() => setEditing(undefined)} />}
      {archiving && <ArchiveDialog path="/document-types" item={archiving} onClose={() => setArchiving(undefined)} />}
    </>
  );
}

function TypeDialog({ item, onClose }: { item?: DocumentTypeView; onClose: () => void }) {
  const form = useApiForm(
    documentTypeInput,
    {
      name: item?.name ?? '',
      requiredFor: item?.requiredFor ?? [],
      expires: item?.expires ?? false,
      visibility: item?.visibility ?? 'employee_and_hr',
      aboutRelative: item?.aboutRelative ?? false,
    },
    async (values) => {
      await (item ? api.put(`/document-types/${item.id}`, values) : api.post('/document-types', values));
      finish(onClose, 'Saved.');
    },
  );
  const { register, errors } = form;
  return (
    <FormDialog title={item ? `Edit ${item.name}` : 'Add a kind of document'} form={form} submit="Save" onClose={onClose}>
      <Field label="Name" autoComplete="off" error={errors.name?.message} {...register('name')} />
      <CheckGroup label="Needed from">
        {optionsOf(EMPLOYMENT).map(([value, label]) => (
          <CheckField key={value} label={label} value={value} {...register('requiredFor')} />
        ))}
      </CheckGroup>
      <SelectField
        label="Who can see it?"
        options={[
          ['employee_and_hr', 'The employee, HR and owners'],
          ['hr_only', 'Only HR and owners'],
        ]}
        {...register('visibility')}
      />
      <div>
        <CheckField label="It has an expiry date" {...register('expires')} />
        <CheckField label="It is about a relative" {...register('aboutRelative')} />
      </div>
    </FormDialog>
  );
}
