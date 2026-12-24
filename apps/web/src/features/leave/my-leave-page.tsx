import { formatDays, hasBalance, leaveAdjustmentInput, type LeaveBalance, type LeaveRequestRow, type LedgerRow } from '@hrms/shared';
import { useState } from 'react';
import { Link } from 'react-router';
import { PageTitle, useSignedIn } from '../../components/app-layout.tsx';
import { Badge } from '../../components/badge.tsx';
import { Button } from '../../components/button.tsx';
import { DataTable } from '../../components/data-table.tsx';
import { Dialog } from '../../components/dialog.tsx';
import { Field, SelectField, TextArea } from '../../components/field.tsx';
import { finish, FormDialog } from '../../components/form-dialog.tsx';
import { Loading, Notice } from '../../components/notice.tsx';
import { Empty } from '../../components/section.tsx';
import { api, messageOf } from '../../lib/api.ts';
import { formatDate, formatDates } from '../../lib/format.ts';
import { LEAVE, LEDGER } from '../../lib/labels.ts';
import { useGet } from '../../lib/options.ts';
import { can, useMe } from '../../lib/session.ts';
import { useApiForm } from '../../lib/use-api-form.ts';
import { useList } from '../../lib/use-list.ts';
import { useEmployee } from '../people/record-page.tsx';
import { LeaveTabs } from './leave-tabs.tsx';
import { RecordDialog, RequestDialog } from './request-dialog.tsx';

export function MyLeavePage() {
  const me = useSignedIn();
  const [asking, setAsking] = useState(false);
  const balances = useGet<LeaveBalance[]>(`/employees/${me.employeeId}/leave`, me.employeeId !== null);
  return (
    <>
      <PageTitle
        title="My leave"
        action={
          me.employeeId && can(me, 'leave.request') ? (
            <Button disabled={!balances.data?.length} onClick={() => setAsking(true)}>
              Ask for leave
            </Button>
          ) : undefined
        }
      />
      <LeaveTabs me={me} />
      {me.employeeId ? <LeaveOf employeeId={me.employeeId} today={me.today} /> : <Notice>You do not have an employee record yet. HR can add one.</Notice>}
      {asking && balances.data && <RequestDialog balances={balances.data} onClose={() => setAsking(false)} />}
    </>
  );
}

/** The same for someone else's record. HR can also change things there. */
export function LeaveTab() {
  // Inside a record, the outlet holds the employee and not the signed-in person.
  const me = useMe().data;
  const employee = useEmployee();
  const [open, setOpen] = useState<'record' | 'adjust'>();
  const balances = useGet<LeaveBalance[]>(`/employees/${employee.id}/leave`);
  const close = () => setOpen(undefined);
  if (!me) return null;
  const adjusts = can(me, 'leave.adjust') && (!employee.isMe || me.roles.includes('Owner')) && employee.status !== 'exited';
  return (
    <>
      {adjusts && balances.data && (
        <div className="mb-6 flex flex-wrap gap-3">
          <Button look="plain" onClick={() => setOpen('record')}>
            Record leave
          </Button>
          <Button look="plain" onClick={() => setOpen('adjust')}>
            Change a balance
          </Button>
        </div>
      )}
      <LeaveOf employeeId={employee.id} today={me.today} />
      {open === 'record' && <RecordDialog employeeId={employee.id} balances={balances.data!} onClose={close} />}
      {open === 'adjust' && <AdjustDialog employeeId={employee.id} balances={balances.data!} today={me.today} onClose={close} />}
    </>
  );
}

function LeaveOf({ employeeId, today }: { employeeId: string; today: string }) {
  const [on, setOn] = useState(today);
  // While a date is being typed it may be empty or far away.
  const valid = on >= today;
  const balances = useGet<LeaveBalance[]>(`/employees/${employeeId}/leave${on === today || !valid ? '' : `?on=${on}`}`);
  const [ledger, setLedger] = useState<LeaveBalance>();
  const list = useList<LeaveRequestRow>(`/leave/requests?employeeId=${employeeId}`);
  return (
    <div className="space-y-10">
      <section aria-label="Balances">
        <div className="mb-4 max-w-56">
          <Field label="Balance on" type="date" min={today} value={on} onChange={(event) => setOn(event.target.value)} />
        </div>
        {balances.error && <Notice kind="error">{messageOf(balances.error)}</Notice>}
        {balances.isPending && <Loading />}
        {balances.data?.length === 0 && <Empty>No leave is set up for this person.</Empty>}
        <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {balances.data?.map((b) => (
            <BalanceCard key={b.type.id} balance={b} onOpen={() => setLedger(b)} />
          ))}
        </ul>
      </section>
      <section>
        <h2 className="mb-4 text-lg">Requests</h2>
        <DataTable
          label="Leave requests"
          list={list}
          empty="No leave has been asked for yet."
          columns={[
            {
              title: 'Leave',
              cell: (r) => (
                <>
                  <Link to={`/app/leave/requests/${r.id}`} className="font-medium text-accent underline">
                    {r.type.name}
                  </Link>
                  <span className="block text-muted">{formatDates(r)}</span>
                </>
              ),
            },
            { title: 'Days', cell: (r) => r.days },
            { title: 'Status', cell: (r) => <Badge tone={LEAVE[r.state][1]}>{LEAVE[r.state][0]}</Badge> },
          ]}
        />
      </section>
      {ledger && <LedgerDialog employeeId={employeeId} balance={ledger} onClose={() => setLedger(undefined)} />}
    </div>
  );
}

