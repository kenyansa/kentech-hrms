import { categoryInput, type CategoryView, claimSettingsInput, type ClaimSetup, formatMoney, limitText } from '@hrms/shared';
import { useState } from 'react';
import { PageTitle } from '../../components/app-layout.tsx';
import { Button } from '../../components/button.tsx';
import { Field } from '../../components/field.tsx';
import { finish, FormDialog } from '../../components/form-dialog.tsx';
import { Loading, Notice } from '../../components/notice.tsx';
import { Section } from '../../components/section.tsx';
import { api, messageOf } from '../../lib/api.ts';
import { useGet } from '../../lib/options.ts';
import { useApiForm } from '../../lib/use-api-form.ts';
import { ArchiveDialog, ItemRow } from './organisation-page.tsx';

function noteOf(c: CategoryView, currency: string) {
  const limits = limitText(c, currency) || 'no limit';
  const receipt =
    c.receiptAbove === null ? 'receipt optional' : c.receiptAbove === 0 ? 'receipt needed' : `receipt needed above ${formatMoney(c.receiptAbove, currency)}`;
  return `${limits[0]!.toUpperCase()}${limits.slice(1)}, ${receipt}`;
}

export function ClaimSettingsPage() {
  const setup = useGet<ClaimSetup>('/claims/setup');
  const [editing, setEditing] = useState<{ item?: CategoryView }>();
  const [archiving, setArchiving] = useState<CategoryView>();
  const [ageing, setAgeing] = useState(false);
  const s = setup.data;
  return (
    <>
      <PageTitle title="Claims" intro="What people can claim for. Changes apply to claims sent from now on." />
      {setup.error && <Notice kind="error">{messageOf(setup.error)}</Notice>}
      {setup.isPending && <Loading />}
      {s && (
        <div className="space-y-5">
          <Section title="Categories" action={<Button onClick={() => setEditing({})}>Add a category</Button>}>
            <ul className="divide-y divide-line">
              {s.categories.map((item) => (
                <ItemRow key={item.id} name={item.name} note={noteOf(item, s.currency)} onEdit={() => setEditing({ item })} onRemove={() => setArchiving(item)} />
              ))}
            </ul>
          </Section>
          <Section
            title="Old expenses"
            action={
              <Button look="plain" onClick={() => setAgeing(true)}>
                Change
              </Button>
            }
          >
            <p className="text-sm">Approvers are warned about expenses older than {s.maxAgeDays} days.</p>
          </Section>
        </div>
      )}
      {editing && s && <CategoryDialog item={editing.item} currency={s.currency} onClose={() => setEditing(undefined)} />}
      {archiving && <ArchiveDialog path="/expense-categories" item={archiving} onClose={() => setArchiving(undefined)} />}
      {ageing && s && <AgeDialog days={s.maxAgeDays} onClose={() => setAgeing(false)} />}
    </>
  );
}

const typed = (cents: number | null | undefined) => (cents === null || cents === undefined ? '' : formatMoney(cents));

function CategoryDialog({ item, currency, onClose }: { item?: CategoryView; currency: string; onClose: () => void }) {
  const form = useApiForm(
    categoryInput,
    {
      name: item?.name ?? '',
      lineLimit: typed(item?.lineLimit),
      dayLimit: typed(item?.dayLimit),
      monthLimit: typed(item?.monthLimit),
      receiptAbove: item ? typed(item.receiptAbove) : '0',
    },
    async (values) => {
      await (item ? api.put(`/expense-categories/${item.id}`, values) : api.post('/expense-categories', values));
      finish(onClose, 'Saved.');
    },
  );
  const { register, errors } = form;
  const money = { inputMode: 'decimal', autoComplete: 'off' } as const;
  return (
    <FormDialog
      title={item ? `Edit ${item.name}` : 'Add a category'}
      description={`Amounts are in ${currency}. Leave a limit empty for none.`}
      form={form}
      submit="Save"
      onClose={onClose}
    >
      <Field label="Name" autoComplete="off" error={errors.name?.message} {...register('name')} />
      <Field label="Limit for each expense" {...money} error={errors.lineLimit?.message} {...register('lineLimit')} />
      <Field label="Limit for a day" {...money} error={errors.dayLimit?.message} {...register('dayLimit')} />
      <Field label="Limit for a month" {...money} error={errors.monthLimit?.message} {...register('monthLimit')} />
      <Field
        label="A receipt is needed above"
        hint="0 means always. Empty means never."
        {...money}
        error={errors.receiptAbove?.message}
        {...register('receiptAbove')}
      />
    </FormDialog>
  );
}

function AgeDialog({ days, onClose }: { days: number; onClose: () => void }) {
  const form = useApiForm(claimSettingsInput, { maxAgeDays: String(days) }, async (values) => {
    await api.put('/claims/settings', values);
    finish(onClose, 'Saved.');
  });
  return (
    <FormDialog title="Old expenses" form={form} submit="Save" onClose={onClose}>
      <Field label="Warn after this many days" inputMode="numeric" error={form.errors.maxAgeDays?.message} {...form.register('maxAgeDays')} />
    </FormDialog>
  );
}
