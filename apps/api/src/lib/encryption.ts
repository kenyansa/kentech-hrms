import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { config } from '../config.ts';

const VERSION = 'v1';

/**
 * Encrypts one sensitive value with AES-256-GCM. `context` says which record and field it belongs
 * to, such as "user:<id>:totp". Decrypting with another context fails, so an encrypted value
 * cannot be copied from one record to another.
 */
export function encrypt(text: string, context: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', config.ENCRYPTION_KEY, iv);
  cipher.setAAD(Buffer.from(context));
  const body = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  return [VERSION, ...[iv, cipher.getAuthTag(), body].map((part) => part.toString('base64url'))].join('.');
}

export function decrypt(value: string, context: string) {
  const [version, iv, tag, body] = value.split('.');
  if (version !== VERSION || !iv || !tag || body === undefined) throw new Error('Not an encrypted value');
  const decipher = createDecipheriv('aes-256-gcm', config.ENCRYPTION_KEY, Buffer.from(iv, 'base64url'), {
    authTagLength: 16,
  });
  decipher.setAAD(Buffer.from(context));
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(body, 'base64url')), decipher.final()]).toString('utf8');
}
