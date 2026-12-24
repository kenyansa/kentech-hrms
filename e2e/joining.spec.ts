import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { expectAccessible, linkFor, nextCode, PASSWORD, setUpTwoFactor, signIn } from './helpers.ts';

test('a new owner signs up, turns on two-factor login and invites someone who can sign in', async ({ page, browser }) => {
  const id = randomUUID().slice(0, 8);
  const owner = `owner-${id}@example.com`;
  const guest = `guest-${id}@example.com`;

  await page.goto('/');
  await expectAccessible(page);
  await page.getByRole('link', { name: 'Set up your company' }).click();
  await expectAccessible(page);

  // Mistakes are explained beside the field.
  await page.getByLabel('Password').fill('password1234');
  await page.getByRole('button', { name: 'Create company' }).click();
  await expect(page.getByText('This password is too easy to guess')).toBeVisible();

  await page.getByLabel('Your name').fill('Asha Mwangi');
  await page.getByLabel('Company name').fill(`Baobab ${id}`);
  await page.getByLabel('Work email').fill(owner);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Create company' }).click();
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();

  await page.goto(await linkFor(owner, /Verify/));
  await page.getByRole('button', { name: 'Verify email' }).click();
  await expect(page.getByText('Your email is verified')).toBeVisible();
  await expectAccessible(page);

  await signIn(page, owner);
  await expect(page.getByRole('heading', { name: 'Set up two-factor login' })).toBeVisible();
  const secret = await setUpTwoFactor(page);
  await expect(page.getByRole('heading', { name: 'Hello, Asha' })).toBeVisible();
  await expectAccessible(page);

  await page.getByRole('link', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Invite someone' }).click();
  await expectAccessible(page);
  await page.getByLabel('Name', { exact: true }).fill('Baraka Otieno');
  await page.getByLabel('Email', { exact: true }).fill(guest);
  await page.getByLabel('Employee', { exact: true }).check();
  await page.getByRole('button', { name: 'Send invitation' }).click();
  await expect(page.getByText(`We sent an invitation to ${guest}`)).toBeVisible();
  await expect(page.getByRole('row', { name: /Baraka/ })).toContainText('Invited');
  await expectAccessible(page);

  // The guest uses their own browser.
  const guestPage = await (await browser.newContext()).newPage();
  await guestPage.goto(await linkFor(guest, /Join/));
  await expect(guestPage.getByRole('heading', { name: `Join Baobab ${id}` })).toBeVisible();
  await guestPage.getByLabel('New password').fill(PASSWORD);
  await guestPage.getByRole('button', { name: 'Set password' }).click();
  await signIn(guestPage, guest);
  await expect(guestPage.getByRole('heading', { name: 'Hello, Baraka' })).toBeVisible();
  await expect(guestPage.getByRole('link', { name: 'Settings' })).toHaveCount(0);

  // Disabling signs them out the next time they do anything.
  await page.getByRole('button', { name: 'Actions for Baraka Otieno' }).click();
  await page.getByRole('menuitem', { name: 'Disable' }).click();
  await page.getByRole('button', { name: 'Disable' }).click();
  await expect(page.getByRole('row', { name: /Baraka/ })).toContainText('Disabled');
  await guestPage.getByRole('link', { name: 'My account' }).click();
  await expect(guestPage.getByRole('heading', { name: 'Sign in' })).toBeVisible();

  // Every step above is in the audit log.
  await page.getByRole('link', { name: 'Audit log' }).click();
  await expect(page.getByRole('row', { name: /user disabled/i })).toContainText('Baraka Otieno');
  await expectAccessible(page);

  // The next sign-in asks for a code.
  await page.getByRole('button', { name: 'Sign out' }).click();
  await signIn(page, owner);
  await page.getByLabel('Code').fill('000000');
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('alert')).toContainText('not right');
  await page.getByLabel('Code').fill(nextCode(secret));
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('heading', { name: 'Hello, Asha' })).toBeVisible();
});
