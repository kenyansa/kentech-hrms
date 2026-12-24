import { claimInput, type ClaimRow, type ClaimView, formatMoney } from '@hrms/shared';
import { CLAIM } from '@hrms/shared/labels';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { PageTitle, useSignedIn } from '../../components/app-layout.tsx';
import { Badge } from '../../components/badge.tsx';
import { Button } from '../../components/button.tsx';
import { type Column, DataTable } from '../../components/data-table.tsx';
import { Field, TextArea } from '../../components/field.tsx';
import { finish, FormDialog } from '../../components/form-dialog.tsx';
import { Notice } from '../../components/notice.tsx';
import { api } from '../../lib/api.ts';
import { formatDate } from '../../lib/format.ts';
import { can } from '../../lib/session.ts';
import { useApiForm } from '../../lib/use-api-form.ts';
import { useList } from '../../lib/use-list.ts';
import { ClaimTabs } from './claim-tabs.tsx';

const link = 'font-medium text-accent underline';

const columns: Column<ClaimRow>[] = [
  {
    title: 'Claim',
    cell: (c) => (
      <>
        <Link to={`/app/claims/${c.id}`} className={link}>
          {c.title}
        </Link>
        <span className="block text-muted">{formatDate((c.submittedAt ?? c.createdAt).slice(0, 10))}</span>
      </>
    ),
  },
  { title: 'Amount', cell: (c) => <Amount claim={c} /> },
  { title: 'Status', cell: (c) => <Badge tone={CLAIM[c.state][1]}>{CLAIM[c.state][0]}</Badge> },
];

/** What was claimed, and what was allowed if that is less. */
const Amount = ({ claim: { total, approvedTotal } }: { claim: ClaimRow }) =>
  approvedTotal !== null && approvedTotal !== total ? (
    <>
      <span className="font-medium">{formatMoney(approvedTotal)}</span>
      <span className="block whitespace-nowrap text-muted">of {formatMoney(total)}</span>
    </>
  ) : (
    <span className="font-medium">{formatMoney(total)}</span>
  );

export function MyClaimsPage() {
  const me = useSignedIn();
  const [adding, setAdding] = useState(false);
  const list = useList<ClaimRow>('/claims?mine=1');
  const canClaim = me.employeeId !== null && can(me, 'claim.submit');
  return (
    <>
      <PageTitle
        title="My claims"
        intro="Money you spent for work, to be paid back."
        action={canClaim ? <Button onClick={() => setAdding(true)}>New claim</Button> : undefined}
      />
      <ClaimTabs me={me} />
      {me.employeeId === null ? (
        <Notice>You do not have an employee record yet. HR can add one.</Notice>
      ) : (
        <DataTable label="My claims" list={list} columns={columns} empty="You have not claimed anything yet." />
      )}
      {adding && <ClaimDialog onClose={() => setAdding(false)} />}
    </>
  );
}

const STATES = Object.entries(CLAIM)
  .filter(([state]) => state !== 'draft')
  .map(([state, [label]]) => [state, label] as const);

export function AllClaimsPage() {
  const me = useSignedIn();
  const list = useList<ClaimRow>('/claims', ['state']);
  return (
    <>
      <PageTitle title="All claims" intro="The newest are first." />
      <ClaimTabs me={me} />
      <DataTable
        label="All claims"
        list={list}
        empty="Nobody has sent a claim yet."
        searchLabel="Search by person, claim or client"
        filters={[{ name: 'state', all: 'Every status', options: STATES }]}
        columns={[
          { title: 'Person', cell: (c) => c.employee.name },
          ...columns,
          { title: 'To check', cell: (c) => c.flagged && <Badge tone="warn">Look closely</Badge> },
        ]}
      />
    </>
  );
}

/** Starts a claim, or changes what it says. */
export function ClaimDialog({ claim, onClose }: { claim?: ClaimView; onClose: () => void }) {
  const navigate = useNavigate();
  const [key] = useState(() => crypto.randomUUID());
  const form = useApiForm(
    claimInput,
    { title: claim?.title ?? '', purpose: claim?.purpose ?? '', client: claim?.client ?? '' },
    async (values) => {
      if (claim) {
        await api.put(`/claims/${claim.id}`, values);
        finish(onClose, 'Saved.');
      } else {
        const { id } = await api.post<{ id: string }>('/claims', values, key);
        finish(onClose, 'Claim started. Add what you spent.');
        await navigate(`/app/claims/${id}`);
      }
    },
  );
  const { register, errors } = form;
  return (
    <FormDialog
      title={claim ? 'Change this claim' : 'New claim'}
      description={claim ? undefined : 'You add each expense and its receipt next.'}
      form={form}
      submit={claim ? 'Save' : 'Continue'}
      onClose={onClose}
    >
      <Field label="Name" hint="Such as “Trip to Nakuru”." autoComplete="off" error={errors.title?.message} {...register('title')} />
      <TextArea label="What was it for?" error={errors.purpose?.message} {...register('purpose')} />
      <Field label="Client or project (optional)" autoComplete="off" error={errors.client?.message} {...register('client')} />
    </FormDialog>
  );
}
