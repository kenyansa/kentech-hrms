import type { EmailOutbox } from '../generated/prisma/client.ts';
import { companiesWithEmails, withCompany } from '../lib/db.ts';
import { readBody, sendEmail } from '../lib/email.ts';
import { safeError } from '../lib/errors.ts';
import { readKept } from '../lib/files.ts';
import { exportFile } from '../modules/reports/files.ts';

const MINUTE = 60_000;
/** Waits between tries. After the last one the email is given up, about a day after the first. */
const WAITS = [1, 5, 15, 60, 240, 480, 720].map((minutes) => minutes * MINUTE);
/** Another worker may take an email again after this, if the one sending it has stopped. */
const HOLD = 5 * MINUTE;
const BATCH = 20;

/** Takes emails that are due, so that no other worker sends them too. */
const take = (companyId: string) =>
  withCompany(companyId, async (tx) => {
    const due = await tx.$queryRaw<{ id: string }[]>`
      SELECT id::text FROM email_outbox
      WHERE sent_at IS NULL AND failed_at IS NULL AND send_at <= now()
      ORDER BY send_at, created_at LIMIT ${BATCH} FOR UPDATE SKIP LOCKED`;
    const ids = due.map((row) => row.id);
    await tx.emailOutbox.updateMany({
      where: { id: { in: ids } },
      data: { sendAt: new Date(Date.now() + HOLD), attempts: { increment: 1 } },
    });
    return tx.emailOutbox.findMany({ where: { id: { in: ids } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
  });

const attachmentOf = async ({ companyId, attachmentId }: EmailOutbox) => {
  if (!attachmentId) return undefined;
  const file = await withCompany(companyId, (tx) => exportFile(tx, attachmentId));
  return { name: file.name, type: file.type, content: await readKept(file.storageKey) };
};

async function send(email: EmailOutbox) {
  let data;
  try {
    await sendEmail({ to: email.to, subject: email.subject, text: readBody(email), attachment: await attachmentOf(email) });
    // A sign-in link has no reason to stay once it is in the inbox.
    data = { sentAt: new Date(), body: null };
  } catch (err) {
    const wait = WAITS[email.attempts - 1];
    const level = wait ? 'warn' : 'error';
    console.error(JSON.stringify({ level, job: 'email', id: email.id, attempts: email.attempts, error: safeError(err) }));
    data = wait ? { sendAt: new Date(Date.now() + wait) } : { failedAt: new Date(), body: null };
  }
  await withCompany(email.companyId, (tx) => tx.emailOutbox.update({ where: { id: email.id }, data }));
}

/**
 * Sends everything that is due. Each email is taken, sent and marked in turn, so a slow mail server
 * holds no database transaction. If the worker dies in between, that email may arrive twice.
 */
export async function sendDueEmails() {
  let sent = 0;
  for (const companyId of await companiesWithEmails()) {
    for (const email of await take(companyId)) {
      await send(email);
      sent++;
    }
  }
  return sent;
}
