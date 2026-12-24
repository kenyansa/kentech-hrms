import { mkdir, writeFile } from 'node:fs/promises';
import { createTransport } from 'nodemailer';
import { config } from '../config.ts';
import { safeError } from './errors.ts';

export interface Email {
  to: string;
  subject: string;
  text: string;
}

/** What tests have sent. */
export const testInbox: Email[] = [];
const mailFolder = new URL('../../../../var/mail/', import.meta.url);

const transport =
  config.SMTP_HOST &&
  createTransport({
    host: config.SMTP_HOST,
    port: config.SMTP_PORT,
    secure: config.SMTP_PORT === 465,
    requireTLS: true, // never send the password unencrypted
    auth: config.SMTP_USER ? { user: config.SMTP_USER, pass: config.SMTP_PASSWORD } : undefined,
    connectionTimeout: 20_000,
    greetingTimeout: 20_000,
    socketTimeout: 30_000,
  });

let saved = 0;

export async function sendEmail(email: Email) {
  if (config.NODE_ENV === 'test') {
    testInbox.push(email);
  } else if (transport) {
    await transport.sendMail({ from: { name: 'KenTech HRMS', address: config.MAIL_FROM! }, ...email });
  } else {
    // Development only: production refuses to start without SMTP_HOST.
    await mkdir(mailFolder, { recursive: true });
    const name = `${Date.now()}-${String(saved++).padStart(4, '0')}.txt`;
    await writeFile(new URL(name, mailFolder), `To: ${email.to}\nSubject: ${email.subject}\n\n${email.text}\n`, {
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
