import {
  belowTheLaw,
  CARRY_OVER,
  formatDays,
  LEAVE_APPROVALS,
  leavePolicyEndInput,
  leavePolicyInput,
  type LeavePolicyView,
  type LeaveSetup,
  leaveTypeInput,
  type LeaveTypeView,
} from '@hrms/shared';
import { useMutation } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import { useFieldArray, useWatch } from 'react-hook-form';
import { Link } from 'react-router';
import { PageTitle, useSignedIn } from '../../components/app-layout.tsx';
import { Badge } from '../../components/badge.tsx';
import { Button } from '../../components/button.tsx';
import { CheckField, Field, SelectField, TextArea } from '../../components/field.tsx';
import { finish, FormDialog } from '../../components/form-dialog.tsx';
import { Loading, Notice } from '../../components/notice.tsx';
import { Empty, Section } from '../../components/section.tsx';
import { announce } from '../../lib/announce.ts';
import { api, messageOf } from '../../lib/api.ts';
import { formatDate } from '../../lib/format.ts';
import { EMPLOYMENT, LEAVE_EARNED, LEAVE_UNIT, MONTHS } from '@hrms/shared/labels';
import { optionsOf, toOptions, useGet, useOrganisation } from '../../lib/options.ts';
import { refresh } from '../../lib/session.ts';
import { useApiForm } from '../../lib/use-api-form.ts';

type Editing =
  | { kind: 'type'; type?: LeaveTypeView }
  | { kind: 'policy'; type: LeaveTypeView; policy?: LeavePolicyView }
  | { kind: 'end'; type: LeaveTypeView; policy: LeavePolicyView };

