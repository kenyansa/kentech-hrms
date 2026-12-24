import { config } from '../../config.ts';
import type { Tx } from '../../lib/db.ts';
import { letter, queueEmails } from '../../lib/email.ts';
import { isShutOut } from '../auth/session.ts';

export interface News {
  /** One sentence, shown in the app. Never sensitive details. */
  text: string;
  /** Where it leads, such as "/app/claims/…". */
  path: string;
  /** For things that could be told twice, such as reminders. The same key is told once. */
  key?: string;
  /**
   * What the email says. Leave it out for the same sentence. Emails travel further than the app, so
   * they never name a kind of leave.
   */
  email?: { subject: string; text?: string; /** A report to attach. */ attachmentId?: string };
  /** Emailed even to people who turned other emails off. For approvals and security. */
  always?: boolean;
}

/** Tells people something in the app and by email. Those who cannot sign in are left out. */
export async function notify(tx: Tx, companyId: string, userIds: Iterable<string | null | undefined>, news: News) {
  const ids = [...new Set(userIds)].filter((id): id is string => Boolean(id));
  if (ids.length === 0) return;
  const users = await tx.user.findMany({
    where: { id: { in: ids }, emailVerifiedAt: { not: null } },
    include: { company: true, employee: { select: { status: true } } },
  });
  const told = await tx.notification.createManyAndReturn({
    data: users
      .filter((user) => !isShutOut(user))
      .map((user) => ({ companyId, userId: user.id, text: news.text, path: news.path, key: news.key ?? null })),
    skipDuplicates: true,
    select: { userId: true },
  });
  const isNew = new Set(told.map((row) => row.userId));
  const link = new URL(news.path, config.WEB_ORIGIN).href;
  await queueEmails(
    tx,
    companyId,
    users
      .filter((user) => isNew.has(user.id) && (news.always || user.emailUpdates))
      .map((user) => letter(user, news.email?.subject ?? 'News from KenTech HRMS', news.email?.text ?? news.text, link)),
    news.email?.attachmentId,
  );
}

/** Whoever runs HR. In a company without anyone in that role, the owners. */
export async function hrUsers(tx: Tx) {
  const users = await tx.user.findMany({
    where: { roles: { some: { role: { builtIn: { in: ['hr_admin', 'owner'] } } } } },
    include: { company: true, employee: { select: { status: true } }, roles: { include: { role: true } } },
  });
  const active = users.filter((user) => !isShutOut(user) && user.emailVerifiedAt);
  const hr = active.filter((user) => user.roles.some((r) => r.role.builtIn === 'hr_admin'));
  return (hr.length > 0 ? hr : active).map((user) => user.id);
}
