import { addDays, formatDays, type LeaveBalance, leaveCancelInput, type LeaveRequestView, leaveShortenInput } from '@hrms/shared';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { PageTitle, useSignedIn } from '../../components/app-layout.tsx';
import { Badge } from '../../components/badge.tsx';
import { Button, buttonStyle } from '../../components/button.tsx';
import { Field, TextArea } from '../../components/field.tsx';
import { ConfirmDialog, finish, FormDialog } from '../../components/form-dialog.tsx';
import { Loading, Notice } from '../../components/notice.tsx';
import { Details, Section } from '../../components/section.tsx';
import { api, messageOf } from '../../lib/api.ts';
import { formatDate, formatDates } from '../../lib/format.ts';
import { LEAVE } from '../../lib/labels.ts';
import { useGet } from '../../lib/options.ts';
import { useApiForm } from '../../lib/use-api-form.ts';
import { RequestDialog } from './request-dialog.tsx';

export function LeaveRequestPage() {
  const me = useSignedIn();
  const { id } = useParams();
  const request = useGet<LeaveRequestView>(`/leave/requests/${id}`);
  const r = request.data;
  const canCorrect = Boolean(r?.isMine && r.state === 'returned');
  const balances = useGet<LeaveBalance[]>(`/employees/${me.employeeId}/leave`, canCorrect);
  const [open, setOpen] = useState<'correct' | 'withdraw' | 'cancel' | 'shorten'>();
  const close = () => setOpen(undefined);
  if (request.error) return <Notice kind="error">{messageOf(request.error)}</Notice>;
  if (!r) return <Loading />;
  const canWithdraw = r.isMine && r.approvalId !== null && (r.state === 'pending' || r.state === 'returned');
  return (
    <div className="space-y-5">
      <Link to={r.isMine ? '/app/leave' : '/app/leave/requests'} className="inline-block py-1 text-sm text-accent underline">
        {r.isMine ? 'My leave' : 'All requests'}
      </Link>
      <PageTitle
        title={r.type.name}
        intro={r.isMine ? undefined : r.employee.name}
        action={<Badge tone={LEAVE[r.state][1]}>{LEAVE[r.state][0]}</Badge>}
      />
      {r.approvalComment && (
        <Notice>
          {r.state === 'returned' ? 'What to correct' : 'Comment'}: {r.approvalComment}
        </Notice>
      )}
      <Section title="Details">
        <Details
          items={[
            ['Dates', formatDates(r)],
            ['Length', formatDays(r.days)],
            ...(r.byYear.length > 1
              ? [
                  [
                    'By leave year',
                    r.byYear.map((y) => `${formatDays(y.days)} from the year that starts ${formatDate(y.year)}`).join('\n'),
                  ] as [string, string],
                ]
              : []),
            [
              'Pay',
              r.pay.map((p) => (p.percent === 0 ? `${formatDays(p.days)} without pay` : `${formatDays(p.days)} at ${p.percent}%`)).join(', '),
            ],
            ...(r.hasDocument ? [['Document', 'Attached'] as [string, string]] : []),
            ...(r.note ? [['Message', r.note] as [string, string]] : []),
          ]}
        />
      </Section>
      <div className="flex flex-wrap gap-3">
        {canCorrect && (
          <Button disabled={!balances.data} onClick={() => setOpen('correct')}>
            Correct and send again
          </Button>
        )}
        {r.canOpenDocument && (
          <a href={`/api/v1/leave/requests/${r.id}/file`} target="_blank" rel="noreferrer" className={buttonStyle({ look: 'plain' })}>
            Open the document
          </a>
        )}
        {canWithdraw && (
          <Button look="plain" onClick={() => setOpen('withdraw')}>
            Withdraw
          </Button>
        )}
        {r.canShorten && (
          <Button look="plain" onClick={() => setOpen('shorten')}>
            End it earlier
          </Button>
        )}
        {r.canCancel && (
          <Button look="danger" onClick={() => setOpen('cancel')}>
            Cancel this leave
          </Button>
        )}
      </div>
      {open === 'correct' && <RequestDialog balances={balances.data!} request={r} onClose={close} />}
      {open === 'withdraw' && (
        <ConfirmDialog
          title="Withdraw this request?"
          text="Nobody needs to look at it any more, and its days are yours to use again."
          label="Withdraw"
          run={() => api.post(`/approvals/${r.approvalId}/withdrawal`)}
          done="Withdrawn."
          onClose={close}
        />
      )}
      {open === 'cancel' && <CancelDialog request={r} onClose={close} />}
      {open === 'shorten' && <ShortenDialog request={r} onClose={close} />}
    </div>
  );
}

function CancelDialog({ request, onClose }: { request: LeaveRequestView; onClose: () => void }) {
  const form = useApiForm(leaveCancelInput, { reason: '' }, async (values) => {
    await api.post(`/leave/requests/${request.id}/cancellation`, values);
    finish(onClose, 'Leave cancelled.');
  });
  return (
    <FormDialog
      title="Cancel this leave?"
      description="All of its days go back to the balance."
      form={form}
      submit="Cancel leave"
      onClose={onClose}
    >
      <TextArea label="Reason (optional)" error={form.errors.reason?.message} {...form.register('reason')} />
    </FormDialog>
  );
}

function ShortenDialog({ request, onClose }: { request: LeaveRequestView; onClose: () => void }) {
  const last = addDays(request.endsOn, -1);
  const form = useApiForm(leaveShortenInput, { endsOn: last, reason: '' }, async (values) => {
    await api.post(`/leave/requests/${request.id}/shortening`, values);
    finish(onClose, 'Leave shortened.');
  });
  return (
    <FormDialog
      title="End this leave earlier"
      description="Unused days go back to the balance."
      form={form}
      submit="Save"
      onClose={onClose}
    >
      <Field
        label="New last day"
        type="date"
        min={request.startsOn}
        max={last}
        error={form.errors.endsOn?.message}
        {...form.register('endsOn')}
      />
      <TextArea label="Reason" error={form.errors.reason?.message} {...form.register('reason')} />
    </FormDialog>
  );
}
