import {
  type BuiltInRole,
  holds,
  inviteInput,
  type RoleView,
  userRolesInput,
  type UserStatus,
  type UserView,
} from '@hrms/shared';
import type { Prisma } from '../../generated/prisma/client.ts';
import { sendEmail } from '../../lib/email.ts';
import { ApiError } from '../../lib/errors.ts';
import { readList } from '../../lib/list.ts';
import { type Context, route } from '../../lib/route.ts';
import { twoFactorResetEmail } from '../auth/emails.ts';
import { newLink } from '../auth/links.ts';
import { grantsOf, isShutOut, withAccess, withRoles } from '../auth/session.ts';
import { toSignInView } from '../auth/sign-in-history.ts';
import { inviteUser, mayGiveRole, requireAnOwner, rolesToGive, sendInvitation, sendOrExplain } from './service.ts';

const isOwner = (user: { roles: { role: { builtIn: string | null } }[] }) =>
  user.roles.some((r) => r.role.builtIn === 'owner');

/**
 * Loads a user to change. Locking the company makes such changes take turns, so two owners cannot
 * remove each other at the same moment. Nobody changes themselves, and only owners change owners.
 */
async function lockOther({ tx, me, id }: Context) {
  if (id === me.id) throw new ApiError(409, 'not_yourself');
  await tx.$queryRaw`SELECT id FROM company WHERE id = ${me.company.id}::uuid FOR UPDATE`;
  const user = await tx.user.findUniqueOrThrow({ where: { id }, include: withRoles });
  if (isOwner(user) && !me.isOwner) throw new ApiError(403, 'owner_only');
  return user;
}

function statusOf(user: Parameters<typeof isShutOut>[0] & {
  passwordHash: string | null;
  emailVerifiedAt: Date | null;
  emailLinks: unknown[];
}): UserStatus {
  if (user.disabledAt) return 'disabled';
  if (isShutOut(user)) return 'no_access';
  if (!user.passwordHash) return user.emailLinks.length > 0 ? 'invited' : 'invite_expired';
  return user.emailVerifiedAt ? 'active' : 'unverified';
}

