import { expect, it } from 'vitest';
import { isCommonPassword, newPassword } from './passwords.ts';

it.each([
  'password1234',
  'Password123!',
  'qwertyuiop12',
  'aaaaaaaaaaaa',
  '123456789012',
  'Nairobi@2026',
  'passwordpassword',
  'CorrectHorseBatteryStaple',
])('refuses %s', (password) => expect(isCommonPassword(password)).toBe(true));

it.each(['maize kettle orbit', 'Tw1ga-ndefu-sana', 'my password is a goat'])('accepts %s', (password) =>
  expect(newPassword.safeParse(password).success).toBe(true),
);

it('refuses fewer than 12 characters', () => expect(newPassword.safeParse('x7#kQ9!pLm2').success).toBe(false));
