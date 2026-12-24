import { randomUUID } from 'node:crypto';
import { expect, type Page, test } from '@playwright/test';
import { addSampleCompany, expectAccessible, goTo, SAMPLE_PASSWORD, setUpTwoFactor, signIn } from './helpers.ts';

const tab = (page: Page, name: string) => page.getByRole('navigation', { name: 'Leave' }).getByRole('link', { name }).click();
const loaded = (page: Page) => expect(page.getByText('Loading…')).toHaveCount(0);
const add = (date: string, days: number) => new Date(Date.parse(date) + days * 86_400_000).toISOString().slice(0, 10);

/** A Monday at least a month away, in a month where Kenya has no holidays. */
function quietMonday(today: string) {
  for (let day = add(today, 30); ; day = add(day, 1)) {
    if (['02', '08'].includes(day.slice(5, 7)) && Number(day.slice(8)) <= 7 && new Date(day).getUTCDay() === 1) return day;
  }
}

test('an employee asks for leave, their manager approves, and the balance and calendar change', async ({ page, browser }) => {
  // A long journey, with two people and a check of every screen.
  test.setTimeout(240_000);
  const domain = `${randomUUID().slice(0, 8)}.example.com`;
  addSampleCompany(domain);

  await page.goto('/sign-in');
  await signIn(page, `employee@${domain}`, SAMPLE_PASSWORD);
  await expect(page.getByRole('heading', { name: 'Your leave' })).toBeVisible();
  await loaded(page);
  await expectAccessible(page);
  const { today, name } = await page.evaluate(() =>
    fetch('/api/v1/me').then((r) => r.json() as Promise<{ today: string; name: string }>),
  );
  const monday = quietMonday(today);

  await goTo(page, 'Leave');
  await page.getByLabel('Balance on').fill(monday);
  const annual = page.getByRole('listitem').filter({ has: page.getByRole('heading', { name: 'Annual leave' }) });
  const daysLeft = async () => {
    await loaded(page);
    return Number(await annual.locator('p span').first().innerText());
  };
  const before = await daysLeft();
  await expectAccessible(page);

  await page.getByRole('button', { name: 'Ask for leave' }).click();
  await page.getByLabel('First day').fill(add(monday, 5));
  await expect(page.getByText('There are no working days in these dates.')).toBeVisible();
  await page.getByLabel('First day').fill(monday);
  await page.getByLabel('Last day').fill(add(monday, 2));
  await expect(page.getByText(`This leaves ${before - 3} days.`)).toBeVisible();
  await expect(page.getByText(/^Goes to /)).toBeVisible();
  await page.getByLabel('Message (optional)').fill('My sister’s wedding');
  await expectAccessible(page);
  await page.getByRole('button', { name: 'Send request' }).click();
  await expect(page.getByText('3 days waiting for approval')).toBeVisible();

  const manager = await (await browser.newContext(test.info().project.use)).newPage();
  await manager.goto('/sign-in');
  await signIn(manager, `manager@${domain}`, SAMPLE_PASSWORD);
  await setUpTwoFactor(manager);
  await manager.getByRole('link', { name: '1 request waits for you' }).click();
  await manager.getByRole('cell').getByRole('link', { name: 'Leave' }).click();
  await expect(manager.getByText('My sister’s wedding')).toBeVisible();
  await expect(manager.getByText('Left after this')).toBeVisible();
  await expectAccessible(manager);
  await manager.getByRole('button', { name: 'Approve' }).click();
  await manager.getByRole('dialog').getByRole('button', { name: 'Approve' }).click();
  await expect(manager.getByText('approved it')).toBeVisible();
  await goTo(manager, 'Leave');
  await tab(manager, 'Balances');
  await expect(manager.getByRole('link', { name })).toBeVisible();
  await expectAccessible(manager);
  await tab(manager, 'Requests');
  await manager.getByRole('link', { name }).click();
  await expect(manager.getByText('3 days at 100%')).toBeVisible();
  await expectAccessible(manager);

  // The balance and the calendar have changed for the employee.
  await page.reload();
  await page.getByLabel('Balance on').fill(monday);
  await expect.poll(daysLeft).toBe(before - 3);
  await annual.getByRole('button', { name: 'How this adds up' }).click();
  await expect(page.getByText('Leave taken')).toBeVisible();
  await expectAccessible(page);
  await page.keyboard.press('Escape');
  await tab(page, 'Who is away');
  const month = new Intl.DateTimeFormat('en-KE', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(monday));
  for (let i = 0; i < 12 && !(await page.getByRole('heading', { name: month }).isVisible()); i++) {
    await page.getByRole('button', { name: 'Next month' }).click();
  }
  await expect(page.getByRole('list', { name: 'People away' }).getByText(name)).toBeVisible();
  await expectAccessible(page);

  // Plans change, so the employee cancels and gets the days back.
  await tab(page, 'My leave');
  await page.getByRole('link', { name: 'Annual leave' }).click();
  await page.getByRole('button', { name: 'Cancel this leave' }).click();
  await page.getByRole('button', { name: 'Cancel leave' }).click();
  await expect(page.getByText('Cancelled', { exact: true })).toBeVisible();
  await expectAccessible(page);
  await page.getByRole('link', { name: 'My leave' }).click();
  await page.getByLabel('Balance on').fill(monday);
  await expect.poll(daysLeft).toBe(before);
});

