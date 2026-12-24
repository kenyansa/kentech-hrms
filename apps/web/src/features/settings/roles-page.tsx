import { type Grant, type RoleView, SCOPES } from '@hrms/shared';
import { useQuery } from '@tanstack/react-query';
import { PageTitle } from '../../components/app-layout.tsx';
import { Badge } from '../../components/badge.tsx';
import { Loading, Notice } from '../../components/notice.tsx';
import { api, messageOf } from '../../lib/api.ts';
import { words } from '../../lib/format.ts';

export const useRoles = () => useQuery({ queryKey: ['/roles'], queryFn: () => api.get<RoleView[]>('/roles') });

const SCOPE_TEXT = {
  own: 'Their own records',
  team: 'Everyone below them',
  department: 'Their department',
  branch: 'Their branch',
  company: 'The whole company',
};

function Grants({ grants }: { grants: Grant[] }) {
  return (
    <dl className="mt-3 space-y-3 text-sm">
      {SCOPES.map((scope) => {
        const permissions = grants.filter((g) => g.scope === scope);
        if (permissions.length === 0) return null;
        return (
          <div key={scope} className="sm:grid sm:grid-cols-[11rem_1fr] sm:gap-4">
            <dt className="font-medium">{SCOPE_TEXT[scope]}</dt>
            <dd className="text-muted">{permissions.map((g) => words(g.permission)).join(', ')}</dd>
          </div>
        );
      })}
    </dl>
  );
}

export function RolesPage() {
  const roles = useRoles();
  return (
    <>
      <PageTitle title="Roles" intro="What each role may do, and whose records it covers." />
      {roles.error && <Notice kind="error">{messageOf(roles.error)}</Notice>}
      {roles.isPending && <Loading />}
      <ul className="divide-y divide-line rounded-xl border border-line bg-white">
        {roles.data?.map((role) => (
          <li key={role.id} className="p-5">
            <h2 className="flex items-center gap-3 text-base">
              {role.name} {role.builtIn && <Badge>Built in</Badge>}
            </h2>
            <Grants grants={role.grants} />
          </li>
        ))}
      </ul>
    </>
  );
}
