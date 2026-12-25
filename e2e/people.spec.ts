import { randomUUID } from 'node:crypto';
import { expect, type Page, test } from '@playwright/test';
import { addSampleCompany, expectAccessible, goTo, SAMPLE_PASSWORD, setUpTwoFactor, signIn } from './helpers.ts';

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);
const tab = (page: Page, name: string) => page.getByRole('navigation', { name: 'Record' }).getByRole('link', { name }).click();
const heading = (page: Page, name: string | RegExp) => expect(page.getByRole('heading', { name, level: 1 })).toBeVisible();

test('an employee sends documents and changes, and HR checks them and moves the employee', async ({ page, browser }) => {
  // A long journey, with two people and a check of every screen.
  test.setTimeout(240_000);
  const domain = `${randomUUID().slice(0, 8)}.example.com`;
  addSampleCompany(domain);

  await page.goto('/sign-in');
  await signIn(page, `employee@${domain}`, SAMPLE_PASSWORD);
  await goTo(page, 'Directory');
  await expect(page.getByText('Page 1 of 8')).toBeVisible();
  await expectAccessible(page);
  await page.getByRole('link', { name: 'Org chart' }).click();
  const chart = page.getByRole('list', { name: /^People who report to/ });
  await expect(chart.getByRole('listitem')).toHaveCount(8);
  await chart.getByRole('button').first().click();
  await expect(chart).toHaveCount(2);
  await expectAccessible(page);

  // Their own record: a document, a beneficiary, and a request for a change.
  await goTo(page, 'My profile');
  await expect(page.getByText('Legal name')).toBeVisible();
  await expectAccessible(page);
  const name = await page.getByRole('heading', { level: 1 }).innerText();
  await tab(page, 'Documents');
  await expect(page.getByText('0 of 5 required documents are verified')).toBeVisible();
  await page.getByRole('button', { name: 'Upload' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Upload' }).click();
  await expect(page.getByText('Choose a file')).toBeVisible();
  await page.getByLabel('Kind of document').selectOption('National ID or passport');
  await page.getByLabel('File').setInputFiles({ name: 'id.png', mimeType: 'image/png', buffer: PNG });
  await expectAccessible(page);
  await page.getByRole('dialog').getByRole('button', { name: 'Upload' }).click();
  await expect(page.getByText('Waiting for HR')).toBeVisible();
  await expectAccessible(page);

  await tab(page, 'Family');
  await page.getByRole('button', { name: 'Add a person' }).click();
  await page.getByLabel('Name', { exact: true }).fill('Tatu Mwangi');
  await page.getByLabel('Relationship').fill('Sister');
  await page.getByLabel('Next of kin').check();
  await page.getByRole('button', { name: 'Save' }).click();
  await page.getByRole('button', { name: 'Name beneficiaries' }).click();
  await page.getByLabel('Tatu Mwangi’s share').fill('99');
  await page.getByRole('button', { name: 'Save beneficiaries' }).click();
  await expect(page.getByText('The shares must add up to exactly 100%')).toBeVisible();
  await expectAccessible(page);
  await page.getByLabel('Tatu Mwangi’s share').fill('100');
  await page.getByRole('button', { name: 'Save beneficiaries' }).click();
  await expect(page.getByText('100% Tatu Mwangi')).toBeVisible();
  await expectAccessible(page);

  await tab(page, 'Overview');
  await page.getByRole('button', { name: 'Ask for a change' }).first().click();
  await page.getByLabel('Preferred name').fill('Zuhura');
  await page.getByLabel('KRA PIN').fill('123');
  await page.getByRole('button', { name: 'Send request' }).click();
  await expect(page.getByText('A KRA PIN looks like')).toBeVisible();
  await expectAccessible(page);
  await page.getByLabel('KRA PIN').fill('a012345678z');
  await page.getByRole('button', { name: 'Send request' }).click();
  await expect(page.getByText('waiting for approval')).toBeVisible();

  // HR, in their own browser.
  const hr = await (await browser.newContext(test.info().project.use)).newPage();
  await hr.goto('/sign-in');
  await signIn(hr, `hr@${domain}`, SAMPLE_PASSWORD);
  await setUpTwoFactor(hr);
  await expect(hr.getByText('1 request waits for you')).toBeVisible();
  await expectAccessible(hr);
  await hr.getByRole('link', { name: '1 document to check' }).click();
  await expect(hr.getByRole('button', { name: 'Check National ID' })).toBeVisible();
  await expectAccessible(hr);
  await hr.getByRole('button', { name: 'Check National ID' }).click();
  await expect(hr.frameLocator('iframe').locator('img')).toBeVisible();
  await hr.getByRole('button', { name: 'Verify' }).click();
  await hr.getByRole('button', { name: 'Verify' }).click();
  await expect(hr.getByText('Nothing to check.')).toBeVisible();
  await expectAccessible(hr);

  await goTo(hr, 'Approvals');
  await hr.getByRole('link', { name: 'Change of details' }).click();
  await expect(hr.getByText('A012345678Z')).toBeVisible();
  await expectAccessible(hr);
  await hr.getByRole('button', { name: 'Approve' }).click();
  await hr.getByRole('dialog').getByRole('button', { name: 'Approve' }).click();
  await expect(hr.getByText('approved it')).toBeVisible();

  await goTo(hr, 'People');
  // Key by key, because letters were once lost while the list was loading.
  const search = hr.getByLabel('Search by name');
  await search.pressSequentially(name, { delay: 30 });
  await expect(search).toHaveValue(name);
  await expect(hr).toHaveURL((url) => url.searchParams.get('search') === name);
  // Opening the page again from the menu empties it.
  await goTo(hr, 'People');
  await expect(search).toHaveValue('');
  await search.fill(name);
  await hr.getByLabel('Every department').selectOption('Logistics');
  await expectAccessible(hr);
  await hr.getByRole('link', { name: 'Zuhura' }).click();
  await heading(hr, 'Zuhura');
  await expect(hr.getByText('••••78Z')).toBeVisible();
  await hr.getByRole('button', { name: 'Show KRA PIN' }).click();
  await expect(hr.getByText('A012345678Z')).toBeVisible();

  const today = await hr.evaluate(() => fetch('/api/v1/me').then((r) => r.json() as Promise<{ today: string }>));
  const lastMonth = new Date(Date.parse(today.today) - 30 * 86_400_000).toISOString().slice(0, 10);
  await hr.getByRole('button', { name: 'Change job' }).click();
  await hr.getByLabel('Department').selectOption('Finance');
  await hr.getByLabel('From').fill(lastMonth);
  await hr.getByLabel('Reason').fill('Covering for a colleague');
  await expectAccessible(hr);
  await hr.getByRole('button', { name: 'Save change' }).click();
  await tab(hr, 'Job history');
  await expect(hr.getByText('Logistics to Finance')).toBeVisible();
  await hr.getByLabel('Date').fill(new Date(Date.parse(lastMonth) - 86_400_000).toISOString().slice(0, 10));
  await expect(hr.getByRole('definition').filter({ hasText: 'Logistics' })).toBeVisible();
  await expectAccessible(hr);

  await goTo(hr, 'Settings');
  for (const [link, title] of [
    ['Company', 'Company'],
    ['Organisation', 'Organisation'],
    ['Working days', 'Working days'],
    ['Documents', 'Documents'],
    ['Approval steps', 'Approval steps'],
  ] as const) {
    await hr.getByRole('navigation', { name: 'Settings' }).getByRole('link', { name: link }).click();
    await heading(hr, title);
    await expect(hr.getByText('Loading…')).toHaveCount(0);
    await expectAccessible(hr);
  }

  // The employee sees the result.
  await page.reload();
  await heading(page, 'Zuhura');
  await tab(page, 'Documents');
  await expect(page.getByText('1 of 5 required documents are verified')).toBeVisible();
});
