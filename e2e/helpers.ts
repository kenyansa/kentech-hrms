import { existsSync, readdirSync, readFileSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';
import { codeFor, stepAt } from '../apps/api/src/modules/auth/totp.ts';

export const PASSWORD = 'maize kettle orbit';
const mailFolder = new URL('../var/mail/', import.meta.url);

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

export async function signIn(page: Page, email: string) {
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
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

export async function expectAccessible(page: Page) {
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((node) => node.html).join(' | ')}`)).toEqual([]);
}
