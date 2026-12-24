import {
  addMonths,
  formatDays,
  type GrantBatchView,
  type GrantPreviewRow,
  leaveGrantPreviewInput,
  type LeaveTypeRef,
} from '@hrms/shared';
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import type { z } from 'zod';
import { PageTitle, useSignedIn } from '../../components/app-layout.tsx';
import { Badge } from '../../components/badge.tsx';
import { Button, buttonStyle } from '../../components/button.tsx';
import { DataTable } from '../../components/data-table.tsx';
import { Dialog } from '../../components/dialog.tsx';
import { Field, SelectField } from '../../components/field.tsx';
import { finish } from '../../components/form-dialog.tsx';
import { Loading, Notice } from '../../components/notice.tsx';
import { api, messageOf } from '../../lib/api.ts';
import { formatDate } from '../../lib/format.ts';
import { EMPLOYMENT } from '../../lib/labels.ts';
import { optionsOf, toOptions, useGet, useOrganisation } from '../../lib/options.ts';
import { useApiForm } from '../../lib/use-api-form.ts';
import { useList } from '../../lib/use-list.ts';
import { LeaveTabs } from './leave-tabs.tsx';

export function GrantsPage() {
  const me = useSignedIn();
  const list = useList<GrantBatchView>('/leave/grants');
  const [reversing, setReversing] = useState<GrantBatchView>();
  return (
    <>
      <PageTitle
        title="Give days"
        intro="Days given to many people at once. Each one can be reversed."
        action={
          <Link to="/app/leave/grants/new" className={buttonStyle()}>
            Give days
          </Link>
        }
      />
      <LeaveTabs me={me} />
      <DataTable
        label="Days given"
        list={list}
        empty="No days have been given yet."
        columns={[
          {
            title: 'What',
            cell: (b) => (
              <>
                <span className="font-medium">
                  {formatDays(b.days)}, {b.type.toLowerCase()}
                </span>
                <span className="block text-muted">{b.reason}</span>
              </>
            ),
          },
          { title: 'People', cell: (b) => b.people },
          { title: 'From', cell: (b) => <span className="whitespace-nowrap">{formatDate(b.date)}</span> },
          { title: 'By', cell: (b) => b.by },
          {
            title: 'Status',
            cell: (b) =>
              b.reversedAt ? (
                <Badge>Reversed</Badge>
              ) : (
                <Button look="quiet" onClick={() => setReversing(b)}>
                  Reverse<span className="sr-only"> {b.reason}</span>
                </Button>
              ),
          },
        ]}
      />
      {reversing && <ReverseDialog batch={reversing} onClose={() => setReversing(undefined)} />}
    </>
  );
}