function BalanceCard({ balance: b, onOpen }: { balance: LeaveBalance; onOpen: () => void }) {
  const notes = [
    b.pending > 0 && `${formatDays(b.pending)} waiting for approval`,
    b.booked > 0 && `${formatDays(b.booked)} booked for later`,
    b.takenThisYear > 0 && `${formatDays(b.takenThisYear)} taken this leave year`,
    b.carried > 0 && b.expiresOn && `${formatDays(b.carried)} with an end date, the first on ${formatDate(b.expiresOn)}`,
  ].filter((note) => note !== false && note !== null);
  return (
    <li className="flex flex-col rounded-xl border border-line bg-white p-5">
      <h3 className="text-sm font-medium text-muted">{b.type.name}</h3>
      {b.available !== null ? (
        <p className="mt-1">
          <span className="font-display text-3xl font-semibold">{b.available}</span>{' '}
          <span className="text-sm">{b.available === 1 ? 'day' : 'days'} to use</span>
        </p>
      ) : (
        <p className="mt-2 text-sm">
          {b.earned === 'no_balance'
            ? 'No fixed number of days.'
            : `${formatDays(b.entitlement, b.unit === 'calendar_months' ? 'month' : 'day')} each time.`}
        </p>
      )}
      <ul className="mt-2 flex-1 text-sm text-muted">
        {notes.map((note) => (
          <li key={note}>{note}</li>
        ))}
      </ul>
      {b.available !== null && (
        <button type="button" onClick={onOpen} className="mt-3 min-h-6 self-start text-sm font-semibold text-accent underline">
          How this adds up<span className="sr-only">: {b.type.name}</span>
        </button>
      )}
    </li>
  );
}

function LedgerDialog({ employeeId, balance, onClose }: { employeeId: string; balance: LeaveBalance; onClose: () => void }) {
  const ledger = useGet<LedgerRow[]>(`/employees/${employeeId}/leave/ledger?typeId=${balance.type.id}`);
  return (
    <Dialog title={balance.type.name} description="Every change to the balance, newest first." wide onClose={onClose}>
      {ledger.error && <Notice kind="error">{messageOf(ledger.error)}</Notice>}
      {ledger.isPending && <Loading />}
      {ledger.data?.length === 0 && <Empty>Nothing yet.</Empty>}
      <ol className="max-h-[60dvh] divide-y divide-line overflow-y-auto text-sm" tabIndex={0} aria-label="Changes">
        {ledger.data?.map((row) => (
          <li key={row.id} className="flex items-start justify-between gap-4 py-2.5 pr-3">
            <span className="min-w-0">
              <span className="font-medium">{LEDGER[row.kind]}</span>
              <span className="block text-muted">
                {formatDate(row.date)}
                {row.expiresOn && `, use by ${formatDate(row.expiresOn)}`}
                {row.by && `, ${row.by}`}
              </span>
              {row.reason && <span className="block break-words text-muted">{row.reason}</span>}
            </span>
            <span className="text-right whitespace-nowrap">
              <span className="font-medium">
                {row.days > 0 ? '+' : ''}
                {row.days}
              </span>
              <span className="block text-muted">{row.balance} left</span>
            </span>
          </li>
        ))}
      </ol>
    </Dialog>
  );
}

const KINDS = [
  ['adjustment', 'Add or take away days'],
  ['opening', 'Set what they had on a day'],
] as const;

function AdjustDialog(props: { employeeId: string; balances: LeaveBalance[]; today: string; onClose: () => void }) {
  const { employeeId, balances, today, onClose } = props;
  const [key] = useState(() => crypto.randomUUID());
  const kept = balances.filter((b) => hasBalance(b.earned));
  const form = useApiForm(
    leaveAdjustmentInput,
    { typeId: kept[0]?.type.id ?? '', kind: 'adjustment', days: NaN, date: today, expiresOn: '', reason: '' },
    async (values) => {
      await api.post(`/employees/${employeeId}/leave/adjustments`, values, key);
      finish(onClose, 'Balance changed.');
    },
  );
  const { register, errors } = form;
  return (
    <FormDialog title="Change a balance" form={form} submit="Save change" onClose={onClose}>
      <SelectField
        label="Kind of leave"
        options={kept.map((b) => [b.type.id, b.type.name] as const)}
        error={errors.typeId?.message}
        {...register('typeId')}
      />
      <SelectField
        label="What to do"
        hint="Setting what they had works once, and replaces everything before that day."
        options={KINDS}
        error={errors.kind?.message}
        {...register('kind')}
      />
      <div className="grid grid-cols-2 gap-3">
        <Field
          label="Days"
          type="number"
          step="0.25"
          hint="Use a minus to take away."
          error={errors.days?.message}
          {...register('days', { valueAsNumber: true })}
        />
        <Field label="From" type="date" error={errors.date?.message} {...register('date')} />
      </div>
      <Field label="Last day to use them (optional)" type="date" error={errors.expiresOn?.message} {...register('expiresOn')} />
      <TextArea label="Reason" hint="They can see this." error={errors.reason?.message} {...register('reason')} />
    </FormDialog>
  );
}
