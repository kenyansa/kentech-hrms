import {
  addDays,
  FILE_TYPES,
  formatDays,
  type LeaveBalance,
  type LeaveQuote,
  leaveQuoteInput,
  leaveRecordInput,
  leaveRequestInput,
  type LeaveRequestView,
  monthsEnd,
} from '@hrms/shared';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useWatch } from 'react-hook-form';
import { Field, SelectField, TextArea } from '../../components/field.tsx';
import { finish, FormDialog } from '../../components/form-dialog.tsx';
import { Notice } from '../../components/notice.tsx';
import { api, messageOf } from '../../lib/api.ts';
import { formatDate } from '../../lib/format.ts';
import { HALF } from '@hrms/shared/labels';
import { optionsOf } from '../../lib/options.ts';
import { useApiForm } from '../../lib/use-api-form.ts';

const typeOptions = (balances: LeaveBalance[]) => balances.map(({ type }) => [type.id, type.name] as const);

/** The last day to suggest: the whole time for leave in months, otherwise the same day. */
const suggestEnd = (balance: LeaveBalance | undefined, startsOn: string, endsOn: string) =>
  balance?.unit === 'calendar_months' && startsOn
    ? monthsEnd(startsOn, balance.entitlement)
    : balance?.earned === 'per_event' && startsOn
      ? addDays(startsOn, balance.entitlement - 1)
      : endsOn < startsOn
        ? startsOn
        : endsOn;

/** Asks for leave, or corrects a request that was sent back. */
export function RequestDialog({
  balances,
  request,
  onClose,
}: {
  balances: LeaveBalance[];
  request?: LeaveRequestView;
  onClose: () => void;
}) {
  const [key] = useState(() => crypto.randomUUID());
  const [file, setFile] = useState<File>();
  const form = useApiForm(
    leaveRequestInput,
    {
      typeId: request?.type.id ?? balances[0]?.type.id ?? '',
      startsOn: request?.startsOn ?? '',
      endsOn: request?.endsOn ?? '',
      half: request?.half ?? '',
      note: request?.note ?? '',
      fileId: '',
    },
    async (values) => {
      const upload = file && (await api.upload<{ id: string }>(`/leave/files?fileName=${encodeURIComponent(file.name)}`, file));
      const body = { ...values, fileId: upload?.id ?? null };
      await (request ? api.put(`/leave/requests/${request.id}`, body) : api.post('/leave/requests', body, key));
      finish(onClose, 'Your request is sent.');
    },
  );
  const { register, errors, setValue, getValues } = form;
  const [typeId, startsOn, endsOn, half] = useWatch({ control: form.control, name: ['typeId', 'startsOn', 'endsOn', 'half'] });
  const chosen = balances.find((b) => b.type.id === typeId);
  const suggest = (id: string, start: string) =>
    setValue('endsOn', suggestEnd(balances.find((b) => b.type.id === id), start, getValues('endsOn')));
  return (
    <FormDialog
      title={request ? 'Correct your request' : 'Ask for leave'}
      form={form}
      submit="Send request"
      onClose={onClose}
    >
      <SelectField
        label="Kind of leave"
        options={typeOptions(request ? balances.filter((b) => b.type.id === request.type.id) : balances)}
        error={errors.typeId?.message}
        {...register('typeId', { onChange: (event: { target: { value: string } }) => suggest(event.target.value, getValues('startsOn')) })}
      />
      <div className="grid grid-cols-2 gap-3">
        <Field
          label="First day"
          type="date"
          error={errors.startsOn?.message}
          {...register('startsOn', { onChange: (event: { target: { value: string } }) => suggest(getValues('typeId'), event.target.value) })}
        />
        <Field label="Last day" type="date" min={startsOn} error={errors.endsOn?.message} {...register('endsOn')} />
      </div>
      {chosen?.halfDays && startsOn !== '' && startsOn === endsOn && (
        <SelectField label="How much of the day?" none="All of it" options={optionsOf(HALF)} error={errors.half?.message} {...register('half')} />
      )}
      <Quote asked={{ typeId, startsOn, endsOn, half: startsOn === endsOn ? half : '', requestId: request?.id }} />
      {chosen && chosen.documentAfter !== null && (
        <Field
          label="Document"
          type="file"
          accept={FILE_TYPES.join(',')}
          hint={`${request?.hasDocument ? 'You already sent one. Choose a file to replace it. ' : ''}Such as a medical certificate. Only you and HR can open it.`}
          error={errors.fileId?.message}
          className="py-2"
          onChange={(event) => setFile(event.target.files?.[0])}
        />
      )}
      <TextArea
        label="Message (optional)"
        hint="Your approver reads this. Leave out medical details."
        error={errors.note?.message}
        {...register('note')}
      />
    </FormDialog>
  );
}

