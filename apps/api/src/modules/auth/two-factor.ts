import { randomBytes } from 'node:crypto';
import { codeInput, type RecoveryCodes, type TwoFactorSetup } from '@hrms/shared';
import { countAttempt } from '../../lib/attempts.ts';
import { withCompany } from '../../lib/db.ts';
import { sendEmail } from '../../lib/email.ts';
import { decrypt, encrypt } from '../../lib/encryption.ts';
import { ApiError } from '../../lib/errors.ts';
import { type Context, route } from '../../lib/route.ts';
import { hashToken } from '../../lib/tokens.ts';
import { twoFactorOnEmail } from './emails.ts';
import { recordSignIn } from './sign-in-history.ts';
import { matchCode, newSecret, setupUri, toBase32 } from './totp.ts';

const RECOVERY_CODES = 8;

/** Recovery codes are typed by hand, so ignore spaces, dashes and case. */
const hashRecoveryCode = (code: string) => hashToken(code.replace(/[\s-]/g, '').toUpperCase());
const newRecoveryCode = () =>
  toBase32(randomBytes(10))
    .slice(0, 12)
    .replace(/(.{4})(?=.)/g, '$1-');

const secretContext = (userId: string) => `user:${userId}:totp`;

/** Per account as well as per address, so changing address gives no more guesses at six digits. */
const countCode = ({ me, req }: Context) =>
  countAttempt({ name: 'code-user', who: me.id, max: 10 }, { name: 'code-ip', who: req.ip ?? '', max: 10 });

const digitsOnly = (code: string) => (/^[\d\s]+$/.test(code) ? code.replace(/\s/g, '') : code);

export const twoFactorRoutes = [
  // Open to anyone past the password: a new owner has no other way in, and an employee may opt in.
  route('post', '/auth/two-factor/setup', 'password', async ({ tx, me }) => {
    const secret = newSecret();
    const { count } = await tx.user.updateMany({
      where: { id: me.id, totpEnabledAt: null },
      data: { totpSecret: encrypt(secret, secretContext(me.id)) },
    });
    if (count === 0) throw new ApiError(409, 'already_set_up');
    return { secret, uri: setupUri(secret, me.email) } satisfies TwoFactorSetup;
  }),

  route('post', '/auth/two-factor/enable', 'password', async (context) => {
    const { req, tx, me, audit, afterCommit } = context;
    const code = digitsOnly(codeInput.parse(req.body).code);
    const takeBack = await countCode(context);
    const { totpSecret, totpEnabledAt, companyId } = await tx.user.findUniqueOrThrow({ where: { id: me.id } });
    if (totpEnabledAt || !totpSecret) throw new ApiError(409, 'already_set_up');
    const step = matchCode(decrypt(totpSecret, secretContext(me.id)), code);
    if (step === null) throw new ApiError(400, 'wrong_code');

    const { count } = await tx.user.updateMany({
      where: { id: me.id, totpEnabledAt: null, totpSecret },
      data: { totpEnabledAt: new Date(), totpLastStep: step },
    });
    if (count === 0) throw new ApiError(409, 'already_set_up');
    const codes = Array.from({ length: RECOVERY_CODES }, newRecoveryCode);
    await tx.recoveryCode.deleteMany({ where: { userId: me.id } });
    await tx.recoveryCode.createMany({
      data: codes.map((c) => ({ companyId, userId: me.id, codeHash: hashRecoveryCode(c) })),
    });
    // Any other session made with the password alone must prove itself again.
    await tx.session.deleteMany({ where: { userId: me.id, id: { not: me.sessionId } } });
    await tx.session.update({ where: { id: me.sessionId }, data: { verified: true } });
    await audit({ action: 'user.two_factor_on', entity: 'user', entityId: me.id });
    afterCommit(async () => {
      await takeBack();
      // The codes are shown only once, so a failed email must not lose them.
      await sendEmail(twoFactorOnEmail(me)).catch(() => undefined);
    });
    return { codes } satisfies RecoveryCodes;
  }),

  route('post', '/auth/two-factor/verify', 'password', async (context) => {
    const { req, tx, me, audit, afterCommit } = context;
    const code = digitsOnly(codeInput.parse(req.body).code);
    const takeBack = await countCode(context);
    const user = await tx.user.findUniqueOrThrow({ where: { id: me.id } });
    if (!user.totpEnabledAt || !user.totpSecret) throw new ApiError(409, 'not_set_up');

    const step = matchCode(decrypt(user.totpSecret, secretContext(me.id)), code);
    // Both are single conditional writes, so neither kind of code works twice.
    const { count } =
      step === null
        ? await tx.recoveryCode.deleteMany({ where: { userId: me.id, codeHash: hashRecoveryCode(code) } })
        : await tx.user.updateMany({
            where: { id: me.id, totpLastStep: { lt: step } },
            data: { totpLastStep: step },
          });
    if (count === 0) {
      // Saved in its own transaction, because the error undoes this one.
      await withCompany(user.companyId, (own) => recordSignIn(own, req, user, 'wrong_code'));
      throw new ApiError(400, 'wrong_code');
    }
    await tx.session.update({ where: { id: me.sessionId }, data: { verified: true } });
    await recordSignIn(tx, req, user, 'signed_in');
    if (step === null) await audit({ action: 'user.recovery_code_used', entity: 'user', entityId: me.id });
    afterCommit(takeBack);
  }),
];
