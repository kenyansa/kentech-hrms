import type { Permission, Scope } from '@hrms/shared';
import type { Prisma } from '../../generated/prisma/client.ts';
import type { Tx } from '../../lib/db.ts';
import type { Current } from '../auth/session.ts';

/** Everyone below someone in the reporting line, however far. Not including them. */
export async function teamOf(tx: Tx, employeeId: string) {
  // UNION drops repeats, so this ends even if the data had a loop.
  const rows = await tx.$queryRaw<{ id: string }[]>`
    WITH RECURSIVE team AS (
      SELECT id FROM employee WHERE manager_id = ${employeeId}::uuid
      UNION SELECT e.id FROM employee e JOIN team t ON e.manager_id = t.id
    ) SELECT id::text FROM team`;
  return rows.map((row) => row.id);
}

/** A department and all those inside it. */
export async function departmentsWithin(tx: Tx, departmentId: string) {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    WITH RECURSIVE inside AS (
      SELECT id FROM department WHERE id = ${departmentId}::uuid
      UNION SELECT d.id FROM department d JOIN inside i ON d.parent_id = i.id
    ) SELECT id::text FROM inside`;
  return rows.map((row) => row.id);
}

/**
 * The employees a permission covers for this person, as a filter. Every query for people's records
 * must include it. Someone without an employee record has nobody in any scope but "company".
 */
export async function employeesFor(
  tx: Tx,
  me: Current,
  permission: Permission,
): Promise<Prisma.EmployeeWhereInput> {
  const scopes = me.grants[permission] ?? [];
  if (scopes.includes('company')) return {};
  const self = me.employee;
  if (!self || scopes.length === 0) return { id: { in: [] } };
  const filters: Record<Exclude<Scope, 'company'>, () => Promise<Prisma.EmployeeWhereInput> | Prisma.EmployeeWhereInput> =
    {
      own: () => ({ id: self.id }),
      team: async () => ({ id: { in: await teamOf(tx, self.id) } }),
      department: async () =>
        self.departmentId ? { departmentId: { in: await departmentsWithin(tx, self.departmentId) } } : { id: { in: [] } },
      branch: () => (self.branchId ? { branchId: self.branchId } : { id: { in: [] } }),
    };
  const allowed = [];
  for (const scope of scopes) if (scope !== 'company') allowed.push(await filters[scope]());
  return { OR: allowed };
}
