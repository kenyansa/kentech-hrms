import { describe, expect, it, vi } from 'vitest';
import { decrypt, encrypt } from '../src/lib/encryption.ts';
import { safeError } from '../src/lib/errors.ts';
import { codeFor, matchCode, stepAt, toBase32 } from '../src/modules/auth/totp.ts';

describe('encryption', () => {
  it('gives back the same text, and a different result each time', () => {
    const [a, b] = [encrypt('A012345678Z', 'x'), encrypt('A012345678Z', 'x')];
    expect(a).not.toBe(b);
    expect(decrypt(a, 'x')).toBe('A012345678Z');
    expect(decrypt(encrypt('', 'x'), 'x')).toBe('');
  });

  it('refuses a value that was changed or moved to another record', () => {
    const value = encrypt('secret', 'user:1:totp');
    expect(() => decrypt(value, 'user:2:totp')).toThrow();
    const [v, iv, tag, body] = value.split('.');
    expect(() => decrypt([v, iv, tag, `${body![0] === 'A' ? 'B' : 'A'}${body!.slice(1)}`].join('.'), 'user:1:totp')).toThrow();
    expect(() => decrypt([v, iv, tag!.slice(0, 6), body].join('.'), 'user:1:totp')).toThrow();
  });
});

describe('authenticator codes', () => {
  // Test values from RFC 6238, cut to six digits.
  const secret = toBase32(Buffer.from('12345678901234567890'));
  it.each([
    [59, '287082'],
    [1111111109, '081804'],
    [2000000000, '279037'],
  ])('match the standard at %d seconds', (seconds, code) => {
    expect(codeFor(secret, stepAt(seconds * 1000))).toBe(code);
  });

  it('allow a clock 30 seconds out, and no more', () => {
    const now = 1_800_000_000_000;
    const code = codeFor(secret, stepAt(now));
    expect(matchCode(secret, code, now + 30_000)).toBe(stepAt(now));
    expect(matchCode(secret, code, now + 60_000)).toBeNull();
  });
});

it('keeps query values out of logs', () => {
  const err = Object.assign(new Error('Invalid value: "A012345678Z"'), { name: 'PrismaClientValidationError' });
  expect(JSON.stringify(safeError(err))).not.toContain('A012345678Z');
});

it('refuses to start in production without email or https', async () => {
  vi.resetModules();
  vi.stubEnv('NODE_ENV', 'production');
  await expect(import('../src/config.ts')).rejects.toThrow(/SMTP_HOST/);
  vi.unstubAllEnvs();
});
