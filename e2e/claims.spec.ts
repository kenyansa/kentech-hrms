import { randomUUID } from 'node:crypto';
import { type Browser, expect, type Page, test } from '@playwright/test';
import { addSampleCompany, emailTo, expectAccessible, goTo, SAMPLE_PASSWORD, setUpTwoFactor, signIn } from './helpers.ts';

/** A picture of its own each time, because the same one twice is pointed out. */
const photo = () => ({
  name: 'receipt.png',
  mimeType: 'image/png',
  buffer: Buffer.concat([
    Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'),
    Buffer.from(randomUUID()),
  ]),
});

async function openAs(browser: Browser, email: string, twoFactor = true) {
  const page = await (await browser.newContext(test.info().project.use)).newPage();
  await page.goto('/sign-in');
  await signIn(page, email, SAMPLE_PASSWORD);
  if (twoFactor) await setUpTwoFactor(page);
  return page;
}
const loaded = (page: Page) => expect(page.getByText('Loading…')).toHaveCount(0);
const tab = (page: Page, name: string) => page.getByRole('navigation', { name: 'Claims' }).getByRole('link', { name }).click();
const decide = async (page: Page, comment = '') => {
  await page.getByRole('button', { name: 'Approve' }).click();
  if (comment) await page.getByLabel('Comment (optional)').fill(comment);
  await page.getByRole('dialog').getByRole('button', { name: 'Approve' }).click();
  await expect(page.getByText('approved it').last()).toBeVisible();
};

test('a claim goes from a photo of a receipt to paid, with an email at each step', async ({ page, browser }) => {
  // A long journey, with four people and a check of every screen.
  test.setTimeout(300_000);
  const domain = `${randomUUID().slice(0, 8)}.example.com`;
  addSampleCompany(domain);

  // HR sets a limit for meals.
  const hr = await openAs(browser, `hr@${domain}`);
  await hr.goto('/app/settings/claims');
  await hr.getByRole('button', { name: 'Edit Meals' }).click();
  await hr.getByLabel('Limit for each expense').fill('2,000');
  await expectAccessible(hr);
  await hr.getByRole('button', { name: 'Save' }).click();
  await expect(hr.getByText('Up to KES 2,000.00 each, receipt needed')).toBeVisible();
  await expectAccessible(hr);

  await page.goto('/sign-in');
  await signIn(page, `employee@${domain}`, SAMPLE_PASSWORD);
  await goTo(page, 'Claims');
  await expect(page.getByText('You have not claimed anything yet.')).toBeVisible();
  await expectAccessible(page);
  await page.getByRole('button', { name: 'New claim' }).click();
  await page.getByLabel('Name').fill('Trip to Nakuru');
  await page.getByLabel('What was it for?').fill('Visiting a client');
  await expectAccessible(page);
  await page.getByRole('button', { name: 'Continue' }).click();
  for (const [category, amount, what] of [['Fuel', '1200', 'Fuel to Nakuru'], ['Meals', '2,500', 'Dinner with the client']] as const) {
    await page.getByRole('button', { name: 'Add an expense' }).click();
    await page.getByLabel('Receipt', { exact: true }).setInputFiles(photo());
    await page.getByLabel('Category').selectOption({ label: category });
    await page.getByLabel('Amount (KES)').fill(amount);
    await page.getByLabel('What was it?').fill(what);
    if (category === 'Meals') await expect(page.getByText('This is over the limit.')).toBeVisible();
    await expectAccessible(page);
    await page.getByRole('button', { name: 'Add expense' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByText(what, { exact: true })).toBeVisible();
  }
  await page.getByRole('button', { name: /^See receipt.*Fuel to Nakuru$/ }).click();
  await expect(page.getByRole('img', { name: 'Receipt' })).toBeVisible();
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(page.getByText('KES 3,700.00').first()).toBeVisible();
  await expectAccessible(page);
  await page.getByRole('button', { name: 'Send for approval' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Send' }).click();
  await expect(page.getByText('Waiting', { exact: true })).toBeVisible();

  // The manager follows the email, and has to say why an expense may go over the limit.
  const waits = await emailTo(`manager@${domain}`, 'A request waits for you');
  const manager = await openAs(browser, `manager@${domain}`);
  await manager.goto(/^http\S+$/m.exec(waits)![0]);
  await expect(manager.getByText('Over the limit')).toBeVisible();
  await manager.getByRole('button', { name: 'Approve' }).click();
  await manager.getByRole('dialog').getByRole('button', { name: 'Approve' }).click();
  await expect(manager.getByText(/Say why you approve it/)).toBeVisible();
  await manager.getByRole('button', { name: 'Close', exact: true }).click();
  await decide(manager, 'It was a long day');

  // Finance allows less.
  await emailTo(`finance@${domain}`, 'A request waits for you');
  const finance = await openAs(browser, `finance@${domain}`);
  await finance.getByRole('link', { name: 'Notifications, 1 new' }).click();
  await expect(finance.getByText(/is waiting for your decision: Trip to Nakuru, KES 3,700.00/)).toBeVisible();
  await expectAccessible(finance);
  await finance.getByRole('link', { name: /Trip to Nakuru/ }).click();
  await finance.getByRole('button', { name: /^Allow less.*Dinner with the client$/ }).click();
  await finance.getByLabel('Amount to allow').fill('2000');
  await finance.getByLabel('Reason').fill('The limit is 2,000');
  await expectAccessible(finance);
  await finance.getByRole('button', { name: 'Save' }).click();
  await expect(finance.getByText('KES 3,200.00')).toBeVisible();
  await expectAccessible(finance);
  await decide(finance);
  await emailTo(`employee@${domain}`, 'Your claim was approved');

  // Whoever approved it cannot record the payment, so the owner does.
  await goTo(finance, 'Claims');
  await tab(finance, 'All claims');
  await expect(finance.getByRole('link', { name: 'Trip to Nakuru' })).toBeVisible();
  await loaded(finance);
  await expectAccessible(finance);
  await tab(finance, 'Payments');
  const waiting = finance.getByRole('checkbox');
  await expect(finance.getByText('Trip to Nakuru')).toBeVisible();
  await expectAccessible(finance);
  // Leaves out the claims that the sample company came with.
  for (const box of await waiting.all()) if (!(await box.locator('..').innerText()).includes('Trip to Nakuru')) await box.uncheck();
  await expect(finance.getByText('1 claim, 3,200.00')).toBeVisible();
  await finance.getByRole('button', { name: 'Prepare payments' }).click();
  await expect(finance.getByText('You approved this claim, so someone else has to record the payment.')).toBeVisible();
  const file = finance.waitForEvent('download');
  await finance.getByRole('button', { name: 'Excel with payment details' }).click();
  expect((await file).suggestedFilename()).toMatch(/^Payments \w{8} .*\.xlsx$/);
  await expectAccessible(finance);

  const owner = await openAs(browser, `owner@${domain}`);
  await owner.goto(finance.url());
  await owner.getByRole('button', { name: /^Record payment/ }).click();
  await owner.getByLabel('Reference').fill('sfx123abc');
  await expectAccessible(owner);
  await owner.getByRole('dialog').getByRole('button', { name: 'Record payment' }).click();
  await expect(owner.getByText('M-Pesa, SFX123ABC')).toBeVisible();

  await emailTo(`employee@${domain}`, 'Your claim was paid');
  await page.reload();
  await expect(page.getByText(/M-Pesa, reference SFX123ABC/)).toBeVisible();
  await expect(page.getByText('Less was allowed: The limit is 2,000')).toBeVisible();
  await expectAccessible(page);
});