export function LeaveSettingsPage() {
  const { today } = useSignedIn();
  const setup = useGet<LeaveSetup>('/leave/setup');
  const org = useOrganisation();
  const [editing, setEditing] = useState<Editing>();
  const close = () => setEditing(undefined);
  const names = new Map([...(org.data?.branches ?? []), ...(org.data?.departments ?? [])].map((p) => [p.id, p.name]));
  const covers = (p: LeavePolicyView) =>
    [
      p.employmentType && EMPLOYMENT[p.employmentType],
      p.departmentId && (names.get(p.departmentId) ?? 'An archived department'),
      p.branchId && (names.get(p.branchId) ?? 'An archived branch'),
    ]
      .filter(Boolean)
      .join(', ') || 'Everyone';
  return (
    <>
      <PageTitle
        title="Leave"
        intro="Kinds of leave and who gets how much. Changes start on a date and never change past balances."
        action={<Button onClick={() => setEditing({ kind: 'type' })}>Add a kind of leave</Button>}
      />
      {setup.error && <Notice kind="error">{messageOf(setup.error)}</Notice>}
      {setup.isPending && <Loading />}
      {setup.data && (
        <div className="space-y-5">
          <LeaveYear setup={setup.data} />
          {setup.data.types.map((type) => (
            <Section
              key={type.id}
              title={type.name}
              action={
                <div className="flex flex-wrap items-center gap-1">
                  {!type.isActive && <Badge>Off</Badge>}
                  <Button look="quiet" onClick={() => setEditing({ kind: 'type', type })}>
                    Edit<span className="sr-only"> {type.name}</span>
                  </Button>
                  <Button look="quiet" onClick={() => setEditing({ kind: 'policy', type })}>
                    Add a policy<span className="sr-only"> to {type.name}</span>
                  </Button>
                </div>
              }
            >
              {type.policies.length === 0 && <Empty>Nobody gets this yet. Add a policy.</Empty>}
              <ul className="divide-y divide-line text-sm">
                {type.policies.map((p) => (
                  <li key={p.id} className="flex flex-wrap items-start justify-between gap-3 py-2.5">
                    <div className="min-w-0 flex-1">
                      <p className="font-medium">
                        {covers(p)}
                        {p.startsOn && p.startsOn > today && `, from ${formatDate(p.startsOn)}`}
                      </p>
                      <p className="text-muted">{inWords(p)}</p>
                      {p.legalReason && <p className="text-warn">Less than the law: {p.legalReason}</p>}
                    </div>
                    <div className="flex">
                      <Button look="quiet" onClick={() => setEditing({ kind: 'policy', type, policy: p })}>
                        Change<span className="sr-only"> the policy for {covers(p)}, {type.name}</span>
                      </Button>
                      {type.policies.length > 1 && (
                        <Button look="quiet" onClick={() => setEditing({ kind: 'end', type, policy: p })}>
                          End<span className="sr-only"> the policy for {covers(p)}, {type.name}</span>
                        </Button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </Section>
          ))}
        </div>
      )}
      <p className="mt-5 text-sm text-muted">
        Who approves leave is set in{' '}
        <Link to="/app/settings/approvals" className="text-accent underline">
          Approval steps
        </Link>
        . The starting policies follow the Employment Act 2007. Ask an employment lawyer before you rely on them.
      </p>
      {editing?.kind === 'type' && <TypeDialog type={editing.type} onClose={close} />}
      {editing?.kind === 'policy' && <PolicyDialog type={editing.type} policy={editing.policy} today={today} onClose={close} />}
      {editing?.kind === 'end' && <EndDialog policy={editing.policy} today={today} onClose={close} />}
    </>
  );
}

function inWords(p: LeavePolicyView) {
  const amount =
    p.earned === 'no_balance'
      ? 'No limit'
      : p.unit === 'calendar_months'
        ? `${formatDays(p.days, 'month')} each time`
        : `${formatDays(p.days, p.unit === 'working_days' ? 'working day' : 'calendar day')} ${p.earned === 'per_event' ? 'each time' : 'a year'}`;
  const carry =
    p.earned === 'per_event' || p.earned === 'no_balance'
      ? null
      : p.carryOver === 'none'
        ? 'unused days expire'
        : `${p.carryOver === 'limited' ? `up to ${formatDays(p.carryMax ?? 0)}` : 'unused days'} carried over${p.carryMonths === null ? '' : ` for ${formatDays(p.carryMonths, 'month')}`}`;
  return [
    amount,
    p.payBands.map((b) => `${b.days === null ? '' : `${formatDays(b.days)} at `}${b.percent}% pay`).join(', then '),
    carry,
    p.minServiceMonths > 0 && `after ${formatDays(p.minServiceMonths, 'month')} of service`,
    p.noticeDays > 0 && `${formatDays(p.noticeDays)} notice`,
    p.documentAfter !== null && (p.documentAfter === 0 ? 'document needed' : `document needed after ${formatDays(p.documentAfter)}`),
    p.approval === 'leave_hr' && 'HR also approves',
  ]
    .filter(Boolean)
    .join(' · ');
}

function LeaveYear({ setup }: { setup: LeaveSetup }) {
  const save = useMutation({
    mutationFn: (yearStartMonth: number) => api.put('/leave/settings', { yearStartMonth }),
    onSuccess: () => {
      announce('Saved.');
      void refresh();
    },
  });
  return (
    <Section title="Leave year">
      <div className="max-w-64">
        <SelectField
          label="Starts in"
          hint={setup.canChangeYear ? 'Choose before anyone takes leave.' : 'Fixed, because leave has been recorded.'}
          disabled={!setup.canChangeYear || save.isPending}
          options={MONTHS.map((name, i) => [String(i + 1), name] as const)}
          value={setup.yearStartMonth}
          onChange={(event) => save.mutate(Number(event.target.value))}
        />
      </div>
      {save.error && <Notice kind="error">{messageOf(save.error)}</Notice>}
    </Section>
  );
}

function TypeDialog({ type, onClose }: { type?: LeaveTypeView; onClose: () => void }) {
  const form = useApiForm(leaveTypeInput, { name: type?.name ?? '', isActive: type?.isActive ?? true }, async (values) => {
    await (type ? api.put(`/leave/types/${type.id}`, values) : api.post('/leave/types', values));
    finish(onClose, 'Saved.');
  });
  return (
    <FormDialog title={type ? `Edit ${type.name}` : 'Add a kind of leave'} form={form} submit="Save" onClose={onClose}>
      <Field label="Name" autoComplete="off" error={form.errors.name?.message} {...form.register('name')} />
      <CheckField label="People can ask for it" hint="Turning it off keeps its history." {...form.register('isActive')} />
    </FormDialog>
  );
}

function EndDialog({ policy, today, onClose }: { policy: LeavePolicyView; today: string; onClose: () => void }) {
  const form = useApiForm(leavePolicyEndInput, { startsOn: today }, async (values) => {
    await api.post(`/leave/policies/${policy.id}/end`, values);
    finish(onClose, 'The policy will end.');
  });
  return (
    <FormDialog
      title="End this policy"
      description="From that day, the next policy that covers these people applies. Days they have earned stay."
      form={form}
      submit="End policy"
      onClose={onClose}
    >
      <Field label="From" type="date" min={today} error={form.errors.startsOn?.message} {...form.register('startsOn')} />
    </FormDialog>
  );
}

const CARRY: Record<(typeof CARRY_OVER)[number], string> = {
  none: 'They expire',
  limited: 'Some carry over',
  unlimited: 'All carry over',
};
const APPROVAL: Record<(typeof LEAVE_APPROVALS)[number], string> = {
  leave: 'The usual steps for leave',
  leave_hr: 'The steps for leave that HR also approves',
};
const NEW_POLICY = {
  days: 0,
  unit: 'working_days',
  earned: 'yearly',
  joiners: 'share',
  payBands: [{ days: null, percent: 100 }],
  minServiceMonths: 0,
  sex: null,
  carryOver: 'none',
  carryMax: null,
  carryMonths: null,
  overdraw: 0,
  halfDays: false,
  noticeDays: 0,
  documentAfter: null,
  approval: 'leave',
  priority: 0,
  branchId: null,
  departmentId: null,
  employmentType: null,
} as const;

const number = { valueAsNumber: true } as const;
/** An empty box means "no limit" or "never". */
const optionalNumber = { setValueAs: (value: unknown) => (value === '' || value === null ? null : Number(value)) };

function PolicyDialog(props: { type: LeaveTypeView; policy?: LeavePolicyView; today: string; onClose: () => void }) {
  const { type, policy, today, onClose } = props;
  const org = useOrganisation();
  const old = policy ?? NEW_POLICY;
  const form = useApiForm(
    leavePolicyInput,
    {
      ...old,
      payBands: old.payBands.map((band) => ({ ...band })),
      sex: old.sex ?? '',
      branchId: old.branchId ?? '',
      departmentId: old.departmentId ?? '',
      employmentType: old.employmentType ?? '',
      startsOn: today,
      legalReason: policy?.legalReason ?? '',
    },
    async (values) => {
      await api.post(policy ? `/leave/policies/${policy.id}/versions` : `/leave/types/${type.id}/policies`, values);
      finish(onClose, 'Policy saved.');
    },
  );
  const { register, errors, control } = form;
  const bands = useFieldArray({ control, name: 'payBands' });
  const values = useWatch({ control });
  const checked = leavePolicyInput.safeParse(values);
  const below = checked.success ? belowTheLaw(type.law, checked.data) : [];
  const kept = values.earned !== 'per_event' && values.earned !== 'no_balance';
  return (
    <FormDialog
      title={policy ? `Change ${type.name.toLowerCase()}` : `Add a policy for ${type.name.toLowerCase()}`}
      description="Days already earned stay as they are."
      form={form}
      submit="Save policy"
      onClose={onClose}
    >
      <Field label="Applies from" type="date" min={today} error={errors.startsOn?.message} {...register('startsOn')} />
      <Group title="Who it covers">
        <SelectField label="Branch" none="Every branch" options={toOptions(org.data?.branches)} {...register('branchId')} />
        <SelectField label="Department" none="Every department" options={toOptions(org.data?.departments)} {...register('departmentId')} />
        <SelectField label="Employment" none="Every kind" options={optionsOf(EMPLOYMENT)} {...register('employmentType')} />
        <SelectField
          label="Sex"
          none="Anyone"
          options={[
            ['female', 'Female'],
            ['male', 'Male'],
          ]}
          {...register('sex')}
        />
        <Field
          label="Months of service first"
          type="number"
          min="0"
          error={errors.minServiceMonths?.message}
          {...register('minServiceMonths', number)}
        />
        <Field
          label="Priority"
          type="number"
          min="0"
          hint="When two policies cover someone, the higher one applies."
          error={errors.priority?.message}
          {...register('priority', number)}
        />
      </Group>
      <Group title="How much">
        <SelectField label="People get it" options={optionsOf(LEAVE_EARNED)} error={errors.earned?.message} {...register('earned')} />
        <SelectField label="Counted in" options={optionsOf(LEAVE_UNIT)} error={errors.unit?.message} {...register('unit')} />
        <Field
          label={kept ? 'Days a year' : values.unit === 'calendar_months' ? 'Months each time' : 'Days each time'}
          type="number"
          step="0.25"
          min="0"
          error={errors.days?.message}
          {...register('days', number)}
        />
        {values.earned === 'yearly' && (
          <SelectField
            label="New joiners get"
            options={[
              ['share', 'A share of the year'],
              ['full', 'The whole year’s days'],
            ]}
            {...register('joiners')}
          />
        )}
        {kept && (
          <Field
            label="Days below zero allowed"
            type="number"
            step="0.25"
            min="0"
            error={errors.overdraw?.message}
            {...register('overdraw', number)}
          />
        )}
      </Group>
      {kept && (
        <Group title="At the end of the year">
          <SelectField label="Unused days" options={optionsOf(CARRY)} {...register('carryOver')} />
          {values.carryOver === 'limited' && (
            <Field
              label="Most days to carry"
              type="number"
              step="0.25"
              min="0"
              error={errors.carryMax?.message}
              {...register('carryMax', optionalNumber)}
            />
          )}
          {values.carryOver !== 'none' && (
            <Field
              label="Months to use them"
              type="number"
              min="0"
              hint="Leave empty for no end."
              error={errors.carryMonths?.message}
              {...register('carryMonths', optionalNumber)}
            />
          )}
        </Group>
      )}
      <fieldset className="space-y-3 border-t border-line pt-4">
        <legend className="float-left mb-3 w-full text-sm font-semibold">Pay</legend>
        {bands.fields.map((band, i) => {
          const last = i === bands.fields.length - 1;
          return (
            <div key={band.id} className="clear-both grid grid-cols-2 items-end gap-3">
              {last ? (
                <p className="self-center text-sm">{i === 0 ? 'All days' : 'The rest'}</p>
              ) : (
                <Field
                  label={i === 0 ? 'First days' : 'Next days'}
                  type="number"
                  min="0"
                  error={errors.payBands?.[i]?.days?.message}
                  {...register(`payBands.${i}.days`, number)}
                />
              )}
              <Field
                label={`Percent of pay${last ? '' : `, part ${i + 1}`}`}
                type="number"
                min="0"
                max="100"
                error={errors.payBands?.[i]?.percent?.message}
                {...register(`payBands.${i}.percent`, number)}
              />
            </div>
          );
        })}
        <div className="flex gap-2">
          {bands.fields.length < 4 && (
            <Button look="quiet" onClick={() => bands.insert(0, { days: 7, percent: 100 })}>
              Add a part at another rate
            </Button>
          )}
          {bands.fields.length > 1 && (
            <Button look="quiet" onClick={() => bands.remove(0)}>
              Remove the first part
            </Button>
          )}
        </div>
      </fieldset>
      <Group title="Asking for it">
        <Field label="Days of notice" type="number" min="0" error={errors.noticeDays?.message} {...register('noticeDays', number)} />
        <Field
          label="Document after days"
          type="number"
          min="0"
          hint="0 for always. Empty for never."
          error={errors.documentAfter?.message}
          {...register('documentAfter', optionalNumber)}
        />
      </Group>
      <SelectField label="Approved by" options={optionsOf(APPROVAL)} {...register('approval')} />
      <CheckField label="Half days are allowed" {...register('halfDays')} />
      {below.length > 0 && (
        <div className="space-y-3">
          <Notice kind="warn">
            This gives less than the law. {below.join(' ')}
          </Notice>
          <TextArea
            label="Why is that right for these people?"
            hint="Kept in the audit log."
            error={errors.legalReason?.message}
            {...register('legalReason')}
          />
        </div>
      )}
    </FormDialog>
  );
}

const Group = ({ title, children }: { title: string; children: ReactNode }) => (
  <fieldset className="border-t border-line pt-4">
    <legend className="float-left mb-3 w-full text-sm font-semibold">{title}</legend>
    <div className="clear-both grid grid-cols-1 items-start gap-4 sm:grid-cols-2">{children}</div>
  </fieldset>
);
