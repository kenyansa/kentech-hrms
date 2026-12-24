import { type ApprovalRow, type Me, standInInput, type StandInView } from '@hrms/shared';
import { useState } from 'react';
import { Link } from 'react-router';
import { PageTitle, useSignedIn } from '../../components/app-layout.tsx';
import { Badge } from '../../components/badge.tsx';
import { Button } from '../../components/button.tsx';
import { DataTable } from '../../components/data-table.tsx';
import { Field, SelectField } from '../../components/field.tsx';
import { ConfirmDialog, finish, FormDialog } from '../../components/form-dialog.tsx';
import { Loading, Notice } from '../../components/notice.tsx';
import { Empty, Section } from '../../components/section.tsx';
import { Tabs } from '../../components/tabs.tsx';
import { api, messageOf } from '../../lib/api.ts';
import { formatDate, formatDateTime } from '../../lib/format.ts';
import { APPROVAL, APPROVAL_KIND } from '@hrms/shared/labels';
import { toOptions, useColleagues, useGet } from '../../lib/options.ts';
import { can } from '../../lib/session.ts';
import { useApiForm } from '../../lib/use-api-form.ts';
import { useList } from '../../lib/use-list.ts';

const VIEWS = {
  inbox: { title: 'Waiting for you', intro: 'The oldest are first.', empty: 'Nothing is waiting for you.' },
  mine: { title: 'Sent by you', intro: 'Your own requests.', empty: 'You have not asked for anything yet.' },
  all: { title: 'Every open request', intro: 'Across the whole company.', empty: 'Nothing is open.' },
};

const ApprovalTabs = ({ me }: { me: Me }) => (
  <Tabs
    label="Approvals"
    items={[
      { to: '/app/approvals', label: 'Waiting for you', end: true },
      { to: '/app/approvals/mine', label: 'Sent by you' },
      ...(can(me, 'workflow.manage') ? [{ to: '/app/approvals/all', label: 'Everyone’s' }] : []),
      { to: '/app/approvals/stand-in', label: 'When you are away' },
    ]}
  />
);

export function ApprovalsPage({ view }: { view: keyof typeof VIEWS }) {
  const me = useSignedIn();
  const list = useList<ApprovalRow>(`/approvals?view=${view}`);
  const { title, intro, empty } = VIEWS[view];
  return (
    <>
      <PageTitle title={title} intro={intro} />
      <ApprovalTabs me={me} />
      <DataTable
        label={title}
        list={list}
        empty={empty}
        columns={[
          {
            title: 'Request',
            cell: (r) => (
              <>
                <Link to={`/app/approvals/${r.id}`} className="font-medium text-accent underline">
                  {APPROVAL_KIND[r.kind]}
                </Link>
                <span className="block text-muted">{r.summary}</span>
              </>
            ),
          },
          { title: 'From', cell: (r) => r.requester },
          { title: 'Status', cell: (r) => <Badge tone={APPROVAL[r.state][1]}>{APPROVAL[r.state][0]}</Badge> },
          ...(view === 'inbox' ? [] : [{ title: 'With', cell: (r: ApprovalRow) => r.waitingFor.join(', ') }]),
          { title: 'Since', cell: (r) => <span className="whitespace-nowrap">{formatDateTime(r.waitingSince)}</span> },
        ]}
      />
    </>
  );
}

export function StandInPage() {
  const me = useSignedIn();
  const standIns = useGet<StandInView[]>('/me/stand-ins');
  const [open, setOpen] = useState<StandInView | 'add'>();
  const close = () => setOpen(undefined);
  return (
    <>
      <PageTitle title="When you are away" intro="Choose who approves for you. It is recorded that they acted in your place." />
      <ApprovalTabs me={me} />
      {standIns.error && <Notice kind="error">{messageOf(standIns.error)}</Notice>}
      {standIns.isPending && <Loading />}
      {standIns.data && (
        <Section title="Your stand-ins" action={<Button onClick={() => setOpen('add')}>Choose a stand-in</Button>}>
          {standIns.data.length === 0 && <Empty>Nobody. Requests wait for you.</Empty>}
          <ul className="divide-y divide-line text-sm">
            {standIns.data.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center justify-between gap-3 py-2">
                <span>
                  <span className="font-medium">{s.standIn}</span>, {formatDate(s.startsOn)} to {formatDate(s.endsOn)}
                </span>
                <Button look="quiet" onClick={() => setOpen(s)}>
                  Remove<span className="sr-only"> {s.standIn}</span>
                </Button>
              </li>
            ))}
          </ul>
        </Section>
      )}
      {open === 'add' && <StandInDialog today={me.today} onClose={close} />}
      {open && open !== 'add' && (
        <ConfirmDialog
          title={`Remove ${open.standIn}?`}
          text="They can no longer approve for you."
          label="Remove"
          danger
          run={() => api.delete(`/stand-ins/${open.id}`)}
          done={`${open.standIn} is removed.`}
          onClose={close}
        />
      )}
    </>
  );
}

function StandInDialog({ today, onClose }: { today: string; onClose: () => void }) {
  const colleagues = useColleagues();
  const form = useApiForm(standInInput, { standInId: '', startsOn: today, endsOn: '' }, async (values) => {
    await api.post('/me/stand-ins', values);
    finish(onClose, 'Your stand-in is saved.');
  });
  const { register, errors } = form;
  return (
    <FormDialog
      title="Choose a stand-in"
      description="They can approve what waits for you, on these days only. They cannot approve their own requests."
      form={form}
      submit="Save"
      onClose={onClose}
    >
      <SelectField
        label="Person"
        none="Choose a person"
        options={toOptions(colleagues.data)}
        error={errors.standInId?.message}
        {...register('standInId')}
      />
      <div className="grid grid-cols-2 gap-4">
        <Field label="First day" type="date" error={errors.startsOn?.message} {...register('startsOn')} />
        <Field label="Last day" type="date" error={errors.endsOn?.message} {...register('endsOn')} />
      </div>
    </FormDialog>
  );
}