export const userRoutes = [
  route('get', '/users', 'user.invite', async ({ tx, me, req }) => {
    const { search, range, toPage } = readList(req);
    const where: Prisma.UserWhereInput = search
      ? {
          OR: [
            { name: { contains: search, mode: 'insensitive' } },
            { email: { contains: search, mode: 'insensitive' } },
          ],
        }
      : {};
    const users = await tx.user.findMany({
      where,
      ...range,
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      include: {
        ...withAccess,
        roles: { include: { role: true }, orderBy: { role: { name: 'asc' } } },
        emailLinks: { where: { kind: 'invite', expiresAt: { gt: new Date() } }, select: { id: true } },
      },
    });
    const items = users.map((u): UserView => ({
      id: u.id,
      name: u.name,
      email: u.email,
      status: statusOf(u),
      twoFactorOn: u.totpEnabledAt !== null,
      roles: u.roles.map(({ role }) => ({ id: role.id, name: role.name })),
      isMe: u.id === me.id,
    }));
    return toPage(items, await tx.user.count({ where }));
  }),

  route('post', '/users', 'user.invite', async (context) => {
    const { name, email, roleIds } = inviteInput.parse(context.req.body);
    const user = await inviteUser(context, { name, email, roleIds });
    return { id: user.id };
  }),

  /** Sends a new invitation. The old link stops working. */
  route(
    'post',
    '/users/:id/invitation',
    'user.invite',
    async (context) => {
      const { tx, me, audit, afterCommit } = context;
      const user = await lockOther(context);
      if (user.passwordHash || user.disabledAt) throw new ApiError(409, 'already_joined');
      await tx.emailLink.deleteMany({ where: { userId: user.id } });
      const link = await newLink(tx, user, 'invite');
      await audit({ action: 'user.invited_again', entity: 'user', entityId: user.id });
      afterCommit(() => sendInvitation(user, me, link));
    },
    'user',
  ),

  route(
    'post',
    '/users/:id/disable',
    'user.disable',
    async (context) => {
      const { tx, me, audit } = context;
      const user = await lockOther(context);
      if (user.disabledAt) throw new ApiError(409, 'user_changed');
      await tx.user.update({ where: { id: user.id }, data: { disabledAt: new Date() } });
      await tx.session.deleteMany({ where: { userId: user.id } });
      await tx.emailLink.deleteMany({ where: { userId: user.id } });
      await requireAnOwner(tx, me.company.id);
      await audit({ action: 'user.disabled', entity: 'user', entityId: user.id });
    },
    'user',
  ),

  route(
    'post',
    '/users/:id/enable',
    'user.disable',
    async (context) => {
      const { tx, audit } = context;
      const user = await lockOther(context);
      if (!user.disabledAt) throw new ApiError(409, 'user_changed');
      await tx.user.update({ where: { id: user.id }, data: { disabledAt: null } });
      await audit({ action: 'user.enabled', entity: 'user', entityId: user.id });
    },
    'user',
  ),

  route(
    'put',
    '/users/:id/roles',
    'user.invite',
    async (context) => {
      const { tx, me, req, audit } = context;
      const { roleIds } = userRolesInput.parse(req.body);
      const user = await lockOther(context);
      const held = user.roles.map((r) => r.roleId);
      const roles = await rolesToGive(context, roleIds, held);
      if (!holds(me.grants, 'role.manage')) {
        // HR may make someone a Manager or stop them being one, and change nothing else (ADR 9).
        const kept = new Set(roles.map((r) => r.id));
        const changed = [
          ...roles.filter((r) => !held.includes(r.id)),
          ...user.roles.map((r) => r.role).filter((r) => !kept.has(r.id)),
        ];
        if (!changed.every((r) => r.builtIn === 'manager')) throw new ApiError(403, 'cannot_give_role');
      }
      await tx.userRole.deleteMany({ where: { userId: user.id } });
      await tx.userRole.createMany({
        data: roles.map((r) => ({ companyId: me.company.id, userId: user.id, roleId: r.id })),
      });
      await requireAnOwner(tx, me.company.id);
      await audit({
        action: 'user.roles_changed',
        entity: 'user',
        entityId: user.id,
        before: { roles: user.roles.map((r) => r.role.name).sort() },
        after: { roles: roles.map((r) => r.name).sort() },
      });
    },
    'user',
  ),

  /** For someone who has lost both their phone and their recovery codes. */
  route(
    'post',
    '/users/:id/two-factor-reset',
    'role.manage',
    async (context) => {
      const { tx, me, audit, afterCommit } = context;
      const user = await lockOther(context);
      if (!user.totpEnabledAt) throw new ApiError(409, 'not_set_up');
      await tx.user.update({ where: { id: user.id }, data: { totpSecret: null, totpEnabledAt: null } });
      await tx.recoveryCode.deleteMany({ where: { userId: user.id } });
      await tx.session.deleteMany({ where: { userId: user.id } });
      await audit({ action: 'user.two_factor_reset', entity: 'user', entityId: user.id });
      afterCommit(() => sendOrExplain(() => sendEmail(twoFactorResetEmail(user, me.name))));
    },
    'user',
  ),

  route('get', '/roles', 'user.invite', async ({ tx, me }): Promise<RoleView[]> => {
    const roles = await tx.role.findMany({ include: { permissions: true }, orderBy: { name: 'asc' } });
    return roles.map((r) => ({
      id: r.id,
      name: r.name,
      builtIn: r.builtIn as BuiltInRole | null,
      grants: grantsOf(r).map(({ permission, scope }) => ({ permission, scope })),
      canGive: mayGiveRole(me, r),
    }));
  }),

  /** Everyone's sign-ins. Only owners manage roles, and the plan gives this to owners. */
  route('get', '/sign-ins', 'role.manage', async ({ tx, req }) => {
    const { search, range, toPage } = readList(req);
    const where: Prisma.SignInEventWhereInput = search
      ? { user: { name: { contains: search, mode: 'insensitive' } } }
      : {};
    const events = await tx.signInEvent.findMany({
      where,
      ...range,
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      include: { user: { select: { name: true } } },
    });
    return toPage(events.map(toSignInView), await tx.signInEvent.count({ where }));
  }),
];
