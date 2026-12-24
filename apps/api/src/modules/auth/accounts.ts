import { randomUUID } from 'node:crypto';
import { hash, verify } from '@node-rs/argon2';
import { BUILT_IN_ROLE_DETAILS, BUILT_IN_ROLES, type BuiltInRole, type SignUpInput } from '@hrms/shared';
import { config } from '../../config.ts';
import { giveStartingSetup } from '../organisation/setup.ts';
import { startEmployment } from '../people/job.ts';
import { recordChange } from '../../lib/audit.ts';
import { db, discardUnverifiedSignUp, findLogin, type Tx, withCompany } from '../../lib/db.ts';
import { inBackground, queueEmails } from '../../lib/email.ts';
import { isUniqueViolation } from '../../lib/errors.ts';
import { newToken } from '../../lib/tokens.ts';
import { alreadyRegisteredEmail, passwordSetEmail, resetEmail, verifyEmail } from './emails.ts';
import { newLink, useLink, withLink } from './links.ts';
import { isShutOut, withAccess } from './session.ts';

// The library's default is Argon2id with the settings OWASP recommends.
export const hashPassword = (password: string) => hash(password);

// Checked when the email is unknown, so the time taken does not reveal which emails exist.
const dummyHash = hashPassword(newToken());
export const checkPassword = async (passwordHash: string | null | undefined, password: string) =>
  (await verify(passwordHash ?? (await dummyHash), password)) && Boolean(passwordHash);

/** Stops anyone filling someone's inbox. */
const MAX_OPEN_LINKS = 3;

/** Creates a company with its built-in roles and first owner, who must still verify their email. */
async function createCompany(input: SignUpInput, passwordHash: string, requestId: string) {
  const companyId = randomUUID();
  return withCompany(companyId, async (tx) => {
    await tx.company.create({ data: { id: companyId, name: input.companyName } });
    const user = await tx.user.create({ data: { companyId, name: input.name, email: input.email, passwordHash } });
    const roles = await tx.role.createManyAndReturn({
      data: BUILT_IN_ROLES.map((builtIn) => ({ companyId, builtIn, name: BUILT_IN_ROLE_DETAILS[builtIn].name })),
    });
    await tx.userRole.createMany({
      data: roles
        .filter((r) => r.builtIn === 'owner' || r.builtIn === 'employee')
        .map((r) => ({ companyId, userId: user.id, roleId: r.id })),
    });
    const roleId = (builtIn: BuiltInRole) => roles.find((r) => r.builtIn === builtIn)!.id;
    await giveStartingSetup(tx, companyId, { hr: roleId('hr_admin'), finance: roleId('finance') });
    await recordChange(
      tx,
      { companyId, actorId: user.id, requestId },
      { action: 'company.created', entity: 'company', entityId: companyId, after: { name: input.companyName } },
    );
    await queueEmails(tx, companyId, [verifyEmail(input, input.companyName, await newLink(tx, user, 'verify'))]);
  });
}

/** Gives no sign of whether the address was already registered; only its inbox finds out. */
export async function signUp(input: SignUpInput, requestId: string) {
  const passwordHash = await hashPassword(input.password);
  await discardUnverifiedSignUp(db, input.email, 0);
  try {
    await createCompany(input, passwordHash, requestId);
  } catch (err) {
    if (!isUniqueViolation(err)) throw err;
    inBackground(async () => {
      const found = await findLogin(input.email);
      if (!found) return;
      const email = alreadyRegisteredEmail(input, new URL('/sign-in', config.WEB_ORIGIN).href);
      await withCompany(found.companyId, (tx) => queueEmails(tx, found.companyId, [email]));
    });
  }
}

/** Emails a link if the account exists and may have one. Answered before looking. */
export function requestLink(address: string, kind: 'verify' | 'reset') {
  inBackground(async () => {
    const found = await findLogin(address);
    if (!found) return;
    await withCompany(found.companyId, async (tx) => {
      const user = await tx.user.findUniqueOrThrow({ where: { id: found.userId }, include: withAccess });
      // Someone invited has no password yet, and must use their invitation.
      if (!user.passwordHash || isShutOut(user)) return;
      if (kind === 'verify' && user.emailVerifiedAt) return;
      await tx.emailLink.deleteMany({ where: { userId: user.id, expiresAt: { lte: new Date() } } });
      if ((await tx.emailLink.count({ where: { userId: user.id } })) >= MAX_OPEN_LINKS) return;
      const link = await newLink(tx, user, kind);
      const email = kind === 'verify' ? verifyEmail(user, user.company.name, link) : resetEmail(user, link);
      await queueEmails(tx, user.companyId, [email]);
    });
  });
}

export const confirmEmail = (token: string, requestId: string) =>
  withLink(token, ['verify'], async (tx, link) => {
    await useLink(tx, link.id);
    await tx.user.update({ where: { id: link.userId }, data: { emailVerifiedAt: new Date() } });
    await tx.emailLink.deleteMany({ where: { userId: link.userId, kind: 'verify' } });
    await recordAsSelf(tx, link.user, requestId, 'user.email_verified');
  });

/** Used by both invitations and resets. Either link proves that the person reads this inbox. */
export async function setPassword(token: string, password: string, requestId: string) {
  // Refuse a bad link before the slow hashing.
  await withLink(token, ['invite', 'reset'], async () => undefined);
  const passwordHash = await hashPassword(password);
  await withLink(token, ['invite', 'reset'], async (tx, link) => {
    await useLink(tx, link.id);
    const { user, userId } = link;
    await tx.user.update({
      where: { id: userId },
      data: { passwordHash, emailVerifiedAt: user.emailVerifiedAt ?? new Date() },
    });
    await tx.emailLink.deleteMany({ where: { userId } });
    // Whoever knew the old password is signed out.
    await tx.session.deleteMany({ where: { userId } });
    if (link.kind === 'invite') await startEmployment(tx, user);
    await recordAsSelf(tx, user, requestId, link.kind === 'invite' ? 'user.joined' : 'user.password_reset');
    await queueEmails(tx, user.companyId, [passwordSetEmail(user)]);
  });
}

const recordAsSelf = (tx: Tx, user: { id: string; companyId: string }, requestId: string, action: string) =>
  recordChange(
    tx,
    { companyId: user.companyId, actorId: user.id, requestId },
    { action, entity: 'user', entityId: user.id },
  );
