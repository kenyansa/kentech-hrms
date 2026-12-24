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
  cannot_give_role: 'You can only give roles whose permissions you hold yourself.',
  owner_only: 'Only an owner can change another owner.',
  not_yourself: 'You cannot do this to your own account.',
  last_owner: 'A company needs at least one active owner.',
  already_joined: 'This person has already joined.',
  user_changed: 'This person has changed since you opened the page. Reload and try again.',
  name_taken: 'This name is already used.',
  staff_number_taken: 'Another employee has this staff number.',
  in_use: 'People or departments still use this. Move them first.',
  date_not_allowed: 'Choose a date from their start date up to today.',
  date_in_past: 'Choose today or a later date.',
  later_change: 'A later change is already recorded. Choose the same date or a later one.',
  reporting_loop: 'That would make someone report to themselves.',
  department_loop: 'A department cannot be inside itself.',
  wrong_status: 'This person’s status cannot change that way.',
  needs_new_manager: 'Choose who takes over their team.',
  nothing_changed: 'Nothing is different from what we have.',
  guardian_needed: 'Name a guardian for each beneficiary under 18.',
  has_login: 'This person already has a login.',
  needs_work_email: 'Add their work email first.',
  no_employee_record: 'You do not have an employee record yet. Ask HR to add one.',
  request_open: 'You already have a request waiting. Withdraw it first.',
  request_changed: 'This request has changed since you opened it. Reload and try again.',
  file_type: 'Upload a PDF, JPEG or PNG file.',
  file_too_big: 'Files can be up to 10 MB.',
  own_document: 'Someone else has to check your own documents.',
  already_checked: 'This document has already been checked or replaced.',
  leave_not_offered: 'This kind of leave is not open to them.',
  not_eligible: 'The policy does not cover them for this leave yet.',
  outside_employment: 'Choose dates while they work here.',
  leave_dates: 'Choose a date nearer to today.',
  no_working_days: 'There are no working days in these dates.',
  no_half_days: 'This leave cannot be taken in half days.',
  leave_too_long: 'This is longer than the policy allows.',
  too_little_notice: 'This leave needs more notice.',
  insufficient_balance: 'There are not enough days for this.',
  overlapping_leave: 'There is already leave on some of these days.',
  document_needed: 'Attach a document for this leave.',
  leave_started: 'This leave has started. Ask HR to change it.',
  leave_type_fixed: 'To change the kind of leave, withdraw this request and send a new one.',
  shorten_dates: 'Choose a day within the leave, before its last day.',
  opening_set: 'The opening balance is already set. Add an adjustment.',
  below_law: 'This gives less than the law. Say why to save it anyway.',
  leave_year_fixed: 'The leave year cannot change once leave has been recorded.',
  no_balance_kept: 'This kind of leave has no balance.',
  already_reversed: 'This has already been reversed.',
  claim_changed: 'This claim has changed since you opened it. Reload and try again.',
  no_lines: 'Add at least one expense first.',
  receipt_needed: 'Add the receipt, or say why there is none.',
  date_in_future: 'Choose today or an earlier date.',
  limit_reason: 'An expense is over its limit. Say why you approve it, or allow less.',
  cut_too_high: 'Allow less than was claimed, or leave the expense as it is.',
  nothing_left: 'This would leave nothing to pay. Reject the claim instead.',
  payment_changed: 'This payment has already been recorded or reversed.',
  reference_used: 'Another payment already has this reference.',
  approved_it: 'You approved this claim, so someone else has to record the payment.',
  own_payment: 'Someone else has to do this for your own claim.',
  report_fields: 'Something in this report does not fit together. Check its columns and conditions.',
  report_private: 'This report uses private details that you may not see.',
  pdf_too_long: 'This is too long for a PDF. Choose Excel, or a shorter period.',
  recipient_access: 'Someone here can no longer see this report. Choose the people again.',
  built_in_role: 'Built-in roles cannot be changed. Copy it, and change the copy.',
  role_in_use: 'People or approval steps still use this role. Change them first.',
  retry_key_missing: 'Reload the page and try again.',
  server_error: 'Something went wrong on our side. Try again.',
} as const;
export type ErrorCode = keyof typeof MESSAGES;

/** An expected failure. */
export class ApiError extends Error {
  readonly status: number;
  readonly code: ErrorCode;
  readonly field: string | undefined;
  /** `field` is the form field it is about, if any. */
  constructor(status: number, code: ErrorCode, field?: string) {
    super(code);
    this.status = status;
    this.code = code;
    this.field = field;
  }
}

export const isUniqueViolation = (err: unknown) =>
  err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';

const isBadReference = (err: unknown) =>
  err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2003';

export const messageOf = (code: ErrorCode) => MESSAGES[code];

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
    if (err.field) fields[err.field] = MESSAGES[code];
  } else if (err instanceof ZodError) {
    status = 400;
    code = 'invalid_input';
    for (const issue of err.issues) fields[issue.path.join('.')] ??= issue.message;
  } else if (err?.type === 'entity.parse.failed' || err?.type === 'entity.too.large') {
    status = err.status;
    code = 'invalid_input';
  } else if (isBadReference(err)) {
    // An ID in the request names something that does not exist in this company.
    status = 404;
    code = 'not_found';
  } else {
    console.error(JSON.stringify({ level: 'error', requestId: res.locals.requestId, error: safeError(err) }));
  }
  res
    .status(status)
    .json({ error: { code, message: MESSAGES[code], fields, requestId: res.locals.requestId } } satisfies ApiErrorBody);
};
