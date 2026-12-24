import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';
import { codeFor, stepAt } from '../apps/api/src/modules/auth/totp.ts';

export const PASSWORD = 'maize kettle orbit';
const mailFolder = new URL('../var/mail/', import.meta.url);

/** Waits for the worker to send an email to this address, and returns what it says. */
export async function emailTo(email: string, subject: string, timeout?: number) {
  let found: string | undefined;
  await expect
    .poll(() => {
      found = readdirSync(mailFolder)
        .map((file) => readFileSync(new URL(file, mailFolder), 'utf8'))
        .find((mail) => mail.startsWith(`To: ${email}\nSubject: ${subject}\n`));
      return found;
    }, { message: `an email to ${email} about “${subject}”`, timeout })
    .toBeTruthy();
  return found!;
}

/** Waits for an email to this address and returns the link in it. */
export async function linkFor(email: string, subject: RegExp) {
  let link: string | undefined;
  await expect
    .poll(() => {
      const files = existsSync(mailFolder) ? readdirSync(mailFolder).sort().reverse() : [];
      const text = files
        .map((file) => readFileSync(new URL(file, mailFolder), 'utf8'))
        .find((mail) => mail.startsWith(`To: ${email}\n`) && subject.test(mail.split('\n')[1] ?? ''));
      link = /^http\S+#\S+$/m.exec(text ?? '')?.[0];
      return link;
    })
    .toBeTruthy();
  return link!;
}

export async function signIn(page: Page, email: string, password = PASSWORD) {
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
}

/** Goes through the setup screens and returns the secret, to make later codes. */
export async function setUpTwoFactor(page: Page) {
  await page.getByRole('button', { name: 'I have an app' }).click();
  const secret = (await page.locator('code').innerText()).replace(/\s/g, '');
  await page.getByLabel('Code').fill(codeFor(secret, stepAt(Date.now())));
  await page.getByRole('button', { name: 'Turn on' }).click();
  await expect(page.getByRole('list', { name: 'Recovery codes' }).getByRole('listitem')).toHaveCount(8);
  await page.getByLabel('I have saved these codes').check();
  await page.getByRole('button', { name: 'Continue' }).click();
  return secret;
}

/** The next code. The current one was used during setup, and none works twice. */
export const nextCode = (secret: string) => codeFor(secret, stepAt(Date.now()) + 1);

/** Main pages. On a phone, some are in the "More" menu. */
export async function goTo(page: Page, name: string) {
  const nav = page.getByRole('navigation', { name: 'Main' });
  await expect(nav.getByRole('link', { name: 'Home' })).toBeVisible();
  const link = nav.getByRole('link', { name });
  if (await link.isVisible()) return link.click();
  await page.getByRole('button', { name: 'More' }).click();
  await page.getByRole('menuitem', { name }).click();
}

/** Adds a sample company of 200 people whose logins end in this domain. */
export const addSampleCompany = (domain: string) =>
  execFileSync(process.execPath, ['--import', 'tsx', 'scripts/sample-company.ts', domain], {
    cwd: new URL('../apps/api/', import.meta.url),
  });
export const SAMPLE_PASSWORD = 'baobab shade river';

export async function expectAccessible(page: Page) {
  // The page itself must never scroll sideways. Phones zoom out to fit a page that is too wide, so
  // this compares with the screen and not with the window.
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(page.viewportSize()!.width);
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((node) => node.html).join(' | ')}`)).toEqual([]);
}
