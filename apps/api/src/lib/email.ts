import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { createTransport } from 'nodemailer';
import { config, isProduction } from '../config.ts';
import type { Tx } from './db.ts';
import { decrypt, encrypt } from './encryption.ts';
import { safeError } from './errors.ts';

export interface Email {
  to: string;
  subject: string;
  text: string;
  /** Read from the disk only when it is sent. */
  attachment?: { name: string; type: string; content: Buffer };
}

export const letter = (to: { name: string; email: string }, subject: string, ...lines: string[]): Email => ({
  to: to.email,
  subject,
  text: [`Hello ${to.name},`, ...lines].join('\n\n'),
});

const bodyContext = (id: string) => `email:${id}`;

/**
 * Saves emails in the same transaction as the change they are about, so neither can exist without
 * the other. The worker sends them, and tries again if the mail server is down.
 */
export async function queueEmails(tx: Tx, companyId: string, emails: Email[], attachmentId?: string) {
  const rows = emails.map(({ to, subject, text }) => {
    const id = randomUUID();
    return { id, companyId, to, subject, attachmentId, body: encrypt(text, bodyContext(id)) };
  });
  if (rows.length > 0) await tx.emailOutbox.createMany({ data: rows });
}

export const readBody = ({ id, body }: { id: string; body: string | null }) =>
  body === null ? '' : decrypt(body, bodyContext(id));

/** What tests have sent. */
export const testInbox: Email[] = [];
const mailFolder = new URL('../../../../var/mail/', import.meta.url);

const transport =
  config.SMTP_HOST &&
  createTransport({
    host: config.SMTP_HOST,
    port: config.SMTP_PORT,
    secure: config.SMTP_PORT === 465,
    // Never send the password unencrypted. A mail catcher in development has neither.
    requireTLS: isProduction,
    auth: config.SMTP_USER ? { user: config.SMTP_USER, pass: config.SMTP_PASSWORD } : undefined,
    connectionTimeout: 20_000,
    greetingTimeout: 20_000,
    socketTimeout: 30_000,
  });

let saved = 0;

/** Only the worker calls this. Everything else uses `queueEmails`. */
export async function sendEmail(email: Email) {
  if (config.NODE_ENV === 'test') {
    testInbox.push(email);
  } else if (transport) {
    const { attachment, ...message } = email;
    await transport.sendMail({
      from: { name: 'KenTech HRMS', address: config.MAIL_FROM! },
      ...message,
      attachments: attachment && [{ filename: attachment.name, contentType: attachment.type, content: attachment.content }],
    });
  } else {
    // Development only: production refuses to start without SMTP_HOST.
    await mkdir(mailFolder, { recursive: true });
    const name = `${Date.now()}-${String(saved++).padStart(4, '0')}.txt`;
    await writeFile(new URL(name, mailFolder), `To: ${email.to}\nSubject: ${email.subject}\n\n${email.text}\n${email.attachment ? `\nAttached: ${email.attachment.name}\n` : ''}`, {
      mode: 0o600,
    });
    console.log(`Email saved in var/mail/${name}`);
  }
}

const running = new Set<Promise<void>>();

/** Does work after the reply, so neither the reply nor its speed shows whether an account exists. */
export function inBackground(work: () => Promise<void>) {
  const job: Promise<void> = work()
    .catch((err: unknown) => console.error(JSON.stringify({ level: 'error', job: 'email', error: safeError(err) })))
    .finally(() => running.delete(job));
  running.add(job);
}

/** Waits for background work to finish. Used when stopping, and by tests. */
export const backgroundDone = async () => {
  while (running.size > 0) await Promise.all(running);
};
