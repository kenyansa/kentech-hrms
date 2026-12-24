import { departmentInput, type DepartmentView, type Named, namedInput } from '@hrms/shared';
import { type ReactNode, useState } from 'react';
import { PageTitle } from '../../components/app-layout.tsx';
import { Button } from '../../components/button.tsx';
import { Field, SelectField } from '../../components/field.tsx';
import { ConfirmDialog, finish, FormDialog } from '../../components/form-dialog.tsx';
import { Loading, Notice } from '../../components/notice.tsx';
import { Empty, Section } from '../../components/section.tsx';
import { api, messageOf } from '../../lib/api.ts';
import { type Option, useOrganisation } from '../../lib/options.ts';
import { useApiForm } from '../../lib/use-api-form.ts';

export function OrganisationPage() {
  const org = useOrganisation();
  return (
    <>
      <PageTitle title="Organisation" intro="Where people work and what they do. Archived names stay in job history." />
      {org.error && <Notice kind="error">{messageOf(org.error)}</Notice>}
      {org.isPending && <Loading />}
      {org.data && (
        <div className="space-y-5">
          <Departments items={org.data.departments} />
          <NamedList title="Branches" one="branch" path="/branches" items={org.data.branches} />
          <NamedList title="Job titles" one="job title" path="/job-titles" items={org.data.jobTitles} />
        </div>
      )}
    </>
  );
}

/** A name with its buttons. */
export function ItemRow({
  name,
  note,
  depth = 0,
  onEdit,
  onRemove,
  removeLabel = 'Archive',
}: {
  name: string;
  note?: ReactNode;
  depth?: number;
  onEdit?: () => void;
  onRemove?: () => void;
  removeLabel?: string;
}) {
  return (
    <li
      className="flex flex-wrap items-center justify-between gap-x-4 py-1.5 text-sm"
      style={{ paddingInlineStart: `${depth * 1.25}rem` }}
    >
      <span>
        <span className="font-medium">{name}</span>
        {note && <span className="block text-muted">{note}</span>}
      </span>
      <span className="flex gap-1">
        {onEdit && (
          <Button look="quiet" onClick={onEdit}>
            Edit<span className="sr-only"> {name}</span>
          </Button>
        )}
        {onRemove && (
          <Button look="quiet" onClick={onRemove}>
            {removeLabel}
            <span className="sr-only"> {name}</span>
          </Button>
        )}
      </span>
    </li>
  );
}

export const ArchiveDialog = ({ path, item, onClose }: { path: string; item: Named; onClose: () => void }) => (
  <ConfirmDialog
    title={`Archive ${item.name}?`}
    text="It can no longer be chosen. Anything that already uses it keeps it."
    label="Archive"
    danger
    run={() => api.delete(`${path}/${item.id}`)}
    done={`${item.name} is archived.`}
    onClose={onClose}
  />
);

function NamedList({ title, one, path, items }: { title: string; one: string; path: string; items: Named[] }) {
  const [editing, setEditing] = useState<{ item?: Named }>();
  const [archiving, setArchiving] = useState<Named>();
  return (
    <Section
      title={title}
      action={
        <Button look="plain" onClick={() => setEditing({})}>
          Add a {one}
        </Button>
      }
    >
      {items.length === 0 && <Empty>None yet.</Empty>}
      <ul className="divide-y divide-line">
        {items.map((item) => (
          <ItemRow
            key={item.id}
            name={item.name}
            onEdit={() => setEditing({ item })}
            onRemove={() => setArchiving(item)}
          />
        ))}
      </ul>
      {editing && <NameDialog one={one} path={path} item={editing.item} onClose={() => setEditing(undefined)} />}
      {archiving && <ArchiveDialog path={path} item={archiving} onClose={() => setArchiving(undefined)} />}
    </Section>
  );
}

function NameDialog({ one, path, item, onClose }: { one: string; path: string; item?: Named; onClose: () => void }) {
  const form = useApiForm(namedInput, { name: item?.name ?? '' }, async (values) => {
    await (item ? api.put(`${path}/${item.id}`, values) : api.post(path, values));
    finish(onClose, 'Saved.');
  });
  return (
    <FormDialog title={item ? `Edit ${item.name}` : `Add a ${one}`} form={form} submit="Save" onClose={onClose}>
      <Field label="Name" autoComplete="off" error={form.errors.name?.message} {...form.register('name')} />
    </FormDialog>
  );
}

/** Each department followed by those inside it, with how deep it is. */
function inOrder(items: DepartmentView[], parentId: string | null = null, depth = 0): (DepartmentView & { depth: number })[] {
  return items
    .filter((d) => d.parentId === parentId)
    .flatMap((d) => [{ ...d, depth }, ...inOrder(items, d.id, depth + 1)]);
}

function headcountOf({ headcount, approvedHeadcount: approved }: DepartmentView) {
  if (approved === null) return `${headcount} ${headcount === 1 ? 'person' : 'people'}`;
  const gap = approved - headcount;
  return `${headcount} of ${approved} approved${gap > 0 ? `, ${gap} vacant` : gap < 0 ? `, ${-gap} too many` : ''}`;
}

function Departments({ items }: { items: DepartmentView[] }) {
  const [editing, setEditing] = useState<{ item?: DepartmentView }>();
  const [archiving, setArchiving] = useState<DepartmentView>();
  return (
    <Section
      title="Departments"
      action={
        <Button look="plain" onClick={() => setEditing({})}>
          Add a department
        </Button>
      }
    >
      {items.length === 0 && <Empty>None yet.</Empty>}
      <ul className="divide-y divide-line">
        {inOrder(items).map((d) => (
          <ItemRow
            key={d.id}
            name={d.name}
            depth={d.depth}
            note={
headcountOf(d)
            }
            onEdit={() => setEditing({ item: d })}
            onRemove={() => setArchiving(d)}
          />
        ))}
      </ul>
      {editing && <DepartmentDialog item={editing.item} all={items} onClose={() => setEditing(undefined)} />}
      {archiving && <ArchiveDialog path="/departments" item={archiving} onClose={() => setArchiving(undefined)} />}
    </Section>
  );
}

function DepartmentDialog({ item, all, onClose }: { item?: DepartmentView; all: DepartmentView[]; onClose: () => void }) {
  const form = useApiForm(
    departmentInput,
    { name: item?.name ?? '', parentId: item?.parentId ?? '', approvedHeadcount: item?.approvedHeadcount ?? null },
    async (values) => {
      await (item ? api.put(`/departments/${item.id}`, values) : api.post('/departments', values));
      finish(onClose, 'Saved.');
    },
  );
  const { register, errors } = form;
  return (
    <FormDialog title={item ? `Edit ${item.name}` : 'Add a department'} form={form} submit="Save" onClose={onClose}>
      <Field label="Name" autoComplete="off" error={errors.name?.message} {...register('name')} />
      <SelectField
        label="Part of"
        none="No other department"
        options={all.filter((d) => d.id !== item?.id).map((d): Option => [d.id, d.name])}
        error={errors.parentId?.message}
        {...register('parentId')}
      />
      <Field
        label="Approved headcount"
        inputMode="numeric"
        hint="How many people it may have, with those in departments inside it. Leave empty for no limit."
        error={errors.approvedHeadcount?.message}
        {...register('approvedHeadcount', {
          setValueAs: (value: string | number | null) => (value === '' || value === null ? null : Number(value)),
        })}
      />
    </FormDialog>
  );
}
