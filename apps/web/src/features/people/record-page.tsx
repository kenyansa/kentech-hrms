import { type EmployeeView, SENSITIVE_FIELDS, type SensitiveField } from '@hrms/shared';
import { useMutation } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import { Link, Outlet, useOutletContext, useParams } from 'react-router';
import { PageTitle, useSignedIn } from '../../components/app-layout.tsx';
import { Avatar } from '../../components/avatar.tsx';
import { Badge } from '../../components/badge.tsx';
import { Button } from '../../components/button.tsx';
import { Loading, Notice } from '../../components/notice.tsx';
import { Details, Section } from '../../components/section.tsx';
import { Tabs } from '../../components/tabs.tsx';
import { announce } from '../../lib/announce.ts';
import { api, messageOf } from '../../lib/api.ts';
import { formatDate } from '../../lib/format.ts';
import { EMPLOYMENT, LEAVING, SENSITIVE, STATUS, STATUS_TONE } from '../../lib/labels.ts';
import { useGet, useOrganisation } from '../../lib/options.ts';
import { can, refresh } from '../../lib/session.ts';
import { ContactDialog, PersonalDialog, SensitiveDialog, WorkDialog } from './details-dialogs.tsx';
import { JobDialog, LoginDialog, StatusDialog } from './job-dialogs.tsx';
import { ProfileChangeDialog, useMyRequest } from './profile-change.tsx';

/** For the tabs of a record. */
export const useEmployee = () => useOutletContext<EmployeeView>();

/** Someone's record, or your own at /app/profile. */
export function RecordLayout({ mine }: { mine?: boolean }) {
  const me = useSignedIn();
  const params = useParams();
  const id = mine ? me.employeeId : params.id;
  const employee = useGet<EmployeeView>(`/employees/${id}`, Boolean(id));
  const [open, setOpen] = useState<'job' | 'status' | 'login'>();
  const close = () => setOpen(undefined);
  if (!id) return <Notice>You do not have an employee record yet. HR can add one.</Notice>;
  if (employee.error) return <Notice kind="error">{messageOf(employee.error)}</Notice>;
  if (!employee.data) return <Loading />;

  const e = employee.data;
  const base = mine ? '/app/profile' : `/app/people/${id}`;
  // The API answers 404 to anyone else.
  const seesFamily = e.isMe || me.grants['document.read']?.includes('company');
  return (
    <>
      <div className="flex flex-wrap items-start gap-x-5">
        <Photo employee={e} />
        <div className="min-w-0 flex-1">
          <PageTitle
            title={e.name}
            intro={[e.jobTitle?.name, e.department?.name, e.branch?.name].filter(Boolean).join(' · ')}
            action={<Badge tone={STATUS_TONE[e.status]}>{STATUS[e.status]}</Badge>}
          />
        </div>
      </div>
      {e.canEdit && (
        <div className="mb-6 flex flex-wrap gap-3">
          {e.status !== 'exited' && (
            <Button look="plain" onClick={() => setOpen('job')}>
              Change job
            </Button>
          )}
          <Button look="plain" onClick={() => setOpen('status')}>
            {e.status === 'exited' ? 'Rehire' : 'Change status'}
          </Button>
          {!e.userId && e.status !== 'exited' && can(me, 'user.invite') && (
            <Button look="plain" onClick={() => setOpen('login')}>
              Give a login
            </Button>
          )}
        </div>
      )}
      <Tabs
        label="Record"
        items={[
          { to: base, label: 'Overview', end: true },
          { to: `${base}/history`, label: 'Job history' },
          { to: `${base}/leave`, label: 'Leave' },
          ...(seesFamily
            ? [
                { to: `${base}/documents`, label: 'Documents' },
                { to: `${base}/family`, label: 'Family' },
              ]
            : []),
        ]}
      />
      <Outlet context={e} />
      {open === 'job' && <JobDialog employee={e} today={me.today} onClose={close} />}
      {open === 'status' && <StatusDialog employee={e} today={me.today} onClose={close} />}
      {open === 'login' && <LoginDialog employee={e} onClose={close} />}
    </>
  );
}

function Photo({ employee }: { employee: EmployeeView }) {
  const upload = useMutation({
    mutationFn: (file: File) => api.upload(`/employees/${employee.id}/photo`, file),
    onSuccess: () => {
      announce('Photo saved.');
      void refresh();
    },
  });
  return (
    <div className="mb-4 max-w-40 text-center">
      {/* A new key makes the browser load the new photo. */}
      <Avatar key={upload.submittedAt} person={employee} large />
      {(employee.isMe || employee.canEdit) && (
        <label className="mt-1 flex min-h-9 cursor-pointer items-center justify-center text-xs font-semibold text-accent underline has-focus-visible:outline-2 has-focus-visible:outline-accent">
          {upload.isPending ? 'Saving…' : 'Change photo'}
          <input
            type="file"
            accept="image/jpeg,image/png"
            className="sr-only"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) upload.mutate(file);
              event.target.value = '';
            }}
          />
        </label>
      )}
      {upload.error && <p role="alert" className="text-xs text-danger">{messageOf(upload.error)}</p>}
    </div>
  );
}

type Editing = 'personal' | 'contact' | 'work' | 'sensitive' | 'request';

