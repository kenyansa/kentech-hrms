import { isAbsolute } from 'node:path';
import { z } from 'zod';

const optionalText = z
  .string()
  .trim()
  .transform((v) => v || undefined)
  .optional();

export const config = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    DATABASE_URL: z.url(),
    PORT: z.coerce.number().int().default(4100),
    WEB_ORIGIN: z.url().default('http://localhost:5174'),
    /** Number of reverse proxies in front of the API, so attempt limits see real addresses. */
    TRUST_PROXY: z.coerce.number().int().min(0).default(0),
    ENCRYPTION_KEY: z
      .base64('ENCRYPTION_KEY must be base64')
      .transform((v) => Buffer.from(v, 'base64'))
      .refine((key) => key.length === 32, 'ENCRYPTION_KEY must be 32 bytes'),
    /** Where uploaded files are kept. A full path in production, on a disk that is backed up. */
    FILES_DIR: optionalText,
    SMTP_HOST: optionalText,
    SMTP_PORT: z.coerce.number().int().default(465),
    SMTP_USER: optionalText,
    SMTP_PASSWORD: optionalText,
    MAIL_FROM: optionalText.pipe(z.email().optional()),
  })
  .refine((c) => !c.SMTP_HOST || c.MAIL_FROM, 'Set MAIL_FROM together with SMTP_HOST')
  .refine((c) => c.NODE_ENV !== 'production' || c.SMTP_HOST, 'SMTP_HOST is required in production')
  .refine(
    (c) => c.NODE_ENV !== 'production' || (c.FILES_DIR && isAbsolute(c.FILES_DIR)),
    'FILES_DIR must be a full path in production',
  )
  .refine(
    (c) => c.NODE_ENV !== 'production' || c.WEB_ORIGIN.startsWith('https://'),
    'WEB_ORIGIN must use https in production',
  )
  .parse(process.env);

export const isProduction = config.NODE_ENV === 'production';
