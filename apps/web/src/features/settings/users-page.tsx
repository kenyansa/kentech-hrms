import { inviteInput, userRolesInput, type UserStatus, type UserView } from '@hrms/shared';
import { useMutation } from '@tanstack/react-query';
import { Ellipsis } from 'lucide-react';
import { DropdownMenu } from 'radix-ui';
import { type ComponentProps, useState } from 'react';
import { PageTitle, useSignedIn } from '../../components/app-layout.tsx';
import { Badge } from '../../components/badge.tsx';
import { Button } from '../../components/button.tsx';
import { DataTable } from '../../components/data-table.tsx';
import { Dialog } from '../../components/dialog.tsx';
import { Field } from '../../components/field.tsx';
import { Notice } from '../../components/notice.tsx';
import { api, ApiError, messageOf } from '../../lib/api.ts';
import { can, queryClient } from '../../lib/session.ts';
import { useApiForm } from '../../lib/use-api-form.ts';
import { useList } from '../../lib/use-list.ts';
import { useRoles } from './roles-page.tsx';

const STATUS: Record<UserStatus, ComponentProps<typeof Badge>> = {
  active: { tone: 'good', children: 'Active' },
  invited: { tone: 'warn', children: 'Invited' },
  invite_expired: { tone: 'warn', children: 'Invitation expired' },
  unverified: { tone: 'warn', children: 'Email not verified' },
  disabled: { tone: 'bad', children: 'Disabled' },
  no_access: { tone: 'bad', children: 'No access' },
};

const refreshUsers = () => queryClient.invalidateQueries({ queryKey: ['/users'] });

/** Things to confirm before doing. */
const CONFIRM = {
  disable: {
    label: 'Disable',
    path: 'disable',
    title: (name: string) => `Disable ${name}?`,
    text: 'They are signed out at once and cannot sign in again until you enable them.',
    done: (name: string) => `${name} is disabled.`,
  },
  enable: {
    label: 'Enable',
    path: 'enable',
    title: (name: string) => `Enable ${name}?`,
    text: 'They can sign in again with the roles they had.',
    done: (name: string) => `${name} can sign in again.`,
  },
  resetTwoFactor: {
    label: 'Reset two-factor login',
    path: 'two-factor-reset',
    title: (name: string) => `Reset two-factor login for ${name}?`,
    text: 'Do this only if you are sure they asked, for example by calling them. They are signed out and told by email.',
    done: (name: string) => `${name} can set up two-factor login again.`,
  },
  inviteAgain: {
    label: 'Send invitation again',
    path: 'invitation',
    title: (name: string) => `Send ${name} a new invitation?`,
    text: 'The old link stops working.',
    done: (name: string) => `We sent ${name} a new invitation.`,
  },
};
type Action = keyof typeof CONFIRM;

type Open = { kind: 'invite' } | { kind: 'roles'; user: UserView } | { kind: Action; user: UserView };

export function UsersPage() {
  const list = useList<UserView>('/users');
  const [open, setOpen] = useState<Open>();
  const [done, setDone] = useState<string>();
  const finish = (message: string) => {
    setOpen(undefined);
    setDone(message);
    void refreshUsers();
  };
  const show = (next: Open) => {
    setDone(undefined);
    setOpen(next);
  };
  const close = () => setOpen(undefined);

  return (
    <>
      <PageTitle
        title="Users"
        intro="People who can sign in to your company."
        action={<Button onClick={() => show({ kind: 'invite' })}>Invite someone</Button>}
      />
      {done && (
        <div className="mb-4">
          <Notice>{done}</Notice>
        </div>
      )}
      <DataTable
        label="Users"
        list={list}
        empty="Nobody yet."
        searchLabel="Search by name or email"
        columns={[
          {
            title: 'Name',
            cell: (u) => (
              <>
                <span className="font-medium">{u.name}</span>
                {u.isMe && <span className="text-muted"> (you)</span>}
                <span className="block text-muted">{u.email}</span>
              </>
            ),
          },
          { title: 'Roles', cell: (u) => u.roles.map((r) => r.name).join(', ') },
          { title: 'Status', cell: (u) => <Badge {...STATUS[u.status]} /> },
          { title: 'Two-factor', cell: (u) => (u.twoFactorOn ? 'On' : 'Off') },
          { title: 'Actions', cell: (u) => <UserMenu user={u} onChoose={show} /> },
        ]}
      />
      {open?.kind === 'invite' && <InviteDialog onClose={close} onDone={finish} />}
      {open?.kind === 'roles' && <RolesDialog user={open.user} onClose={close} onDone={finish} />}
      {open && open.kind !== 'invite' && open.kind !== 'roles' && (
        <ConfirmDialog action={open.kind} user={open.user} onClose={close} onDone={finish} />
      )}
    </>
  );
}

