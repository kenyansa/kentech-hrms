import type { Prisma } from '../generated/prisma/client.ts';
import type { Tx } from './db.ts';

export interface Change {
  /** Such as "user.invited". */
  action: string;
  entity: 'company' | 'user' | 'role' | 'employee' | 'document' | 'organisation' | 'workflow' | 'approval' | 'leave' | 'claim' | 'payment' | 'report' | 'schedule';
  entityId?: string;
  /** Never put passwords, tokens or sensitive fields in these. */
  before?: Prisma.InputJsonValue;
  after?: Prisma.InputJsonValue;
}

/** Written in the same transaction as the change, so neither can exist without the other. */
export const recordChange = (
  tx: Tx,
  who: { companyId: string; actorId: string | null; requestId?: string },
  change: Change,
) => tx.auditLog.create({ data: { ...who, ...change } });
