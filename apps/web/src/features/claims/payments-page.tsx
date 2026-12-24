import {
  type BatchRow,
  type BatchView,
  formatMoney,
  type Page,
  type PayableClaim,
  paymentRecordInput,
  paymentReverseInput,
  type PaymentView,
} from '@hrms/shared';
import { PAYMENT_METHOD } from '@hrms/shared/labels';
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { PageTitle, useSignedIn } from '../../components/app-layout.tsx';
import { Badge } from '../../components/badge.tsx';
import { Button } from '../../components/button.tsx';
import { DataTable } from '../../components/data-table.tsx';
import { Field, SelectField, TextArea } from '../../components/field.tsx';
import { finish, FormDialog } from '../../components/form-dialog.tsx';
import { Loading, Notice } from '../../components/notice.tsx';
import { Empty, Section } from '../../components/section.tsx';
import { announce } from '../../lib/announce.ts';
import { api, messageOf } from '../../lib/api.ts';
import { formatDate, formatDateTime } from '../../lib/format.ts';
import { optionsOf, useGet } from '../../lib/options.ts';
import { refresh } from '../../lib/session.ts';
import { useApiForm } from '../../lib/use-api-form.ts';
import { useList } from '../../lib/use-list.ts';
import { ExportButtons } from '../reports/export-buttons.tsx';
import { ClaimTabs } from './claim-tabs.tsx';

export function PaymentsPage() {
  const me = useSignedIn();
  const batches = useList<BatchRow>('/payment-batches');
  return (
    <>
      <PageTitle title="Payments" intro="Pay approved claims outside the system, then record each payment here." />
      <ClaimTabs me={me} />
      <div className="space-y-10">
        <ToPay />
        <section>
          <h2 className="mb-4 text-lg">Batches</h2>
          <DataTable
            label="Payment batches"
            list={batches}
            empty="No batches yet."
            columns={[
              {
                title: 'Prepared',
                cell: (b) => (
                  <>
                    <Link to={`/app/claims/payments/${b.id}`} className="font-medium text-accent underline">
                      {formatDateTime(b.createdAt)}
                    </Link>
                    <span className="block text-muted">{b.by}</span>
                  </>
                ),
              },
              { title: 'People', cell: (b) => b.people },
              { title: 'Total', cell: (b) => <span className="font-medium">{formatMoney(b.total)}</span> },
              {
                title: 'Status',
                cell: (b) =>
                  b.people === 0 ? <Badge>Reversed</Badge> : b.open > 0 ? <Badge tone="warn">{b.open} to record</Badge> : <Badge tone="good">Paid</Badge>,
              },
            ]}
          />
        </section>
      </div>
    </>
  );
}

/** Approved claims to put into a batch. */
function ToPay() {
  const navigate = useNavigate();
  const claims = useGet<Page<PayableClaim>>('/claims/payable?pageSize=100');
  // Everything is chosen to begin with, so only the ones to leave out are kept.
  const [left, setLeft] = useState<ReadonlySet<string>>(new Set());
  const [key, setKey] = useState(() => crypto.randomUUID());
  const items = claims.data?.items ?? [];
  const chosen = items.filter((c) => !left.has(c.id));
  const total = chosen.reduce((sum, c) => sum + c.approvedTotal, 0);
  const create = useMutation({
    mutationFn: () => api.post<{ id: string }>('/payment-batches', { claimIds: chosen.map((c) => c.id) }, key),
    onSuccess: async ({ id }) => {
      announce('Batch prepared.');
      setKey(crypto.randomUUID());
      void refresh();
      await navigate(`/app/claims/payments/${id}`);
    },
    onError: () => void refresh(),
  });
  const toggle = (id: string) => {
    const next = new Set(left);
    if (!next.delete(id)) next.add(id);
    setLeft(next);
  };
  return (
    <Section title="Waiting to be paid">
      {claims.error && <Notice kind="error">{messageOf(claims.error)}</Notice>}
      {claims.isPending && <Loading />}
      {claims.data?.items.length === 0 && <Empty>Every approved claim is paid or in a batch.</Empty>}
      {items.length > 0 && (
        <>
          <ul className="divide-y divide-line text-sm">
            {items.map((c) => (
              <li key={c.id} className="flex items-center gap-3 py-1">
                <label className="flex min-h-11 min-w-0 flex-1 items-center gap-3">
                  <input type="checkbox" className="size-5 shrink-0 accent-accent" checked={!left.has(c.id)} onChange={() => toggle(c.id)} />
                  <span className="min-w-0">
                    <span className="font-medium">{c.employee.name}</span>
                    <span className="block break-words text-muted">{c.title}</span>
                  </span>
                </label>
                <span className="font-medium whitespace-nowrap">{formatMoney(c.approvedTotal)}</span>
              </li>
            ))}
          </ul>
          {claims.data!.total > items.length && (
            <p className="pt-2 text-sm text-muted">The oldest {items.length} of {claims.data!.total}. The rest appear after these are in a batch.</p>
          )}
          {create.error && <Notice kind="error">{messageOf(create.error)}</Notice>}
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm font-semibold">
              {chosen.length === 1 ? '1 claim' : `${chosen.length} claims`}, {formatMoney(total)}
            </p>
            <Button disabled={chosen.length === 0} busy={create.isPending} onClick={() => create.mutate()}>
              Prepare payments
            </Button>
          </div>
        </>
      )}
    </Section>
  );
}

