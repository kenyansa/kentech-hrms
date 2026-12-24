import { randomUUID } from 'node:crypto';
import type { Me } from '@hrms/shared';
import { expect, type Page, test } from '@playwright/test';
import { addSampleCompany, emailTo, expectAccessible, goTo, SAMPLE_PASSWORD, setUpTwoFactor, signIn } from './helpers.ts';

const loaded = (page: Page) => expect(page.getByText('Loading…')).toHaveCount(0);

test('a scheduled report reaches each person with their own data, and an owner makes a role', async ({ page, browser }) => {
  test.setTimeout(300_000);
  const domain = `${randomUUID().slice(0, 8)}.example.com`;
  addSampleCompany(domain);
  const open = async (who: string) => (await browser.newContext(test.info().project.use)).newPage().then(async (other) => {
    await other.goto('/sign-in');
    await signIn(other, `${who}@${domain}`, SAMPLE_PASSWORD);
    return other;
  });

  // The home page adds up, and leads to the report behind each figure.
  await page.goto('/sign-in');
  await signIn(page, `owner@${domain}`, SAMPLE_PASSWORD);
  await setUpTwoFactor(page);
  const people = page.getByRole('link', { name: /^People ?\d+$/ });
  await expect(people).toHaveText(/200$/);
  await loaded(page);
  await expectAccessible(page);

  const manager = await open('manager');
  await setUpTwoFactor(manager);
  await loaded(manager);
  await expectAccessible(manager);
  const { name } = (await (await manager.request.get('/api/v1/me')).json()) as Me;

  // Due within a minute and a half, by the clock in Nairobi.
  await page.goto('/app/reports/standard/employees');
  await page.getByRole('button', { name: 'Schedule' }).click();
  const dialog = page.getByRole('dialog');
  const soon = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Nairobi', timeStyle: 'short' }).format(Date.now() + 80_000);
  await dialog.getByLabel('How often').selectOption({ label: 'Every day' });
  await dialog.getByLabel('Time').fill(soon);
  await dialog.getByLabel(name, { exact: true }).check();
  await expectAccessible(page);
  await dialog.getByRole('button', { name: 'Add schedule' }).click();
  await expect(dialog).toHaveCount(0);
  await page.goto('/app/reports/schedules');
  await expect(page.getByText(`Every day at ${soon}, as Excel`)).toBeVisible();
  await expectAccessible(page);

  // Meanwhile: a role of their own, made from a built-in one.
  await page.goto('/app/settings/roles');
  await page.getByRole('button', { name: /^Copy ?: Auditor$/ }).click();
  await dialog.getByLabel('Name').fill('Leave viewer');
  await dialog.getByLabel('Read the audit log').selectOption({ label: 'No' });
  await dialog.getByLabel('See employee records').selectOption({ label: 'No' });
  await expectAccessible(page);
  await dialog.getByRole('button', { name: 'Add role' }).click();
  await expect(dialog.getByText(/also needs “See employee records”/)).toBeVisible();
  await dialog.getByLabel('See employee records').selectOption({ label: 'The whole company' });
  await dialog.getByRole('button', { name: 'Add role' }).click();
  await expect(page.getByRole('heading', { name: 'Leave viewer' })).toBeVisible();
  await expectAccessible(page);

  for (const who of ['owner', 'manager']) {
    const email = await emailTo(`${who}@${domain}`, 'Employee list', 150_000);
    expect(email).toContain('Attached: Employee list');
  }
  await page.goto('/app/reports/files');
  await expect(page.getByRole('cell', { name: '200', exact: true })).toBeVisible();
  await goTo(manager, 'Reports');
  await manager.getByRole('link', { name: 'My files' }).click();
  await expect(manager.getByRole('link', { name: 'Employee list' })).toBeVisible();
  await expect(manager.getByRole('cell', { name: '200', exact: true })).toHaveCount(0);
});