function ReverseDialog({ batch, onClose }: { batch: GrantBatchView; onClose: () => void }) {
  const url = `/leave/grants/${batch.id}/reversal`;
  const effect = useGet<GrantPreviewRow[]>(url);
  const reverse = useMutation({ mutationFn: () => api.post(url), onSuccess: () => finish(onClose, 'Reversed.') });
  const overdrawn = effect.data?.filter((r) => r.after < 0) ?? [];
  const error = effect.error ?? reverse.error;
  return (
    <Dialog title="Reverse these days?" description={`${batch.reason}. ${batch.people} people get their old balance back.`} onClose={onClose}>
      <div className="space-y-4">
        {error && <Notice kind="error">{messageOf(error)}</Notice>}
        {effect.isPending && <Loading />}
        {overdrawn.length > 0 && (
          <Notice kind="error">
            They have used the days, so this leaves them below zero: {overdrawn.map((r) => `${r.name} (${r.after})`).join(', ')}.
          </Notice>
        )}
        <div className="flex justify-end gap-3">
          <Button look="plain" onClick={onClose}>
            Cancel
          </Button>
          <Button look="danger" disabled={!effect.data} busy={reverse.isPending} onClick={() => reverse.mutate()}>
            Reverse
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

type Choice = z.output<typeof leaveGrantPreviewInput>;

/** First what to give and to whom, then a look at each person's balance before anything is saved. */
export function NewGrantPage() {
  const { today } = useSignedIn();
  const org = useOrganisation();
  const types = useGet<LeaveTypeRef[]>('/leave/types');
  const [preview, setPreview] = useState<{ choice: Choice; people: GrantPreviewRow[] }>();
  const form = useApiForm(
    leaveGrantPreviewInput,
    { typeId: '', days: NaN, date: today, expiresOn: '', reason: '', branchId: '', departmentId: '', employmentType: '' },
    async (choice) => setPreview({ choice, people: await api.post<GrantPreviewRow[]>('/leave/grants/preview', choice) }),
  );
  const { register, errors } = form;
  return (
    <>
      <Link to="/app/leave/grants" className="mb-3 inline-block py-1 text-sm text-accent underline">
        Days given before
      </Link>
      <PageTitle title="Give days" intro="You see each person’s balance before anything is saved." />
      {preview ? (
        <Preview {...preview} onBack={() => setPreview(undefined)} />
      ) : (
        <form
          noValidate
          onSubmit={(event) => void form.onSubmit(event)}
          className="max-w-xl space-y-5 rounded-xl border border-line bg-white p-5"
        >
          <SelectField
            label="Kind of leave"
            none="Choose a kind"
            options={toOptions(types.data?.filter((t) => t.hasBalance))}
            error={errors.typeId?.message}
            {...register('typeId')}
          />
          <div className="grid grid-cols-2 gap-3">
            <Field
              label="Days for each person"
              type="number"
              step="0.25"
              min="0"
              error={errors.days?.message}
              {...register('days', { valueAsNumber: true })}
            />
            <Field label="From" type="date" error={errors.date?.message} {...register('date')} />
          </div>
          <Field
            label="Last day to use them (optional)"
            type="date"
            min={today}
            max={addMonths(today, 60)}
            error={errors.expiresOn?.message}
            {...register('expiresOn')}
          />
          <Field label="Reason" hint="People see this beside the days." error={errors.reason?.message} {...register('reason')} />
          <fieldset className="grid gap-5 border-t border-line pt-5 sm:grid-cols-2">
            <legend className="sr-only">Who gets them</legend>
            <SelectField label="Branch" none="Every branch" options={toOptions(org.data?.branches)} {...register('branchId')} />
            <SelectField label="Department" none="Every department" options={toOptions(org.data?.departments)} {...register('departmentId')} />
            <SelectField label="Employment" none="Every kind" options={optionsOf(EMPLOYMENT)} {...register('employmentType')} />
          </fieldset>
          {form.error && <Notice kind="error">{messageOf(form.error)}</Notice>}
          <Button type="submit" busy={form.busy}>
            See who gets them
          </Button>
        </form>
      )}
    </>
  );
}

function Preview({ choice, people, onBack }: { choice: Choice; people: GrantPreviewRow[]; onBack: () => void }) {
  const navigate = useNavigate();
  const [key] = useState(() => crypto.randomUUID());
  const [left, setLeft] = useState(new Set<string>());
  const chosen = people.filter((p) => !left.has(p.id));
  const give = useMutation({
    mutationFn: () => {
      const { typeId, days, date, expiresOn, reason } = choice;
      return api.post('/leave/grants', { typeId, days, date, expiresOn, reason, employeeIds: chosen.map((p) => p.id) }, key);
    },
    onSuccess: () => finish(() => void navigate('/app/leave/grants'), `${formatDays(choice.days)} given to ${chosen.length} people.`),
  });
  const toggle = (id: string) => {
    const next = new Set(left);
    if (!next.delete(id)) next.add(id);
    setLeft(next);
  };
  return (
    <div className="space-y-4">
      {people.length === 0 ? (
        <Notice>Nobody matches, or their policy gives them no balance for this leave.</Notice>
      ) : (
        <>
          <p className="text-sm">
            {formatDays(choice.days)} each from {formatDate(choice.date)} for {chosen.length} of {people.length} people. Untick anyone
            who should not get them.
          </p>
          <ul
            aria-label="People who get the days"
            tabIndex={0}
            className="relative max-h-[55dvh] divide-y divide-line overflow-y-auto rounded-xl border border-line bg-white"
          >
            {people.map((p) => (
              <li key={p.id}>
                <label className="flex min-h-11 items-center gap-3 px-4 py-2 text-sm">
                  <input
                    type="checkbox"
                    className="size-5 shrink-0 accent-accent"
                    checked={!left.has(p.id)}
                    onChange={() => toggle(p.id)}
                  />
                  <span className="min-w-0 flex-1 font-medium">{p.name}</span>
                  <span className="whitespace-nowrap text-muted">
                    {p.before} to {left.has(p.id) ? p.before : p.after}
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </>
      )}
      {give.error && <Notice kind="error">{messageOf(give.error)}</Notice>}
      <div className="flex flex-wrap gap-3">
        <Button look="plain" onClick={onBack}>
          Back
        </Button>
        {people.length > 0 && (
          <Button busy={give.isPending} disabled={chosen.length === 0} onClick={() => give.mutate()}>
            Give {formatDays(choice.days)} to {chosen.length} {chosen.length === 1 ? 'person' : 'people'}
          </Button>
        )}
      </div>
    </div>
  );
}