function UserMenu({ user, onChoose }: { user: UserView; onChoose: (open: Open) => void }) {
  const me = useSignedIn();
  if (user.isMe) return null;
  const invited = user.status === 'invited' || user.status === 'invite_expired';
  const actions: (Action | false)[] = [
    invited && 'inviteAgain',
    can(me, 'role.manage') && user.twoFactorOn && 'resetTwoFactor',
    can(me, 'user.disable') && (user.status === 'disabled' ? 'enable' : 'disable'),
  ];
  const itemStyle = 'cursor-pointer rounded-md px-3 py-2.5 text-sm outline-none data-highlighted:bg-page';
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger
        aria-label={`Actions for ${user.name}`}
        className="grid size-11 place-items-center rounded-lg text-muted hover:bg-page"
      >
        <Ellipsis size={20} aria-hidden />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" className="z-30 min-w-52 rounded-lg border border-line bg-white p-1 shadow-lg">
          {can(me, 'user.invite') && (
            <DropdownMenu.Item className={itemStyle} onSelect={() => onChoose({ kind: 'roles', user })}>
              Change roles
            </DropdownMenu.Item>
          )}
          {actions
            .filter((action) => action !== false)
            .map((action) => (
              <DropdownMenu.Item key={action} className={itemStyle} onSelect={() => onChoose({ kind: action, user })}>
                {CONFIRM[action].label}
              </DropdownMenu.Item>
            ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

interface DialogProps {
  onClose: () => void;
  onDone: (message: string) => void;
}

function ConfirmDialog({ action, user, onClose, onDone }: DialogProps & { action: Action; user: UserView }) {
  const { title, text, label, path, done } = CONFIRM[action];
  const change = useMutation({
    mutationFn: () => api.post(`/users/${user.id}/${path}`),
    onSuccess: () => onDone(done(user.name)),
  });
  return (
    <Dialog title={title(user.name)} description={text} onClose={onClose}>
      <div className="space-y-4">
        {change.error && <Notice kind="error">{messageOf(change.error)}</Notice>}
        <div className="flex justify-end gap-3">
          <Button look="plain" onClick={onClose}>
            Cancel
          </Button>
          <Button look={action === 'disable' ? 'danger' : 'primary'} busy={change.isPending} onClick={() => change.mutate()}>
            {label}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

/** Lists every role, but only allows the ones this person may give. */
function RoleChoices({ error, kept = [], ...input }: ComponentProps<'input'> & { error?: string; kept?: string[] }) {
  const roles = useRoles();
  return (
    <fieldset>
      <legend className="mb-1.5 text-sm font-medium">Roles</legend>
      <div className="divide-y divide-line rounded-lg border border-line">
        {roles.data?.map((role) => (
          <label key={role.id} className="flex min-h-11 items-center gap-3 px-3 text-sm has-disabled:text-muted">
            <input
              type="checkbox"
              {...input}
              value={role.id}
              disabled={!role.canGive && !kept.includes(role.id)}
              className="size-5 accent-accent"
            />
            {role.name}
          </label>
        ))}
      </div>
      <p className="mt-1.5 text-sm text-muted">
        Everyone except an auditor is also an Employee. Roles you cannot give are greyed out.
      </p>
      {(error || roles.error) && (
        <p role="alert" className="mt-1.5 text-sm text-danger">
          {error ?? messageOf(roles.error)}
        </p>
      )}
    </fieldset>
  );
}

function InviteDialog({ onClose, onDone }: DialogProps) {
  const { register, onSubmit, errors, error, busy } = useApiForm(
    inviteInput,
    { name: '', email: '', roleIds: [] },
    async (values) => {
      try {
        await api.post('/users', values);
      } catch (err) {
        // The person exists now even if the email failed, so the list must show them.
        if (err instanceof ApiError && err.code === 'email_not_sent') void refreshUsers();
        throw err;
      }
      onDone(`We sent an invitation to ${values.email}.`);
    },
  );
  return (
    <Dialog
      title="Invite someone"
      description="They get a link that works once, within three days."
      onClose={onClose}
    >
      <form onSubmit={(event) => void onSubmit(event)} noValidate className="space-y-5">
        {error && <Notice kind="error">{messageOf(error)}</Notice>}
        <Field label="Name" autoComplete="off" error={errors.name?.message} {...register('name')} />
        <Field label="Email" type="email" autoComplete="off" error={errors.email?.message} {...register('email')} />
        <RoleChoices error={errors.roleIds?.message} {...register('roleIds')} />
        <Button type="submit" busy={busy} className="w-full">
          Send invitation
        </Button>
      </form>
    </Dialog>
  );
}

function RolesDialog({ user, onClose, onDone }: DialogProps & { user: UserView }) {
  const held = user.roles.map((r) => r.id);
  const { register, onSubmit, errors, error, busy } = useApiForm(userRolesInput, { roleIds: held }, async (values) => {
    await api.put(`/users/${user.id}/roles`, values);
    onDone(`${user.name}’s roles have changed.`);
  });
  return (
    <Dialog title={`Roles for ${user.name}`} description="Changes apply at once." onClose={onClose}>
      <form onSubmit={(event) => void onSubmit(event)} noValidate className="space-y-5">
        {error && <Notice kind="error">{messageOf(error)}</Notice>}
        <RoleChoices kept={held} error={errors.roleIds?.message} {...register('roleIds')} />
        <Button type="submit" busy={busy} className="w-full">
          Save roles
        </Button>
      </form>
    </Dialog>
  );
}
