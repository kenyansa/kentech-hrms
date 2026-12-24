import { type BuiltInRole, holdsAll, type RoleInput, roleInput, type RoleView } from '@hrms/shared';
import { ApiError, isUniqueViolation } from '../../lib/errors.ts';
import { type Context, route } from '../../lib/route.ts';
import { grantsOf } from '../auth/session.ts';
import { mayGiveRole } from './service.ts';

/** For the audit log, such as "leave.read (team)". */
const inWords = (grants: { permission: string; scope: string }[]) => grants.map((g) => `${g.permission} (${g.scope})`).sort();

/** Nobody can put more into a role than they hold themselves. */
function readRole({ me, req }: Context): RoleInput {
  const input = roleInput.parse(req.body);
  if (!holdsAll(me.grants, input.grants)) throw new ApiError(403, 'cannot_give_role');
  return input;
}

/** Loads a role to change, and locks the company so that such changes take turns. */
async function lockRole({ tx, me, id }: Context) {
  await tx.$queryRaw`SELECT id FROM company WHERE id = ${me.company.id}::uuid FOR UPDATE`;
  const role = await tx.role.findUniqueOrThrow({ where: { id }, include: { permissions: true } });
  if (role.builtIn) throw new ApiError(409, 'built_in_role');
  // Taking something away from others is giving in reverse, so the same rule holds.
  if (!mayGiveRole(me, role)) throw new ApiError(403, 'cannot_give_role');
  return role;
}

const nameTaken = (err: unknown) => {
  throw isUniqueViolation(err) ? new ApiError(409, 'name_taken', 'name') : err;
};

export const roleRoutes = [
  route('get', '/roles', 'user.invite', async ({ tx, me }): Promise<RoleView[]> => {
    const roles = await tx.role.findMany({
      include: { permissions: true, _count: { select: { users: true } } },
      orderBy: { name: 'asc' },
    });
    return roles.map((r) => ({
      id: r.id,
      name: r.name,
      builtIn: r.builtIn as BuiltInRole | null,
      grants: grantsOf(r).map(({ permission, scope }) => ({ permission, scope })),
      canGive: mayGiveRole(me, r),
      people: r._count.users,
    }));
  }),

  route('post', '/roles', 'role.manage', async (context) => {
    const { tx, me, audit } = context;
    const { name, grants } = readRole(context);
    const companyId = me.company.id;
    const { id } = await tx.role.create({ data: { companyId, name } }).catch(nameTaken);
    await tx.rolePermission.createMany({ data: grants.map((grant) => ({ companyId, roleId: id, ...grant })) });
    await audit({ action: 'role.created', entity: 'role', entityId: id, after: { name, grants: inWords(grants) } });
    return { id };
  }),
  route(
    'put',
    '/roles/:id',
    'role.manage',
    async (context) => {
      const { tx, me, id, audit } = context;
      const before = await lockRole(context);
      const { name, grants } = readRole(context);
      await tx.role.update({ where: { id }, data: { name } }).catch(nameTaken);
      await tx.rolePermission.deleteMany({ where: { roleId: id } });
      await tx.rolePermission.createMany({ data: grants.map((grant) => ({ companyId: me.company.id, roleId: id, ...grant })) });
      await audit({
        action: 'role.changed',
        entity: 'role',
        entityId: id,
        before: { name: before.name, grants: inWords(before.permissions) },
        after: { name, grants: inWords(grants) },
      });
    },
    'role',
  ),
  route(
    'delete',
    '/roles/:id',
    'role.manage',
    async (context) => {
      const { tx, id, audit } = context;
      const { name, permissions } = await lockRole(context);
      // Old versions of approval steps count too: requests that are still open follow them.
      const uses = (await tx.userRole.count({ where: { roleId: id } })) + (await tx.workflowStep.count({ where: { roleId: id } }));
      if (uses > 0) throw new ApiError(409, 'role_in_use');
      await tx.role.delete({ where: { id } });
      await audit({ action: 'role.deleted', entity: 'role', entityId: id, before: { name, grants: inWords(permissions) } });
    },
    'role',
  ),
];
