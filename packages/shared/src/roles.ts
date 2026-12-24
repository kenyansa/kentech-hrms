import { z } from 'zod';
import { nameText } from './organisation.ts';
import { type Grant, type Permission, PERMISSIONS, type Scope, SCOPES } from './permissions.ts';

interface PermissionInfo {
  label: string;
  group: string;
  /**
   * Whether it can cover some people only. The others are about the company, or decide things that
   * the API only checks for the whole company.
   */
  partial?: boolean;
  /** Useless, or misleading, without this one for the same people. */
  needs?: Permission;
}

/**
 * What a company can put in its own roles. Asking for leave and claiming are left out, because
 * everyone has them through the Employee role.
 */
export const PERMISSION_INFO: Partial<Record<Permission, PermissionInfo>> = {
  'employee.read': { group: 'People', label: 'See employee records', partial: true },
  'employee.write': { group: 'People', label: 'Add and change employees', needs: 'employee.read' },
  'employee.read_sensitive': { group: 'People', label: 'See ID, tax and bank details', partial: true, needs: 'employee.read' },
  'document.read': { group: 'Documents', label: 'Open documents', partial: true, needs: 'employee.read' },
  'document.upload': { group: 'Documents', label: 'Upload documents for people', partial: true, needs: 'document.read' },
  'document.verify': { group: 'Documents', label: 'Check documents', needs: 'document.read' },
  'leave.read': { group: 'Leave', label: 'See leave', partial: true, needs: 'employee.read' },
  'leave.approve': { group: 'Leave', label: 'Read the messages with leave requests', partial: true, needs: 'leave.read' },
  'leave.adjust': { group: 'Leave', label: 'Add, cancel and correct leave', needs: 'leave.read' },
  'claim.read': { group: 'Claims', label: 'See claims', partial: true, needs: 'employee.read' },
  'claim.approve': { group: 'Claims', label: 'Allow less than was claimed', needs: 'claim.read' },
  'claim.pay': { group: 'Claims', label: 'Prepare and record payments', needs: 'claim.read' },
  'report.run': { group: 'Reports', label: 'Run reports', partial: true, needs: 'employee.read' },
  'report.build': { group: 'Reports', label: 'Build and share reports', needs: 'report.run' },
  'report.schedule': { group: 'Reports', label: 'Send reports on a schedule', needs: 'report.run' },
  'company.settings': { group: 'Settings', label: 'Company, organisation and documents' },
  'policy.manage': { group: 'Settings', label: 'Leave and claim rules' },
  'workflow.manage': { group: 'Settings', label: 'Approval steps, and moving requests' },
  'user.invite': { group: 'Access', label: 'Invite people and see users' },
  'user.disable': { group: 'Access', label: 'Turn logins off and on', needs: 'user.invite' },
  'role.manage': { group: 'Access', label: 'Roles, sign-ins and two-factor resets', needs: 'user.invite' },
  'audit.read': { group: 'Access', label: 'Read the audit log' },
};
export const PERMISSION_GROUPS = [...new Set(Object.values(PERMISSION_INFO).map((info) => info.group))];

export const SCOPE_LABELS: Record<Scope, string> = {
  own: 'Their own records',
  team: 'Everyone below them',
  department: 'Their department',
  branch: 'Their branch',
  company: 'The whole company',
};
/** Whose records each permission can cover in a role that a company makes. */
export const scopesFor = (permission: Permission): Scope[] =>
  !PERMISSION_INFO[permission] ? [] : PERMISSION_INFO[permission].partial ? ['team', 'department', 'branch', 'company'] : ['company'];

export const roleInput = z
  .object({
    name: nameText,
    grants: z
      .array(z.object({ permission: z.enum(PERMISSIONS), scope: z.enum(SCOPES) }))
      .min(1, 'Choose at least one permission')
      .max(100),
  })
  .superRefine(({ grants }, context) => {
    const fail = (message: string) => context.addIssue({ code: 'custom', path: ['grants'], message });
    const seen = new Set<Permission>();
    for (const { permission, scope } of grants) {
      const info = PERMISSION_INFO[permission];
      if (!info || !scopesFor(permission).includes(scope)) return fail('One of these cannot be given that way');
      if (seen.has(permission)) return fail('Choose each permission once');
      seen.add(permission);
      const { needs } = info;
      if (needs && !grants.some((g) => g.permission === needs && (g.scope === scope || g.scope === 'company'))) {
        return fail(`“${info.label}” also needs “${PERMISSION_INFO[needs]!.label}” for the same people`);
      }
    }
  });
export type RoleInput = z.infer<typeof roleInput>;

/** What a copy of a role starts with: what a company may give, and nothing else. */
export const copyOf = (grants: Grant[]) => grants.filter(({ permission, scope }) => scopesFor(permission).includes(scope));
