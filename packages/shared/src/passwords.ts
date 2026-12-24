import { z } from 'zod';

export const MIN_PASSWORD = 12;

// The usual lists are mostly shorter than 12 characters. These are the ones people stretch to fit.
const COMMON = [
  'password',
  'passw0rd',
  'p@ssword',
  'p@ssw0rd',
  'qwertyuiop',
  'qwerty',
  'asdfghjkl',
  'zxcvbnm',
  '1q2w3e4r5t6y',
  '1qaz2wsx3edc',
  'iloveyou',
  'letmein',
  'welcome',
  'administrator',
  'admin',
  'changeme',
  'default',
  'football',
  'liverpool',
  'manchester',
  'arsenal',
  'chelsea',
  'princess',
  'sunshine',
  'superman',
  'trustno1',
  'jesus',
  'jesuschrist',
  'nairobi',
  'mombasa',
  'kisumu',
  'nakuru',
  'kenya',
  'kentech',
  'hrms',
  'company',
  'employee',
  'correcthorsebatterystaple',
  'thequickbrownfox',
  'abcdefghijkl',
];

/**
 * Whether a password is one that guessing starts with: a common word, repeated or padded with
 * digits and punctuation, or a run of very few different characters.
 */
export function isCommonPassword(password: string) {
  const text = password.toLowerCase();
  if (new Set(text).size < 5) return true;
  const digits = text.replace(/\D/g, '');
  if (digits.length === text.length && '01234567890123456789012345678909876543210987654321'.includes(digits)) return true;
  // Take out every common word; if only digits and symbols are left, it was one in disguise.
  let rest = text;
  for (const word of [...COMMON].sort((a, b) => b.length - a.length)) rest = rest.replaceAll(word, '');
  return rest !== text && !/[a-z]/.test(rest);
}

export const newPassword = z
  .string()
  .min(MIN_PASSWORD, `Use at least ${MIN_PASSWORD} characters`)
  .max(200, 'Use at most 200 characters')
  .refine((p) => !isCommonPassword(p), 'This password is too easy to guess. Try a few unrelated words');
