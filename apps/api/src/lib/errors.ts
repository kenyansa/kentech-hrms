import type { ErrorRequestHandler } from 'express';
import type { ApiErrorBody } from '@hrms/shared';
import { ZodError } from 'zod';
import { Prisma } from '../generated/prisma/client.ts';

/** Every code the API can return. Codes are stable; messages are shown to people. */
const MESSAGES = {
  invalid_input: 'Some of the details need correcting.',
  not_signed_in: 'Sign in to continue.',
  wrong_sign_in: 'That email and password do not match.',
  email_not_verified: 'Verify your email address first. We can send you a new link.',
  wrong_code: 'That code is not right, or it has already been used.',
  already_set_up: 'Two-factor login is already set up.',
  not_set_up: 'Two-factor login is not set up yet.',
  link_expired: 'This link has expired or has already been used.',
  forbidden: 'You do not have permission to do this.',
  bad_origin: 'This request did not come from the app.',
  not_found: 'We could not find that.',
  too_many_attempts: 'Too many attempts. Wait 15 minutes and try again.',
  email_taken: 'Someone already uses this email address.',
  email_not_sent: 'The change was saved, but the email could not be sent. Try sending it again.',
  cannot_give_role: 'You can only give roles whose permissions you hold yourself.',
  owner_only: 'Only an owner can change another owner.',
  not_yourself: 'You cannot do this to your own account.',
  last_owner: 'A company needs at least one active owner.',
  already_joined: 'This person has already joined.',
  user_changed: 'This person has changed since you opened the page. Reload and try again.',
  server_error: 'Something went wrong on our side. Try again.',
} as const;
export type ErrorCode = keyof typeof MESSAGES;

/** An expected failure. */
export class ApiError extends Error {
  readonly status: number;
  readonly code: ErrorCode;
  constructor(status: number, code: ErrorCode) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

export const isUniqueViolation = (err: unknown) =>
  err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';

/** For logs. Prisma puts the values of a failed query in its message, so only the stack is kept. */
export function safeError(err: unknown) {
  if (!(err instanceof Error)) return { name: typeof err };
  const code = 'code' in err && typeof err.code === 'string' ? err.code : undefined;
  const isPrisma = err.name.startsWith('PrismaClient');
  return {
    name: err.name,
    code,
    message: isPrisma ? undefined : err.message,
    stack: err.stack?.split('\n').filter((line) => /^\s+at /.test(line)),
  };
}

export const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  let status = 500;
  let code: ErrorCode = 'server_error';
  const fields: Record<string, string> = {};
  if (err instanceof ApiError) {
    ({ status, code } = err);
  } else if (err instanceof ZodError) {
    status = 400;
    code = 'invalid_input';
    for (const issue of err.issues) fields[issue.path.join('.')] ??= issue.message;
  } else if (err?.type === 'entity.parse.failed' || err?.type === 'entity.too.large') {
    status = err.status;
    code = 'invalid_input';
  } else {
    console.error(JSON.stringify({ level: 'error', requestId: res.locals.requestId, error: safeError(err) }));
  }
  res
    .status(status)
    .json({ error: { code, message: MESSAGES[code], fields, requestId: res.locals.requestId } } satisfies ApiErrorBody);
};
