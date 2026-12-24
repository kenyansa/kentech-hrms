import type { Request } from 'express';
import type { SignInView } from '@hrms/shared';
import type { SignInOutcome } from '../../generated/prisma/client.ts';
import type { Tx } from '../../lib/db.ts';

export const recordSignIn = (
  tx: Tx,
  req: Request,
  user: { id: string; companyId: string },
  outcome: SignInOutcome,
) =>
  tx.signInEvent.create({
    data: {
      companyId: user.companyId,
      userId: user.id,
      outcome,
      ip: req.ip ?? '',
      userAgent: (req.get('user-agent') ?? '').slice(0, 300),
    },
  });

export const toSignInView = (event: {
  id: string;
  createdAt: Date;
  outcome: SignInOutcome;
  ip: string;
  userAgent: string;
  user: { name: string };
}): SignInView => ({
  id: event.id,
  at: event.createdAt.toISOString(),
  name: event.user.name,
  outcome: event.outcome,
  ip: event.ip,
  userAgent: event.userAgent,
});
