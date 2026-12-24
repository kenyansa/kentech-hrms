import { type DocumentToCheck, type EmployeeRow, type IncompleteEmployee, type Me, newEmployeeInput } from '@hrms/shared';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { PageTitle, useSignedIn } from '../../components/app-layout.tsx';
import { Badge } from '../../components/badge.tsx';
import { Button } from '../../components/button.tsx';
import { DataTable } from '../../components/data-table.tsx';
import { CheckField, Field, SelectField } from '../../components/field.tsx';
import { finish, FormDialog } from '../../components/form-dialog.tsx';
import { Tabs } from '../../components/tabs.tsx';
import { api, ApiError } from '../../lib/api.ts';
import { formatDate, formatDateTime } from '../../lib/format.ts';
import { EMPLOYMENT, STATUS, STATUS_TONE } from '../../lib/labels.ts';
import { optionsOf, toOptions, useOrganisation, usePeople } from '../../lib/options.ts';
import { can, refresh } from '../../lib/session.ts';
import { useApiForm } from '../../lib/use-api-form.ts';
import { useList } from '../../lib/use-list.ts';
import { DocumentDialog } from './document-dialog.tsx';

function PeopleTabs({ me }: { me: Me }) {
  if (!can(me, 'document.verify')) return null;
  return (
    <Tabs
      label="People"
      items={[
        { to: '/app/people', label: 'Employees', end: true },
        { to: '/app/people/to-check', label: 'Documents to check' },
        { to: '/app/people/missing', label: 'Missing documents' },
      ]}
    />
  );
}

const nameLink = (id: string, name: string, tab = '') => (
  <Link to={`/app/people/${id}${tab}`} className="font-medium text-accent underline">
    {name}
  </Link>
);

export function PeoplePage() {
  const me = useSignedIn();
  const [adding, setAdding] = useState(false);
  const list = useList<EmployeeRow>('/employees', ['departmentId', 'branchId', 'status', 'employmentType']);
  const org = useOrganisation();
  return (
    <>
      <PageTitle
        title="People"
        intro="Employee records you may see."
        action={can(me, 'employee.write') && <Button onClick={() => setAdding(true)}>Add an employee</Button>}
      />
      <PeopleTabs me={me} />
      <DataTable
        label="Employees"
        list={list}
        empty="Nobody yet."
        searchLabel="Search by name, staff number or job"
        filters={[
          { name: 'departmentId', all: 'Every department', options: toOptions(org.data?.departments) },
          { name: 'branchId', all: 'Every branch', options: toOptions(org.data?.branches) },
          { name: 'status', all: 'Everyone working here', options: optionsOf(STATUS) },
          { name: 'employmentType', all: 'Every kind of contract', options: optionsOf(EMPLOYMENT) },
        ]}
        columns={[
          {
            title: 'Name',
            cell: (e) => (
              <>
                {nameLink(e.id, e.name)}
                <span className="block text-muted">{e.staffNumber}</span>
              </>
            ),
          },
          { title: 'Job title', cell: (e) => e.jobTitle },
          { title: 'Department', cell: (e) => e.department },
          { title: 'Branch', cell: (e) => e.branch },
          { title: 'Contract', cell: (e) => <span className="whitespace-nowrap">{EMPLOYMENT[e.employmentType]}</span> },
          { title: 'Started', cell: (e) => <span className="whitespace-nowrap">{formatDate(e.startDate)}</span> },
          { title: 'Status', cell: (e) => <Badge tone={STATUS_TONE[e.status]}>{STATUS[e.status]}</Badge> },
        ]}
      />
      {adding && <AddDialog me={me} onClose={() => setAdding(false)} />}
    </>
  );
}

