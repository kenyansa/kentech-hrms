import { copyOf, PERMISSION_GROUPS, PERMISSION_INFO, type Grant, type Permission, roleInput, type RoleView, SCOPE_LABELS, SCOPES, scopesFor, type Scope } from '@hrms/shared';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { PageTitle, useSignedIn } from '../../components/app-layout.tsx';
import { Badge } from '../../components/badge.tsx';
import { Button } from '../../components/button.tsx';
import { Field, SelectField } from '../../components/field.tsx';
import { ConfirmDialog, finish, FormDialog } from '../../components/form-dialog.tsx';
import { Loading, Notice } from '../../components/notice.tsx';
import { api, messageOf } from '../../lib/api.ts';
import { words } from '../../lib/format.ts';
import { can } from '../../lib/session.ts';
import { useApiForm } from '../../lib/use-api-form.ts';

export const useRoles = () => useQuery({ queryKey: ['/roles'], queryFn: () => api.get<RoleView[]>('/roles') });

/** Only the Employee role has these, so no company can give them. */
const OWN: Partial<Record<Permission, string>> = { 'leave.request': 'Ask for leave', 'claim.submit': 'Claim expenses' };
const labelOf = (permission: Permission) => PERMISSION_INFO[permission]?.label ?? OWN[permission] ?? words(permission);

function Grants({ grants }: { grants: Grant[] }) {
  return (
    <dl className="mt-3 space-y-3 text-sm">
      {SCOPES.map((scope) => {
        const permissions = grants.filter((g) => g.scope === scope);
        if (permissions.length === 0) return null;
        return (
          <div key={scope} className="sm:grid sm:grid-cols-[11rem_1fr] sm:gap-4">
            <dt className="font-medium">{SCOPE_LABELS[scope]}</dt>
            <dd className="text-muted">{permissions.map((g) => labelOf(g.permission)).join(' · ')}</dd>
          </div>
        );
      })}
    </dl>
  );
}

export function RolesPage() {
  const me = useSignedIn();
  const roles = useRoles();
  const [open, setOpen] = useState<{ what: 'add' | 'change' | 'delete'; role?: RoleView }>();
  const close = () => setOpen(undefined);
  const manages = can(me, 'role.manage');
  return (
    <>
      <PageTitle
        title="Roles"
        intro="What each role may do, and whose records it covers. Someone with several roles can do all of it."
        action={manages && <Button onClick={() => setOpen({ what: 'add' })}>Add a role</Button>}
      />
      {roles.error && <Notice kind="error">{messageOf(roles.error)}</Notice>}
      {roles.isPending && <Loading />}
      <ul className="divide-y divide-line rounded-xl border border-line bg-white">
        {roles.data?.map((role) => (
          <li key={role.id} className="p-5">
            <h2 className="flex flex-wrap items-center gap-3 text-base">
              {role.name} {role.builtIn && <Badge>Built in</Badge>}
              <span className="text-sm font-normal text-muted">{role.people === 1 ? '1 person' : `${role.people} people`}</span>
            </h2>
            <Grants grants={role.grants} />
            {manages && role.canGive && role.builtIn !== 'employee' && (
              <p className="mt-2 -ml-4">
                <Button look="quiet" onClick={() => setOpen({ what: 'add', role })}>
                  Copy<span className="sr-only">: {role.name}</span>
                </Button>
                {!role.builtIn && (
                  <>
                    <Button look="quiet" onClick={() => setOpen({ what: 'change', role })}>
                      Change<span className="sr-only">: {role.name}</span>
                    </Button>
                    <Button look="quiet" onClick={() => setOpen({ what: 'delete', role })}>
                      Delete<span className="sr-only">: {role.name}</span>
                    </Button>
                  </>
                )}
              </p>
            )}
          </li>
        ))}
      </ul>
      {open && open.what !== 'delete' && <RoleDialog role={open.role} isNew={open.what === 'add'} onClose={close} />}
      {open?.what === 'delete' && (
        <ConfirmDialog
          title={`Delete “${open.role!.name}”?`}
          text="This works only if nobody has it and no approval step uses it."
          label="Delete"
          danger
          run={() => api.delete(`/roles/${open.role!.id}`)}
          done="Role deleted."
          onClose={close}
        />
      )}
    </>
  );
}

function RoleDialog({ role, isNew, onClose }: { role?: RoleView; isNew: boolean; onClose: () => void }) {
  const me = useSignedIn();
  const form = useApiForm(roleInput, { name: role ? (isNew ? `Copy of ${role.name}` : role.name) : '', grants: role ? copyOf(role.grants) : [] }, async (values) => {
    await (isNew ? api.post('/roles', values) : api.put(`/roles/${role!.id}`, values));
    finish(onClose, isNew ? 'Role added. Give it to people under Users.' : 'Role changed.');
  });
  const { register, setValue, watch, errors, formState } = form;
  const grants = watch('grants');
  // Nobody can give more than they have, so the rest is not offered.
  const offered = (permission: Permission) => scopesFor(permission).filter((scope) => me.grants[permission]?.some((mine) => mine === scope || mine === 'company'));
  const set = (permission: Permission, scope: string) => {
    const rest = grants.filter((g) => g.permission !== permission);
    setValue('grants', scope ? [...rest, { permission, scope: scope as Scope }] : rest, { shouldDirty: true, shouldValidate: formState.isSubmitted });
  };
  const problem = errors.grants?.message ?? errors.grants?.root?.message;
  return (
    <FormDialog
      title={isNew ? 'Add a role' : 'Change role'}
      description={isNew ? 'Everyone also needs the Employee role for their own leave, claims and record.' : 'It changes at once for everyone who has it.'}
      form={form}
      submit={isNew ? 'Add role' : 'Save'}
      onClose={onClose}
    >
      <Field label="Name" error={errors.name?.message} {...register('name')} />
      {PERMISSION_GROUPS.map((group) => (
        <fieldset key={group} className="space-y-4 border-t border-line pt-4">
          <legend className="float-left mb-3 w-full font-semibold">{group}</legend>
          {(Object.keys(PERMISSION_INFO) as Permission[])
            .filter((permission) => PERMISSION_INFO[permission]!.group === group && offered(permission).length > 0)
            .map((permission) => (
              <SelectField
                key={permission}
                label={labelOf(permission)}
                none="No"
                options={offered(permission).map((scope) => [scope, SCOPE_LABELS[scope]] as const)}
                value={grants.find((g) => g.permission === permission)?.scope ?? ''}
                onChange={(event) => set(permission, event.target.value)}
              />
            ))}
        </fieldset>
      ))}
      {problem && <Notice kind="error">{problem}</Notice>}
    </FormDialog>
  );
}