/** What the request would use and leave, worked out by the API as the person fills in the form. */
function Quote({ asked }: { asked: object }) {
  const ready = leaveQuoteInput.safeParse(asked).success;
  const quote = useQuery({
    queryKey: ['/leave/quote', asked],
    queryFn: () => api.post<LeaveQuote>('/leave/quote', asked),
    enabled: ready,
  });
  const q = quote.data;
  return (
    <div aria-live="polite" className="empty:hidden">
      {ready && quote.error && <Notice kind="error">{messageOf(quote.error)}</Notice>}
      {ready && q?.problem && <Notice kind="error">{q.problem}</Notice>}
      {ready && q && !q.problem && (
        <div className="space-y-1 rounded-lg bg-page p-4 text-sm">
          <p className="text-base font-semibold">{formatDays(q.days)}</p>
          {q.before !== null && q.after !== null && (
            <p>
              You have {formatDays(q.before)} to use then. This leaves {formatDays(q.after)}.
            </p>
          )}
          {q.byYear.length > 1 && (
            <p>
              {q.byYear.map((y) => `${formatDays(y.days)} from the leave year that starts ${formatDate(y.year)}`).join(', ')}.
            </p>
          )}
          {q.pay.some((p) => p.percent < 100) && (
            <p>{q.pay.map((p) => `${formatDays(p.days)} ${p.percent === 0 ? 'without pay' : `at ${p.percent}% pay`}`).join(', ')}.</p>
          )}
          <p>{q.away.length > 0 ? `Also away then: ${q.away.join(', ')}.` : 'Nobody else in your team is away then.'}</p>
          {q.approvers.length > 0 && <p>Goes to {q.approvers.join(' or ')}.</p>}
        </div>
      )}
    </div>
  );
}

/** HR writes down leave for someone, such as when they are ill and call in. */
export function RecordDialog({ employeeId, balances, onClose }: { employeeId: string; balances: LeaveBalance[]; onClose: () => void }) {
  const [key] = useState(() => crypto.randomUUID());
  const form = useApiForm(
    leaveRecordInput,
    { typeId: balances[0]?.type.id ?? '', startsOn: '', endsOn: '', half: '', reason: '' },
    async (values) => {
      await api.post(`/employees/${employeeId}/leave/requests`, values, key);
      finish(onClose, 'Leave recorded.');
    },
  );
  const { register, errors } = form;
  return (
    <FormDialog
      title="Record leave"
      description="It counts as approved at once. Notice and documents are not checked."
      form={form}
      submit="Record leave"
      onClose={onClose}
    >
      <SelectField label="Kind of leave" options={typeOptions(balances)} error={errors.typeId?.message} {...register('typeId')} />
      <div className="grid grid-cols-2 gap-3">
        <Field label="First day" type="date" error={errors.startsOn?.message} {...register('startsOn')} />
        <Field label="Last day" type="date" error={errors.endsOn?.message} {...register('endsOn')} />
      </div>
      <TextArea
        label="Reason"
        hint="Kept with the record. Leave out medical details."
        error={errors.reason?.message}
        {...register('reason')}
      />
    </FormDialog>
  );
}
