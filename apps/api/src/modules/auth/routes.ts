import {
  emailInput,
  linkInput,
  type LinkView,
  type Me,
  setPasswordInput,
  signInInput,
  signUpInput,
} from '@hrms/shared';
import { countAttempt } from '../../lib/attempts.ts';
import { findLogin, withCompany } from '../../lib/db.ts';
import { ApiError } from '../../lib/errors.ts';
import { readList } from '../../lib/list.ts';
import { publicRoute, route } from '../../lib/route.ts';
import { checkPassword, confirmEmail, requestLink, setPassword, signUp } from './accounts.ts';
import { withLink } from './links.ts';
import { clearSessionCookie, isShutOut, nextStep, startSession, withAccess, withRoles } from './session.ts';
import { recordSignIn, toSignInView } from './sign-in-history.ts';
import { twoFactorRoutes } from './two-factor.ts';

const countLink = (ip = '') => countAttempt({ name: 'link', who: ip, max: 30 });

export const authRoutes = [
  publicRoute('post', '/auth/sign-up', async ({ req, res }) => {
    const input = signUpInput.parse(req.body);
    await countAttempt(
      { name: 'sign-up-ip', who: req.ip ?? '', max: 10 },
      { name: 'sign-up-email', who: input.email, max: 5 },
    );
    await signUp(input, res.locals.requestId);
  }),

  publicRoute('post', '/auth/verification-email', async ({ req }) => {
    const { email } = emailInput.parse(req.body);
    await countAttempt(
      { name: 'verify-ip', who: req.ip ?? '', max: 20 },
      { name: 'verify-email', who: email, max: 5 },
    );
    requestLink(email, 'verify');
  }),

  publicRoute('post', '/auth/forgotten-password', async ({ req }) => {
    const { email } = emailInput.parse(req.body);
    await countAttempt(
      { name: 'forgot-ip', who: req.ip ?? '', max: 20 },
      { name: 'forgot-email', who: email, max: 5 },
    );
    requestLink(email, 'reset');
  }),

  /** Says what a link is for, without using it up. */
  publicRoute('post', '/auth/link', async ({ req }) => {
    const { token } = linkInput.parse(req.body);
    await countLink(req.ip);
    return withLink(
      token,
      ['verify', 'invite', 'reset'],
      async (_tx, { kind, user }): Promise<LinkView> => ({
        kind,
        name: user.name,
        email: user.email,
        companyName: user.company.name,
      }),
    );
  }),

  publicRoute('post', '/auth/verify-email', async ({ req, res }) => {
    const { token } = linkInput.parse(req.body);
    await countLink(req.ip);
    await confirmEmail(token, res.locals.requestId);
  }),

  publicRoute('post', '/auth/password', async ({ req, res }) => {
    const { token, password } = setPasswordInput.parse(req.body);
    await countLink(req.ip);
    await setPassword(token, password, res.locals.requestId);
  }),

  publicRoute('post', '/auth/sign-in', async ({ req, res }) => {
    const { email, password } = signInInput.parse(req.body);
    const takeBack = await countAttempt(
      { name: 'sign-in-ip', who: req.ip ?? '', max: 10 },
      { name: 'sign-in-email', who: email, max: 10 },
    );
    const found = await findLogin(email);
    const user =
      found &&
      (await withCompany(found.companyId, (tx) =>
        tx.user.findUnique({ where: { id: found.userId }, include: { ...withAccess, ...withRoles } }),
      ));
    const ok = await checkPassword(user?.passwordHash, password);
    if (user?.passwordHash && !ok) {
      await withCompany(user.companyId, (tx) => recordSignIn(tx, req, user, 'wrong_password'));
    }
    // Someone invited, disabled or suspended gets the same answer as a wrong password.
    if (!user || !ok || isShutOut(user)) throw new ApiError(401, 'wrong_sign_in');
    // Only someone who knows the password learns this.
    if (!user.emailVerifiedAt) throw new ApiError(403, 'email_not_verified');

    const next = nextStep(
      user,
      user.roles.map((r) => r.role),
      false,
    );
    const setCookie = await withCompany(user.companyId, async (tx) => {
      // With a second factor, the sign-in is recorded once the code is right.
      if (next !== 'enter_code') await recordSignIn(tx, req, user, 'signed_in');
      return startSession(tx, user);
    });
    await takeBack();
    setCookie(res);
    return { next };
  }),

  route('post', '/auth/sign-out', 'password', async ({ tx, me, res }) => {
    await tx.session.deleteMany({ where: { id: me.sessionId } });
    clearSessionCookie(res);
  }),

  route('get', '/me', 'password', async ({ me }): Promise<Me> => {
    const { id, name, email, company, today, employee, roles, grants, next, twoFactorOn } = me;
    return {
      id,
      name,
      email,
      company: { id: company.id, name: company.name, timeZone: company.timeZone, currency: company.currency },
      today,
      employeeId: employee?.id ?? null,
      roles,
      grants: next === null ? grants : {},
      next,
      twoFactorOn,
    };
  }),

  route('get', '/me/sign-ins', 'signed-in', async ({ tx, me, req }) => {
    const { range, toPage } = readList(req);
    const where = { userId: me.id };
    const events = await tx.signInEvent.findMany({
      where,
      ...range,
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      include: { user: { select: { name: true } } },
    });
    return toPage(events.map(toSignInView), await tx.signInEvent.count({ where }));
  }),

  ...twoFactorRoutes,
];
