import { randomUUID } from 'node:crypto';
import { expect, type Page, test } from '@playwright/test';
import { addSampleCompany, expectAccessible, goTo, SAMPLE_PASSWORD, setUpTwoFactor, signIn } from './helpers.ts';

const loaded = (page: Page) => expect(page.getByText('Loading…')).toHaveCount(0);

test('HR filters, downloads, builds and shares a report, and a manager sees only their team in it', async ({ page, browser }) => {
  test.setTimeout(240_000);
  const domain = `${randomUUID().slice(0, 8)}.example.com`;
  addSampleCompany(domain);
  await page.goto('/sign-in');
  await signIn(page, `hr@${domain}`, SAMPLE_PASSWORD);
  await setUpTwoFactor(page);

  await goTo(page, 'Reports');
  await loaded(page);
  await expectAccessible(page);
  await page.getByRole('link', { name: 'Employee list' }).click();
  await expect(page.getByText('200 rows')).toBeVisible();
  await expectAccessible(page);
  await page.getByLabel('Department', { exact: true }).selectOption({ label: 'Finance' });
  await expect(page.getByText('Department: Finance')).toBeVisible();
  await expect(page.getByText('200 rows')).toHaveCount(0);
  // The filter is in the address, so it survives a reload.
  await page.reload();
  await expect(page.getByText('Department: Finance')).toBeVisible();
  for (const [button, name] of [['Excel', /^Employee list .*\.xlsx$/], ['PDF', /^Employee list .*\.pdf$/]] as const) {
    const file = page.waitForEvent('download');
    await page.getByRole('button', { name: button }).click();
    expect((await file).suggestedFilename()).toMatch(name);
  }
  await page.getByRole('link', { name: 'Reports' }).first().click();
  await page.getByRole('link', { name: 'My files' }).click();
  await expect(page.getByRole('cell', { name: 'Ready' })).toHaveCount(2);
  await expectAccessible(page);

  await page.goto('/app/reports/build');
  await page.getByLabel('Subject').selectOption({ label: 'Leave balances' });
  for (const name of ['Branch', 'Job title', 'Department']) await page.getByRole('button', { name: `Remove ${name}` }).click();
  await page.getByLabel('Add a column').selectOption({ label: 'Available' });
  await page.getByRole('button', { name: 'Move Available up' }).click();
  await page.getByLabel('Group by').selectOption({ label: 'Kind of leave' });
  await page.getByLabel('Add a condition').selectOption({ label: 'Available' });
  await page.getByLabel('Value').fill('1');
  const preview = page.getByRole('region', { name: 'Preview' });
  await expect(preview.getByRole('columnheader', { name: 'Available' })).toBeVisible();
  await expect(preview.getByText('Available: is at least 1')).toBeVisible();
  await expect(preview.getByText(/^Annual leave \(\d+\)$/)).toBeVisible();
  await expectAccessible(page);
  await page.getByLabel('Name', { exact: true }).fill('Leave to use');
  await page.getByLabel('Manager', { exact: true }).last().check();
  await page.getByRole('button', { name: 'Save report' }).click();
  await expect(page.getByRole('heading', { name: 'Leave to use' })).toBeVisible();
  const all = Number(/^\d+/.exec(await page.getByText(/^\d+ rows$/).innerText())![0]);

  const manager = await (await browser.newContext(test.info().project.use)).newPage();
  await manager.goto('/sign-in');
  await signIn(manager, `manager@${domain}`, SAMPLE_PASSWORD);
  await setUpTwoFactor(manager);
  await goTo(manager, 'Reports');
  await manager.getByRole('link', { name: 'Leave to use' }).click();
  await expect(manager.getByText(/^People: Only those .* may see$/)).toBeVisible();
  const team = Number(/^\d+/.exec(await manager.getByText(/^\d+ rows$/).innerText())![0]);
  expect(team).toBeGreaterThan(0);
  expect(team).toBeLessThan(all);
  await expectAccessible(manager);
});