function AddDialog({ me, onClose }: { me: Me; onClose: () => void }) {
  const org = useOrganisation();
  const people = usePeople();
  const navigate = useNavigate();
  const form = useApiForm(
    newEmployeeInput,
    {
      legalName: '',
      staffNumber: '',
      workEmail: '',
      employmentType: 'permanent',
      startDate: me.today,
      probationEnd: '',
      branchId: '',
      departmentId: '',
      jobTitleId: '',
      managerId: '',
      invite: false,
    },
    async (values) => {
      try {
        const { id } = await api.post<{ id: string }>('/employees', values);
        finish(onClose, `${values.legalName} is added.`);
        void navigate(`/app/people/${id}`);
      } catch (err) {
        // They exist now even if the email failed, so the list must show them.
        if (err instanceof ApiError && err.code === 'email_not_sent') void refresh();
        throw err;
      }
    },
  );
  const { register, errors } = form;
  return (
    <FormDialog title="Add an employee" form={form} submit="Add employee" onClose={onClose}>
      <Field label="Legal name" autoComplete="off" error={errors.legalName?.message} {...register('legalName')} />
      <Field label="Staff number" autoComplete="off" error={errors.staffNumber?.message} {...register('staffNumber')} />
      <div className="grid grid-cols-2 gap-4">
        <Field label="Start date" type="date" error={errors.startDate?.message} {...register('startDate')} />
        <Field
          label="Probation ends"
          type="date"
          hint="Leave empty if there is none"
          error={errors.probationEnd?.message}
          {...register('probationEnd')}
        />
      </div>
      <SelectField label="Contract" options={optionsOf(EMPLOYMENT)} {...register('employmentType')} />
      <SelectField label="Branch" none="None" options={toOptions(org.data?.branches)} {...register('branchId')} />
      <SelectField label="Department" none="None" options={toOptions(org.data?.departments)} {...register('departmentId')} />
      <SelectField label="Job title" none="None" options={toOptions(org.data?.jobTitles)} {...register('jobTitleId')} />
      <SelectField label="Manager" none="None" options={toOptions(people.data)} {...register('managerId')} />
      <Field label="Work email" type="email" autoComplete="off" error={errors.workEmail?.message} {...register('workEmail')} />
      {can(me, 'user.invite') && (
        <CheckField
          label="Invite them to sign in"
          hint="They get an email with a link that works for three days."
          {...register('invite')}
        />
      )}
    </FormDialog>
  );
}

export function DocumentsToCheckPage() {
  const me = useSignedIn();
  const list = useList<DocumentToCheck>('/documents/to-check');
  const [open, setOpen] = useState<DocumentToCheck>();
  return (
    <>
      <PageTitle title="Documents to check" intro="The oldest are first." />
      <PeopleTabs me={me} />
      <DataTable
        label="Documents to check"
        list={list}
        empty="Nothing to check."
        searchLabel="Search by legal name"
        columns={[
          { title: 'Employee', cell: (d) => nameLink(d.employee.id, d.employee.name, '/documents') },
          { title: 'Document', cell: (d) => (d.person ? `${d.name} for ${d.person}` : d.name) },
          { title: 'Uploaded', cell: (d) => <span className="whitespace-nowrap">{formatDateTime(d.uploadedAt)}</span> },
          {
            title: 'Action',
            cell: (d) => (
              <Button look="plain" onClick={() => setOpen(d)}>
                Check<span className="sr-only"> {`${d.name}, ${d.employee.name}`}</span>
              </Button>
            ),
          },
        ]}
      />
      {open && (
        <DocumentDialog
          document={{ id: open.id, title: `${open.name}, ${open.employee.name}` }}
          canCheck
          onClose={() => setOpen(undefined)}
        />
      )}
    </>
  );
}

export function MissingDocumentsPage() {
  const me = useSignedIn();
  const list = useList<IncompleteEmployee>('/documents/incomplete');
  return (
    <>
      <PageTitle
        title="Missing documents"
        intro="People without a verified, in-date copy of every document their contract needs."
      />
      <PeopleTabs me={me} />
      <DataTable
        label="People with missing documents"
        list={list}
        empty="Every record is complete."
        searchLabel="Search by legal name"
        columns={[
          { title: 'Employee', cell: (e) => nameLink(e.id, e.name, '/documents') },
          { title: 'Complete', cell: (e) => `${e.complete}%` },
          { title: 'Missing', cell: (e) => e.missing.join(', ') },
        ]}
      />
    </>
  );
}