export function OverviewTab() {
  const e = useEmployee();
  const org = useOrganisation();
  const request = useMyRequest(e.isMe);
  const [editing, setEditing] = useState<Editing>();
  const close = () => setEditing(undefined);
  const edit = (kind: Editing, label: string) => (
    <Button look="quiet" onClick={() => setEditing(kind)}>
      Edit<span className="sr-only"> {label}</span>
    </Button>
  );
  // An owner edits their own record directly. Everyone else asks.
  const asks = e.isMe && !e.canEdit;
  const schedule =
    org.data?.schedules.find((s) => s.id === e.workScheduleId) ?? org.data?.schedules.find((s) => s.isDefault);
  const manager = e.manager && (e.isMe ? e.manager.name : <Link to={`/app/people/${e.manager.id}`} className="text-accent underline">{e.manager.name}</Link>);
  return (
    <div className="space-y-5">
      {request?.state === 'pending' && (
        <Notice>
          Your request to change your details is waiting for approval.{' '}
          <Link to={`/app/approvals/${request.id}`} className="font-semibold underline">
            See it
          </Link>
        </Notice>
      )}
      {request?.state === 'returned' && (
        <Notice kind="warn">
          Your request was sent back: {request.comment}{' '}
          <button type="button" className="font-semibold underline" onClick={() => setEditing('request')}>
            Correct it and send it again
          </button>
        </Notice>
      )}
      <Section title="Personal" action={e.canEdit && edit('personal', 'personal details')}>
        <Details
          items={[
            ['Legal name', e.legalName],
            ['Preferred name', e.preferredName],
            ['Date of birth', formatDate(e.dateOfBirth)],
            ['Sex', e.sex && (e.sex === 'female' ? 'Female' : 'Male')],
            ['Nationality', e.nationality],
          ]}
        />
        {asks && !request && <AskForChange onClick={() => setEditing('request')} />}
      </Section>
      <Section title="Contact" action={(e.canEdit || e.isMe) && edit('contact', 'contact details')}>
        <Details
          items={[
            ['Personal email', e.personalEmail],
            ['Phone', e.phone],
            ['Address', e.address],
          ]}
        />
      </Section>
      <Section title="Work" action={e.canEdit && edit('work', 'work details')}>
        <Details
          items={[
            ['Staff number', e.staffNumber],
            ['Work email', e.workEmail],
            ['Work phone', e.workPhone],
            ['Manager', manager],
            ['People reporting to them', String(e.reports)],
            ['Contract', EMPLOYMENT[e.employmentType]],
            ['Started', formatDate(e.startDate)],
            ['Probation ends', formatDate(e.probationEnd)],
            ['Contract ends', formatDate(e.contractEnd)],
            ['Working days', schedule?.name],
          ]}
        />
      </Section>
      {e.sensitive && (
        <Section title="Identity and payment" action={e.canEdit && edit('sensitive', 'identity and payment details')}>
          <Details
            items={SENSITIVE_FIELDS.map((field): [string, ReactNode] => [
              SENSITIVE[field],
              e.sensitive?.[field] && <Secret id={e.id} field={field} masked={e.sensitive[field]} />,
            ])}
          />
          {asks && !request && <AskForChange onClick={() => setEditing('request')} />}
        </Section>
      )}
      {(e.status === 'notice' || e.status === 'exited') && (
        <Section title="Leaving">
          <Details
            items={[
              ['Reason', e.leavingReason && LEAVING[e.leavingReason]],
              ['Notice given', formatDate(e.noticeDate)],
              ['Last day', formatDate(e.lastDay)],
              ['Notes', e.leavingNotes],
            ]}
          />
        </Section>
      )}
      {editing === 'personal' && <PersonalDialog employee={e} onClose={close} />}
      {editing === 'contact' && <ContactDialog employee={e} onClose={close} />}
      {editing === 'work' && <WorkDialog employee={e} onClose={close} />}
      {editing === 'sensitive' && <SensitiveDialog employee={e} onClose={close} />}
      {editing === 'request' && <ProfileChangeDialog employee={e} request={request} onClose={close} />}
    </div>
  );
}

const AskForChange = ({ onClick }: { onClick: () => void }) => (
  <Button look="plain" onClick={onClick} className="mt-3">
    Ask for a change
  </Button>
);

/** Masked until asked for. The API logs each time it is shown. */
function Secret({ id, field, masked }: { id: string; field: SensitiveField; masked: string }) {
  const reveal = useMutation({
    mutationFn: () => api.post<{ value: string | null }>(`/employees/${id}/reveal`, { field }),
    // Kept only while it is on screen.
    gcTime: 0,
  });
  if (reveal.data) return reveal.data.value;
  return (
    <span className="flex flex-wrap items-center gap-3">
      <span aria-label={`Ends in ${masked.replace(/•/g, '') || 'hidden characters'}`} role="img">
        {masked}
      </span>
      <button
        type="button"
        disabled={reveal.isPending}
        onClick={() => reveal.mutate()}
        className="min-h-6 font-semibold text-accent underline"
      >
        Show<span className="sr-only"> {SENSITIVE[field]}</span>
      </button>
      {reveal.error && <span role="alert" className="text-danger">{messageOf(reveal.error)}</span>}
    </span>
  );
}