test('HR gives days to everyone and takes them back, and looks after policies', async ({ page: hr }) => {
  test.setTimeout(240_000);
  const domain = `${randomUUID().slice(0, 8)}.example.com`;
  addSampleCompany(domain);
  await hr.goto('/sign-in');
  await signIn(hr, `hr@${domain}`, SAMPLE_PASSWORD);
  await setUpTwoFactor(hr);
  await goTo(hr, 'Leave');
  await tab(hr, 'Balances');
  // Someone with no booked leave, so their number is simple to follow.
  const row = hr.getByRole('row').nth(1);
  const theirs = async () => {
    await loaded(hr);
    return Number(await row.getByRole('cell').nth(2).innerText());
  };
  const had = await theirs();
  const name = await row.getByRole('link').innerText();
  await tab(hr, 'Give days');
  await expect(hr.getByText('No days have been given yet.')).toBeVisible();
  await hr.getByRole('link', { name: 'Give days' }).first().click();
  await hr.getByLabel('Kind of leave').selectOption('Annual leave');
  await hr.getByLabel('Days for each person').fill('2');
  await hr.getByLabel('Reason').fill('Year-end thanks');
  await expectAccessible(hr);
  await hr.getByRole('button', { name: 'See who gets them' }).click();
  await expect(hr.getByText('for 200 of 200 people')).toBeVisible();
  await expectAccessible(hr);
  await hr.getByRole('button', { name: 'Give 2 days to 200 people' }).click();
  await expect(hr.getByRole('cell', { name: 'annual leave Year-end thanks' })).toBeVisible();
  await expectAccessible(hr);
  await tab(hr, 'Balances');
  await expect.poll(theirs).toBe(had + 2);
  await tab(hr, 'Give days');
  await hr.getByRole('button', { name: 'Reverse' }).click();
  await hr.getByRole('dialog').getByRole('button', { name: 'Reverse' }).click();
  await expect(hr.getByText('Reversed', { exact: true })).toBeVisible();
  await tab(hr, 'Balances');
  await expect.poll(theirs).toBe(had);

  // The record of one person, and the policies.
  await hr.getByLabel('Search by name').fill(name);
  await hr.getByRole('link', { name }).first().click();
  await expect(hr.getByRole('button', { name: 'Record leave' })).toBeVisible();
  await expect(hr.getByText('How this adds up').first()).toBeVisible();
  await expectAccessible(hr);
  await hr.getByRole('button', { name: 'Record leave' }).click();
  await expectAccessible(hr);
  await hr.keyboard.press('Escape');
  await hr.getByRole('button', { name: 'Change a balance' }).click();
  await expectAccessible(hr);
  await hr.keyboard.press('Escape');
  await goTo(hr, 'Settings');
  await hr.getByRole('navigation', { name: 'Settings' }).getByRole('link', { name: 'Leave' }).click();
  await expect(hr.getByText('21 working days a year')).toBeVisible();
  await expectAccessible(hr);
  await hr.getByRole('button', { name: 'Change the policy for Everyone, Annual leave' }).click();
  await hr.getByLabel('Days a year').fill('15');
  await expect(hr.getByText('Annual leave is at least 21 working days a year.')).toBeVisible();
  await expectAccessible(hr);
  await hr.getByRole('button', { name: 'Save policy' }).click();
  await expect(hr.getByText('Say why to save it anyway')).toBeVisible();
});
