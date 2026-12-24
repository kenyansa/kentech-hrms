import { type InviteInput, mayGive } from '@hrms/shared';
import { discardUnverifiedSignUp, type Tx } from '../../lib/db.ts';
import { sendEmail } from '../../lib/email.ts';
import { ApiError, isUniqueViolation } from '../../lib/errors.ts';
import type { Context } from '../../lib/route.ts';
import { invitationEmail } from '../auth/emails.ts';
import { newLink } from '../auth/links.ts';
import { type Current, grantsOf, statusesWithoutAccess } from '../auth/session.ts';

type RoleRow = Parameters<typeof grantsOf>[0];
export const mayGiveRole = (me: Current, role: RoleRow) => mayGive(me.grants, { builtIn: role.builtIn, grants: grantsOf(role) });

/**
 * Loads the roles being given. Nobody can give a permission or scope they do not hold, and
 * everyone but a pure auditor also gets the Employee role.
 */
export async function rolesToGive({ tx, me }: Context, roleIds: string[], alreadyHeld: string[] = []) {
  const all = await tx.role.findMany({ include: { permissions: true } });
  const chosen = all.filter((r) => roleIds.includes(r.id));
  // A role of another company is not in `all`, so it counts as missing.
  if (chosen.length !== new Set(roleIds).size) throw new ApiError(404, 'not_found');
  const added = chosen.filter((r) => !alreadyHeld.includes(r.id));
  if (!added.every((r) => mayGiveRole(me, r))) throw new ApiError(403, 'cannot_give_role');
  const employee = all.find((r) => r.builtIn === 'employee')!;
  if (chosen.some((r) => r.builtIn !== 'auditor') && !chosen.includes(employee)) chosen.push(employee);
  return chosen;
}

/** Adds a user and emails them a link to join. */
export async function inviteUser(context: Context, { name, email, roleIds }: InviteInput) {
  const { tx, me, audit, afterCommit } = context;
  const roles = await rolesToGive(context, roleIds);
  const companyId = me.company.id;
  // A sign-up nobody verified within a day cannot keep hold of someone's address.
  await discardUnverifiedSignUp(tx, email, 24);
  const user = await tx.user.create({ data: { companyId, name, email } }).catch((err: unknown) => {
    throw isUniqueViolation(err) ? new ApiError(409, 'email_taken') : err;
  });
  await tx.userRole.createMany({ data: roles.map((r) => ({ companyId, userId: user.id, roleId: r.id })) });
  await audit({
    action: 'user.invited',
    entity: 'user',
    entityId: user.id,
    after: { name, email, roles: roles.map((r) => r.name) },
  });
  const link = await newLink(tx, user, 'invite');
  afterCommit(() => sendInvitation(user, me, link));
  return user;
}

/** Refuses a change that would leave the company with no owner who can sign in. */
export async function requireAnOwner(tx: Tx, companyId: string) {
  const company = await tx.company.findUniqueOrThrow({ where: { id: companyId } });
  const owners = await tx.user.count({
    where: {
      disabledAt: null,
      NOT: { employee: { status: { in: statusesWithoutAccess(company) } } },
      emailVerifiedAt: { not: null },
      passwordHash: { not: null },
      roles: { some: { role: { builtIn: 'owner' } } },
    },
  });
  if (owners === 0) throw new ApiError(409, 'last_owner');
}

export const sendInvitation = (user: { name: string; email: string }, me: Context['me'], link: string) =>
  sendOrExplain(() => sendEmail(invitationEmail(user, me.name, me.company.name, link)));

/** The change is already saved, so say that only the email failed. */
export const sendOrExplain = (send: () => Promise<void>) =>
  send().catch(() => {
    throw new ApiError(502, 'email_not_sent');
  });
