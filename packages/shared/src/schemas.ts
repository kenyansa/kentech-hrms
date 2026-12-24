import { z } from 'zod';
import { newPassword } from './passwords.ts';
import type { BuiltInRole, Grant, Grants } from './permissions.ts';

const name = z.string().trim().min(1, 'This is required').max(120, 'Use at most 120 characters');
const email = z.string().trim().toLowerCase().max(254).pipe(z.email('Enter a valid email address'));
const token = z.string().min(20).max(100);

export const signUpInput = z.object({ name, email, companyName: name, password: newPassword });
export type SignUpInput = z.infer<typeof signUpInput>;

export const signInInput = z.object({ email, password: z.string().min(1, 'Enter your password').max(200) });
export type SignInInput = z.infer<typeof signInInput>;

export const emailInput = z.object({ email });
export type EmailInput = z.infer<typeof emailInput>;

export const linkInput = z.object({ token });

export const setPasswordInput = z.object({ token, password: newPassword });
export type SetPasswordInput = z.infer<typeof setPasswordInput>;

/** Six digits from the app, or a recovery code. */
export const codeInput = z.object({ code: z.string().trim().min(6, 'Enter the whole code').max(20) });
export type CodeInput = z.infer<typeof codeInput>;

const roleIds = z.array(z.uuid()).min(1, 'Choose at least one role').max(20);

export const inviteInput = z.object({ name, email, roleIds });
export type InviteInput = z.infer<typeof inviteInput>;

export const userRolesInput = z.object({ roleIds });

export const listQuery = z.object({
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
  search: z.string().trim().max(100).default(''),
});

export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

/** What a signed-in person must do before anything else. */
export type NextStep = 'set_up_two_factor' | 'enter_code' | null;

export interface Me {
  id: string;
  name: string;
  email: string;
  company: { id: string; name: string; timeZone: string; currency: string };
  /** Today in the company's time zone. */
  today: string;
  /** Their own HR record, if they have one. */
  employeeId: string | null;
  roles: string[];
  /** Empty until `next` is null. */
  grants: Grants;
  next: NextStep;
  twoFactorOn: boolean;
}

export interface LinkView {
  kind: 'verify' | 'invite' | 'reset';
  name: string;
  email: string;
  companyName: string;
}

export interface TwoFactorSetup {
  secret: string;
  uri: string;
}

export interface RecoveryCodes {
  codes: string[];
}

export type UserStatus = 'invited' | 'invite_expired' | 'unverified' | 'active' | 'no_access' | 'disabled';

export interface UserView {
  id: string;
  name: string;
  email: string;
  status: UserStatus;
  twoFactorOn: boolean;
  roles: { id: string; name: string }[];
  isMe: boolean;
}

export interface RoleView {
  id: string;
  name: string;
  builtIn: BuiltInRole | null;
  grants: Grant[];
  /** How many users have it. */
  people: number;
  /** False if it includes something you do not hold yourself. */
  canGive: boolean;
}

export interface AuditEntry {
  id: string;
  at: string;
  actor: string | null;
  action: string;
  entity: string;
  /** Name of the record, where it has one. */
  subject: string | null;
  before: unknown;
  after: unknown;
}

export interface SignInView {
  id: string;
  at: string;
  name: string;
  outcome: 'signed_in' | 'wrong_password' | 'wrong_code';
  ip: string;
  userAgent: string;
}

export interface ApiErrorBody {
  error: { code: string; message: string; fields: Record<string, string>; requestId: string };
}
