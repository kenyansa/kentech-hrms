import { holidayInput, type HolidayView, scheduleInput, type ScheduleView } from '@hrms/shared';
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { useWatch } from 'react-hook-form';
import { PageTitle, useSignedIn } from '../../components/app-layout.tsx';
import { Button } from '../../components/button.tsx';
import { CheckField, CheckGroup, Field, SelectField } from '../../components/field.tsx';
import { ConfirmDialog, finish, FormDialog } from '../../components/form-dialog.tsx';
import { Loading, Notice } from '../../components/notice.tsx';
import { Empty, Section } from '../../components/section.tsx';
import { announce } from '../../lib/announce.ts';
import { api, messageOf } from '../../lib/api.ts';
import { formatDate } from '../../lib/format.ts';
import { DAYS } from '@hrms/shared/labels';
import { toOptions, useGet, useOrganisation } from '../../lib/options.ts';
import { refresh } from '../../lib/session.ts';
import { useApiForm } from '../../lib/use-api-form.ts';
import { ArchiveDialog, ItemRow } from './organisation-page.tsx';

export function WorkingDaysPage() {
  const org = useOrganisation();
  const holidays = useGet<HolidayView[]>('/holidays');
  const error = org.error ?? holidays.error;
  return (
    <>
      <PageTitle title="Working days" intro="Used to count leave days." />
      {error && <Notice kind="error">{messageOf(error)}</Notice>}
      {!error && !(org.data && holidays.data) && <Loading />}
      {org.data && holidays.data && (
        <div className="space-y-5">
          <Schedules items={org.data.schedules} />
          <Holidays items={holidays.data} branches={new Map(org.data.branches.map((b) => [b.id, b.name]))} />
        </div>
      )}
    </>
  );
}

function Schedules({ items }: { items: ScheduleView[] }) {
  const [editing, setEditing] = useState<{ item?: ScheduleView }>();
  const [archiving, setArchiving] = useState<ScheduleView>();
  return (
    <Section
      title="Working weeks"
      action={
        <Button look="plain" onClick={() => setEditing({})}>
          Add a working week
        </Button>
      }
    >
      <ul className="divide-y divide-line">
        {items.map((s) => (
          <ItemRow
            key={s.id}
            name={s.name}
            note={`${s.workDays.map((day) => DAYS[day - 1]).join(', ')}${s.isDefault ? '. For everyone without another one.' : ''}`}
            onEdit={() => setEditing({ item: s })}
            onRemove={s.isDefault ? undefined : () => setArchiving(s)}
          />
        ))}
      </ul>
      {editing && <ScheduleDialog item={editing.item} onClose={() => setEditing(undefined)} />}
      {archiving && <ArchiveDialog path="/schedules" item={archiving} onClose={() => setArchiving(undefined)} />}
    </Section>
  );
}

function ScheduleDialog({ item, onClose }: { item?: ScheduleView; onClose: () => void }) {
  const form = useApiForm(
    scheduleInput,
    { name: item?.name ?? '', workDays: item?.workDays ?? [1, 2, 3, 4, 5] },
    async (values) => {
      await (item ? api.put(`/schedules/${item.id}`, values) : api.post('/schedules', values));
      finish(onClose, 'Saved.');
    },
  );
  const days = useWatch({ control: form.control, name: 'workDays' });
  return (
    <FormDialog title={item ? `Edit ${item.name}` : 'Add a working week'} form={form} submit="Save" onClose={onClose}>
      <Field label="Name" autoComplete="off" error={form.errors.name?.message} {...form.register('name')} />
      <CheckGroup label="Working days" error={form.errors.workDays?.message}>
        {DAYS.map((name, i) => (
          <CheckField
            key={name}
            label={name}
            checked={days.includes(i + 1)}
            onChange={(event) =>
              form.setValue(
                'workDays',
                event.target.checked ? [...days, i + 1].sort() : days.filter((day) => day !== i + 1),
              )
            }
          />
        ))}
      </CheckGroup>
    </FormDialog>
  );
}

function Holidays({ items, branches }: { items: HolidayView[]; branches: Map<string, string> }) {
  const thisYear = Number(useSignedIn().today.slice(0, 4));
  const [year, setYear] = useState(thisYear);
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<HolidayView>();
  const fill = useMutation({
    mutationFn: () => api.post<{ added: number; recounted: number }>('/holidays/kenya', { year }),
    onSuccess: ({ added, recounted }) => {
      announce(added === 0 ? 'They were all here already.' : `Added ${added} holidays.${recountText(recounted)}`);
      void refresh();
    },
  });
  const shown = items.filter((h) => h.date.startsWith(String(year)));
  return (
    <Section
      title="Holidays"
      action={
        <Button look="plain" onClick={() => setAdding(true)}>
          Add a holiday
        </Button>
      }
    >
      <div className="mb-3 flex flex-wrap items-end gap-3">
        <SelectField
          label="Year"
          value={year}
          onChange={(event) => setYear(Number(event.target.value))}
          options={[-1, 0, 1, 2].map((n) => [String(thisYear + n), String(thisYear + n)] as const)}
        />
        <Button look="plain" busy={fill.isPending} onClick={() => fill.mutate()}>
          Add Kenya’s holidays for {year}
        </Button>
      </div>
      {fill.error && <Notice kind="error">{messageOf(fill.error)}</Notice>}
      <p className="text-sm text-muted">Idd-ul-Fitr and special holidays are announced each year, so add those yourself.</p>
      {shown.length === 0 && <Empty>None for {year} yet.</Empty>}
      <ul className="mt-2 divide-y divide-line">
        {shown.map((h) => (
          <ItemRow
            key={h.id}
            name={h.name}
            note={`${formatDate(h.date)}${h.branchId ? `, only ${branches.get(h.branchId) ?? 'an archived branch'}` : ''}`}
            onRemove={() => setRemoving(h)}
            removeLabel="Remove"
          />
        ))}
      </ul>
      {adding && <HolidayDialog year={year} onClose={() => setAdding(false)} />}
      {removing && (
        <ConfirmDialog
          title={`Remove ${removing.name}?`}
          text={`${formatDate(removing.date)} becomes a normal day. Leave on that day uses one more day.`}
          label="Remove"
          danger
          run={() => api.delete(`/holidays/${removing.id}`)}
          done={`${removing.name} is removed.`}
          onClose={() => setRemoving(undefined)}
        />
      )}
    </Section>
  );
}

/** Booked leave on a changed day is counted again. */
const recountText = (count: number) =>
  count === 0 ? '' : ` ${count} leave ${count === 1 ? 'request was' : 'requests were'} counted again.`;

function HolidayDialog({ year, onClose }: { year: number; onClose: () => void }) {
  const org = useOrganisation();
  const form = useApiForm(holidayInput, { name: '', date: `${year}-01-01`, branchId: '' }, async (values) => {
    const { recounted } = await api.post<{ recounted: number }>('/holidays', values);
    finish(onClose, `${values.name} is added.${recountText(recounted)}`);
  });
  const { register, errors } = form;
  return (
    <FormDialog title="Add a holiday" form={form} submit="Add holiday" onClose={onClose}>
      <Field label="Name" autoComplete="off" error={errors.name?.message} {...register('name')} />
      <Field label="Date" type="date" error={errors.date?.message} {...register('date')} />
      <SelectField label="Who has the day off?" none="Everyone" options={toOptions(org.data?.branches)} {...register('branchId')} />
    </FormDialog>
  );
}