export function BatchPage() {
  const { id } = useParams();
  const batch = useGet<BatchView>(`/payment-batches/${id}`);
  const [open, setOpen] = useState<{ payment: PaymentView; reverse?: boolean }>();
  const close = () => setOpen(undefined);
  if (batch.error) return <Notice kind="error">{messageOf(batch.error)}</Notice>;
  if (!batch.data) return <Loading />;
  const b = batch.data;
  return (
    <div className="space-y-5">
      <Link to="/app/claims/payments" className="inline-block py-1 text-sm text-accent underline">
        Payments
      </Link>
      <PageTitle
        title={formatMoney(b.total, b.currency)}
        intro={`${b.people === 1 ? '1 person' : `${b.people} people`}, prepared by ${b.by} on ${formatDateTime(b.createdAt)}`}
        action={<ExportButtons formats={['xlsx']} label="Excel with payment details" send={(format) => api.post(`/payment-batches/${b.id}/exports`, { format })} />}
      />
      <Section title="Payments">
        <ul className="divide-y divide-line text-sm">
          {b.payments.map((p) => (
            <li key={p.id} className="py-3">
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0">
                  <p className="font-medium">{p.employee.name}</p>
                  <p className="break-words text-muted">
                    {p.claims.map((claim, i) => (
                      <span key={claim.id}>
                        {i > 0 && ', '}
                        <Link to={`/app/claims/${claim.id}`} className="text-accent underline">
                          {claim.name}
                        </Link>
                      </span>
                    ))}
                  </p>
                  {p.method && p.paidOn && (
                    <p className="text-muted">
                      {PAYMENT_METHOD[p.method]}, {p.reference}, {formatDate(p.paidOn)}. Recorded by {p.recordedBy}.
                    </p>
                  )}
                  {p.reversed && (
                    <p className="text-muted">
                      Reversed by {p.reversed.by} on {formatDateTime(p.reversed.at)}: {p.reversed.reason}
                    </p>
                  )}
                  {p.blocked && <p className="text-muted">{p.blocked}</p>}
                </div>
                <p className="space-y-1 text-right">
                  <span className="block font-semibold whitespace-nowrap">{formatMoney(p.amount)}</span>
                  {p.reversed ? <Badge>Reversed</Badge> : p.recordedBy ? <Badge tone="good">Paid</Badge> : <Badge tone="warn">To pay</Badge>}
                </p>
              </div>
              {!p.reversed && (
                <div className="mt-1 -ml-4 flex flex-wrap">
                  {!p.recordedBy && !p.blocked && (
                    <Button look="quiet" onClick={() => setOpen({ payment: p })}>
                      Record payment<span className="sr-only">: {p.employee.name}</span>
                    </Button>
                  )}
                  <Button look="quiet" onClick={() => setOpen({ payment: p, reverse: true })}>
                    {p.recordedBy ? 'Reverse' : 'Take out'}
                    <span className="sr-only">: {p.employee.name}</span>
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      </Section>
      {open && !open.reverse && <RecordDialog payment={open.payment} currency={b.currency} onClose={close} />}
      {open?.reverse && <ReverseDialog payment={open.payment} onClose={close} />}
    </div>
  );
}

function RecordDialog({ payment, currency, onClose }: { payment: PaymentView; currency: string; onClose: () => void }) {
  const { today } = useSignedIn();
  const form = useApiForm(paymentRecordInput, { method: 'mpesa', reference: '', paidOn: today }, async (values) => {
    await api.post(`/payments/${payment.id}/record`, values);
    finish(onClose, 'Payment recorded.');
  });
  const { register, errors } = form;
  return (
    <FormDialog
      title="Record a payment"
      description={`${formatMoney(payment.amount, currency)} to ${payment.employee.name}. They get an email.`}
      form={form}
      submit="Record payment"
      onClose={onClose}
    >
      <SelectField label="Paid by" options={optionsOf(PAYMENT_METHOD)} error={errors.method?.message} {...register('method')} />
      <Field
        label="Reference"
        hint="From M-Pesa or the bank. For cash, the voucher number."
        autoComplete="off"
        autoCapitalize="characters"
        error={errors.reference?.message}
        {...register('reference')}
      />
      <Field label="Paid on" type="date" max={today} error={errors.paidOn?.message} {...register('paidOn')} />
    </FormDialog>
  );
}

function ReverseDialog({ payment, onClose }: { payment: PaymentView; onClose: () => void }) {
  const form = useApiForm(paymentReverseInput, { reason: '' }, async (values) => {
    await api.post(`/payments/${payment.id}/reverse`, values);
    finish(onClose, payment.recordedBy ? 'Payment reversed.' : 'Taken out.');
  });
  return (
    <FormDialog
      title={payment.recordedBy ? 'Reverse this payment?' : 'Take this out of the batch?'}
      description={
        payment.recordedBy
          ? 'For a payment recorded by mistake. It stays on record, and the claims wait to be paid again. No money moves.'
          : 'The claims wait to be paid again.'
      }
      form={form}
      submit={payment.recordedBy ? 'Reverse payment' : 'Take out'}
      onClose={onClose}
    >
      <TextArea label="Reason" error={form.errors.reason?.message} {...form.register('reason')} />
    </FormDialog>
  );
}
