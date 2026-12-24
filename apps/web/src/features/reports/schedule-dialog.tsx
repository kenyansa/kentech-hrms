import { type PersonRef, type ReportFormat, reportScheduleInput, type ReportSource, type ScheduleRow, WEEKDAY_OPTIONS } from '@hrms/shared';
import type { UseFormRegisterReturn } from 'react-hook-form';
import { CheckField, CheckGroup, Field, SelectField } from '../../components/field.tsx';
import { finish, FormDialog } from '../../components/form-dialog.tsx';
import { Loading, Notice } from '../../components/notice.tsx';
import { useSignedIn } from '../../components/app-layout.tsx';
import { api, messageOf } from '../../lib/api.ts';
import { type Option, useGet } from '../../lib/options.ts';
import { useApiForm } from '../../lib/use-api-form.ts';

const FREQUENCY: Option[] = [
  ['daily', 'Every day'],
  ['weekly', 'Every week'],
  ['monthly', 'Every month, on a set day'],
  ['last_working_day', 'On the last working day of each month'],
];
const FORMATS: [ReportFormat, string][] = [
  ['xlsx', 'Excel'],
  ['pdf', 'PDF'],
];

interface Props {
  name: string;
  source: ReportSource;
  /** The one to change. Without it, a new one is made. */
  schedule?: ScheduleRow;
  onClose: () => void;
}

export function ScheduleDialog({ name, source, schedule, onClose }: Props) {
  const me = useSignedIn();
  const { report } = source;
  const people = useGet<PersonRef[]>(`/reports/recipients?${report.kind === 'saved' ? `saved=${report.id}` : `standard=${report.kind === 'standard' ? report.key : ''}`}`);
  const able = people.data ?? [];
  const form = useApiForm(
    reportScheduleInput,
    {
      ...source,
      frequency: schedule?.frequency ?? 'weekly',
      weekday: schedule?.weekday ?? 1,
      monthDay: schedule?.monthDay ?? 1,
      time: schedule?.time ?? '07:00',
      format: schedule?.format ?? 'xlsx',
      recipientIds: schedule?.recipients.map((r) => r.id) ?? [me.id],
    },
    async (values) => {
      // Someone who has lost access is no longer in the list, so they cannot be unticked there.
      const body = { ...values, recipientIds: values.recipientIds.filter((id) => able.some((person) => person.id === id)) };
      await (schedule ? api.put(`/reports/schedules/${schedule.id}`, body) : api.post('/reports/schedules', body));
      finish(onClose, schedule ? 'Schedule changed.' : 'Schedule added. See it under Schedules.');
    },
  );
  const { register, watch, errors } = form;
  const frequency = watch('frequency');
  return (
    <FormDialog
      title={schedule ? 'Change schedule' : 'Send on a schedule'}
      description={`“${name}”. Each person gets a file with only what they may see. If it holds private details, they get a link to it.`}
      form={form}
      submit={schedule ? 'Save' : 'Add schedule'}
      onClose={onClose}
    >
      <SelectField label="How often" options={FREQUENCY} error={errors.frequency?.message} {...register('frequency')} />
      {frequency === 'weekly' && <SelectField label="Day" options={WEEKDAY_OPTIONS} {...register('weekday')} />}
      {frequency === 'monthly' && (
        <Field label="Day of the month" type="number" inputMode="numeric" min={1} max={28} hint="1 to 28, so that no month is left out" error={errors.monthDay?.message} {...register('monthDay')} />
      )}
      <Field label="Time" type="time" hint={`In your company’s time zone, ${me.company.timeZone}`} error={errors.time?.message} {...register('time')} />
      <SelectField label="File" options={FORMATS} {...register('format')} />
      {people.error && <Notice kind="error">{messageOf(people.error)}</Notice>}
      {people.isPending ? <Loading /> : <Recipients people={able} error={errors.recipientIds?.message} input={register('recipientIds')} />}
    </FormDialog>
  );
}

const Recipients = ({ people, error, input }: { people: PersonRef[]; error?: string; input: UseFormRegisterReturn }) => (
  <CheckGroup label="Send it to" error={error}>
    {people.map(({ id, name }) => (
      <CheckField key={id} label={name} value={id} {...input} />
    ))}
  </CheckGroup>
);
