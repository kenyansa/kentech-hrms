/** Whose records a permission covers. `team` is everyone below you, and does not include you. */
export const SCOPES = ['own', 'team', 'department', 'branch', 'company'] as const;
export type Scope = (typeof SCOPES)[number];

export const PERMISSIONS = [
  'employee.read',
  'employee.write',
  'employee.read_sensitive',
  'document.read',
  'document.upload',
  'document.verify',
  'leave.request',
  'leave.read',
  'leave.approve',
  'leave.adjust',
  'claim.submit',
  'claim.read',
  'claim.approve',
  'claim.pay',
  'report.run',
  'report.build',
  'report.schedule',
  'company.settings',
  'policy.manage',
  'workflow.manage',
  'user.invite',
  'user.disable',
  'role.manage',
  'audit.read',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

export interface Grant {
  permission: Permission;
  scope: Scope;
}
/** What a user may do: every scope they hold for each permission, from all their roles together. */
export type Grants = Partial<Record<Permission, Scope[]>>;

export const BUILT_IN_ROLES = ['employee', 'manager', 'hr_admin', 'finance', 'auditor', 'owner'] as const;
export type BuiltInRole = (typeof BUILT_IN_ROLES)[number];

const at = (scope: Scope, ...permissions: Permission[]): Grant[] =>
  permissions.map((permission) => ({ permission, scope }));

/** The table in section 3 of the plan. Everyone except auditors also holds the Employee role. */
export const BUILT_IN_ROLE_DETAILS: Record<BuiltInRole, { name: string; grants: Grant[] }> = {
  employee: {
    name: 'Employee',
    grants: at(
      'own',
      'employee.read',
      'employee.read_sensitive',
      'document.read',
      'document.upload',
      'leave.request',
      'leave.read',
      'claim.submit',
      'claim.read',
    ),
  },
  manager: {
    name: 'Manager',
    grants: [
      ...at('own', 'leave.request', 'claim.submit'),
      ...at('team', 'employee.read', 'leave.read', 'leave.approve', 'claim.read', 'claim.approve', 'report.run'),
    ],
  },
  hr_admin: {
    name: 'HR admin',
    grants: [
      ...at('own', 'leave.request', 'claim.submit'),
      ...at(
        'company',
        'employee.read',
        'employee.write',
        'employee.read_sensitive',
        'document.read',
        'document.upload',
        'document.verify',
        'leave.read',
        'leave.approve',
        'leave.adjust',
        'report.run',
        'report.build',
        'report.schedule',
        'company.settings',
        'policy.manage',
        'workflow.manage',
        'user.invite',
        'user.disable',
      ),
    ],
  },
  finance: {
    name: 'Finance',
    grants: [
      ...at('own', 'leave.request', 'claim.submit'),
      ...at(
        'company',
        'employee.read',
        'employee.read_sensitive',
        'claim.read',
        'claim.approve',
        'claim.pay',
        'report.run',
        'report.build',
        'report.schedule',
      ),
    ],
  },
  auditor: {
    name: 'Auditor',
    grants: at('company', 'employee.read', 'leave.read', 'claim.read', 'report.run', 'audit.read'),
  },
  owner: {
    name: 'Owner',
    grants: [
      ...at('own', 'leave.request', 'claim.submit'),
      ...at('company', ...PERMISSIONS.filter((p) => p !== 'leave.request' && p !== 'claim.submit')),
    ],
  },
};

/** Adds up the grants of several roles. */
export function combineGrants(grants: Iterable<Grant>): Grants {
  const all: Grants = {};
  for (const { permission, scope } of grants) {
    const scopes = (all[permission] ??= []);
    if (!scopes.includes(scope)) scopes.push(scope);
  }
  return all;
}

export const holds = (grants: Grants, permission: Permission) => (grants[permission]?.length ?? 0) > 0;

/** Whether someone holds everything in `wanted`, and so may give it to others. */
export const holdsAll = (grants: Grants, wanted: Iterable<Grant>) =>
  [...wanted].every(({ permission, scope }) =>
    grants[permission]?.some((held) => held === scope || held === 'company'),
  );

/**
 * Whether someone may give a role to others, or take it away: they hold everything in it, or it is
 * the built-in Manager role and they run the company's users. That exception is ADR 9.
 */
export const mayGive = (grants: Grants, role: { builtIn: string | null; grants: Iterable<Grant> }) =>
  holdsAll(grants, role.grants) ||
  (role.builtIn === 'manager' && holdsAll(grants, [{ permission: 'user.invite', scope: 'company' }]));

/** How a record relates to the person asking for it. The caller has already checked the company. */
export interface Relation {
  own?: boolean;
  team?: boolean;
  department?: boolean;
  branch?: boolean;
}

/** Whether any scope held for this permission covers the record. */
export const covers = (grants: Grants, permission: Permission, relation: Relation) =>
  grants[permission]?.some((scope) => scope === 'company' || relation[scope] === true) ?? false;
