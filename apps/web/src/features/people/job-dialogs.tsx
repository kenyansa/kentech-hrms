import { type EmployeeView, jobChangeInput, loginInput, NEXT_STATUSES, type PersonRef, statusChangeInput } from '@hrms/shared';
import { useWatch } from 'react-hook-form';
import { Field, SelectField, TextArea } from '../../components/field.tsx';
import { finish, FormDialog } from '../../components/form-dialog.tsx';
import { api } from '../../lib/api.ts';
import { LEAVING, STATUS } from '@hrms/shared/labels';
import { type Option, optionsOf, toOptions, useGet, useOrganisation, usePeople } from '../../lib/options.ts';
import { useApiForm } from '../../lib/use-api-form.ts';

interface Props {
  employee: EmployeeView;
  onClose: () => void;
}
interface DatedProps extends Props {
  today: string;
}

export function JobDialog({ employee: e, today, onClose }: DatedProps) {
  const org = useOrganisation();
  const people = usePeople();
  const form = useApiForm(
    jobChangeInput,
    {
      effectiveDate: today,
      reason: '',
      branchId: e.branch?.id ?? '',
      departmentId: e.department?.id ?? '',
      jobTitleId: e.jobTitle?.id ?? '',
      managerId: e.manager?.id ?? '',
    },
    async (values) => {
      await api.post(`/employees/${e.id}/job`, values);
      finish(onClose, `${e.name}’s job has changed.`);
    },
  );
  const { register, errors } = form;
  return (
    <FormDialog
      title={`Change ${e.name}’s job`}
      description="The date can be in the past. The history keeps what was true before it."
      form={form}
      submit="Save change"
      onClose={onClose}
    >
      <SelectField label="Branch" none="None" options={toOptions(org.data?.branches)} {...register('branchId')} />
      <SelectField label="Department" none="None" options={toOptions(org.data?.departments)} {...register('departmentId')} />
      <SelectField label="Job title" none="None" options={toOptions(org.data?.jobTitles)} {...register('jobTitleId')} />
      <SelectField
        label="Manager"
        none="None"
        options={toOptions(people.data?.filter((p) => p.id !== e.id))}
        error={errors.managerId?.message}
        {...register('managerId')}
      />
      <Field label="From" type="date" error={errors.effectiveDate?.message} {...register('effectiveDate')} />
      <TextArea label="Reason" error={errors.reason?.message} {...register('reason')} />
    </FormDialog>
  );
}

export function StatusDialog({ employee: e, today, onClose }: DatedProps) {
  const people = usePeople();
  const choices = NEXT_STATUSES[e.status];
  const form = useApiForm(
    statusChangeInput,
    {
      status: choices[0],
      effectiveDate: today,
      reason: '',
      leavingReason: e.leavingReason ?? '',
      lastDay: e.lastDay ?? '',
      leavingNotes: e.leavingNotes ?? '',
      newManagerId: '',
    },
    async (values) => {
      await api.post(`/employees/${e.id}/status`, values);
      finish(onClose, `${e.name} is now: ${STATUS[values.status].toLowerCase()}.`);
    },
  );
  const { register, errors } = form;
  const status = useWatch({ control: form.control, name: 'status' });
  const leaving = status === 'notice' || status === 'exited';
  return (
    <FormDialog
      title={e.status === 'exited' ? `Rehire ${e.name}` : `Change ${e.name}’s status`}
      description={status === 'exited' ? 'Their access ends at once. Their record is kept.' : undefined}
      form={form}
      submit="Save change"
      onClose={onClose}
    >
      <SelectField
        label="New status"
        options={choices.map((s): Option => [s, STATUS[s]])}
        error={errors.status?.message}
        {...register('status')}
      />
      <Field label="From" type="date" error={errors.effectiveDate?.message} {...register('effectiveDate')} />
      <TextArea label="Reason for the change" error={errors.reason?.message} {...register('reason')} />
      {leaving && (
        <SelectField
          label="Reason for leaving"
          none="Choose one"
          options={optionsOf(LEAVING)}
          error={errors.leavingReason?.message}
          {...register('leavingReason')}
        />
      )}
      {status === 'notice' && (
        <Field label="Last day" type="date" error={errors.lastDay?.message} {...register('lastDay')} />
      )}
      {leaving && (
        <TextArea
          label="Leaving notes"
          hint="Only HR and owners see these."
          error={errors.leavingNotes?.message}
          {...register('leavingNotes')}
        />
      )}
      {status === 'exited' && e.reports > 0 && (
        <SelectField
          label="Who takes over their team?"
          none="Choose a person"
          hint={`${e.reports} ${e.reports === 1 ? 'person reports' : 'people report'} to them.`}
          options={toOptions(people.data?.filter((p) => p.id !== e.id))}
          error={errors.newManagerId?.message}
          {...register('newManagerId')}
        />
      )}
    </FormDialog>
  );
}

export function LoginDialog({ employee: e, onClose }: Props) {
  const users = useGet<(PersonRef & { email: string })[]>('/unlinked-users');
  const form = useApiForm(loginInput, { userId: '' }, async (values) => {
    await api.post(`/employees/${e.id}/login`, values);
    finish(onClose, values.userId ? `${e.name} is linked.` : `We sent ${e.name} an invitation.`);
  });
  return (
    <FormDialog
      title={`Give ${e.name} a login`}
      description={e.workEmail ? undefined : 'To send an invitation, add their work email first.'}
      form={form}
      submit="Give login"
      onClose={onClose}
    >
      <SelectField
        label="Login"
        none={`Invite ${e.workEmail ?? 'their work email'}`}
        options={(users.data ?? []).map((u): Option => [u.id, `${u.name} (${u.email})`])}
        hint="Or choose a user who already exists, such as yourself."
        {...form.register('userId')}
      />
    </FormDialog>
  );
}
