import type { Request, Response } from 'express';
import {
  BUILT_IN_ROLE_DETAILS,
  type BuiltInRole,
  combineGrants,
  type EmployeeStatus,
  type Grant,
  type Grants,
  type NextStep,
  todayIn,
} from '@hrms/shared';
import type { Prisma } from '../../generated/prisma/client.ts';
import { isProduction } from '../../config.ts';
import { findSession, type Tx, withCompany } from '../../lib/db.ts';
import { ApiError } from '../../lib/errors.ts';
import { hashToken, newToken } from '../../lib/tokens.ts';

const COOKIE = 'hrms_session';
const MINUTE = 60 * 1000;
const SESSION_MS = 12 * 60 * MINUTE;
/** For anyone with more than the Employee role. */
const IDLE_MS = 30 * MINUTE;
const cookieOptions = { httpOnly: true, secure: isProduction, sameSite: 'strict', path: '/' } as const;

/** The signed-in user, worked out again on every request, so changes to roles apply at once. */
export interface Current {
  id: string;
  name: string;
  email: string;
  company: { id: string; name: string; timeZone: string; currency: string };
  /** Today in the company's time zone. */
  today: string;
  /** Their HR record. Someone such as an outside auditor may have none. */
  employee: { id: string; branchId: string | null; departmentId: string | null } | null;
  roles: string[];
  isOwner: boolean;
  grants: Grants;
  next: NextStep;
  twoFactorOn: boolean;
  sessionId: string;
}

export const withRoles = { roles: { include: { role: { include: { permissions: true } } } } } as const;

/** What decides whether someone may use the app at all. */
export const withAccess = {
  company: true,
  employee: { select: { id: true, branchId: true, departmentId: true, status: true } },
} as const;

/** Employment statuses that end access. Worked out each time, so nothing can fall out of step. */
export const statusesWithoutAccess = (company: { suspendedCanSignIn: boolean }): EmployeeStatus[] =>
  company.suspendedCanSignIn ? ['exited'] : ['exited', 'suspended'];

export const isShutOut = (user: {
  disabledAt: Date | null;
  company: { suspendedAt: Date | null; suspendedCanSignIn: boolean };
  employee: { status: EmployeeStatus } | null;
}) =>
  user.disabledAt !== null ||
  user.company.suspendedAt !== null ||
  (user.employee !== null && statusesWithoutAccess(user.company).includes(user.employee.status));

interface RoleRow {
  builtIn: string | null;
  permissions: { permission: string; scope: string }[];
}

/** Built-in roles take their permissions from code; custom ones from the database. */
export const grantsOf = (role: RoleRow): Grant[] =>
  role.builtIn ? BUILT_IN_ROLE_DETAILS[role.builtIn as BuiltInRole].grants : (role.permissions as Grant[]);

/** Plain employees may choose; everyone else must have a second factor. */
export function nextStep(
  user: { totpEnabledAt: Date | null; company: { requireTwoFactor: boolean } },
  roles: RoleRow[],
  verified: boolean,
): NextStep {
  if (user.totpEnabledAt) return verified ? null : 'enter_code';
  return isPrivileged(roles) || user.company.requireTwoFactor ? 'set_up_two_factor' : null;
}

const isPrivileged = (roles: RoleRow[]) => roles.some((r) => r.builtIn !== 'employee');

const readToken = (req: Request) => {
  const token: unknown = req.cookies[COOKIE];
  return typeof token === 'string' ? token : undefined;
};

/** A quick look before doing something costly. `openSession` makes the real checks. */
export async function hasSession(req: Request) {
  const token = readToken(req);
  return token !== undefined && (await findSession(hashToken(token))) !== undefined;
}

/** Runs `work` as the person whose session cookie came with the request, inside their company. */
export async function openSession<T>(req: Request, work: (tx: Tx, me: Current) => Promise<T>): Promise<T> {
  const token = readToken(req);
  const found = token === undefined ? undefined : await findSession(hashToken(token));
  if (!found) throw new ApiError(401, 'not_signed_in');

  return withCompany(found.companyId, async (tx) => {
    const session = await tx.session.findUnique({
      where: { id: found.sessionId },
      include: { user: { include: { ...withAccess, ...withRoles } } },
    });
    if (!session || isShutOut(session.user)) throw new ApiError(401, 'not_signed_in');
    const { user } = session;
    const roles = user.roles.map((r) => r.role);
    const now = Date.now();
    if (isPrivileged(roles) && now - session.lastSeenAt.getTime() > IDLE_MS) throw new ApiError(401, 'not_signed_in');
    // Once a minute is close enough, and saves a write on most requests.
    const minuteAgo = new Date(now - MINUTE);
    if (session.lastSeenAt < minuteAgo) {
      await tx.session.updateMany({
        where: { id: session.id, lastSeenAt: { lt: minuteAgo } },
        data: { lastSeenAt: new Date(now) },
      });
    }
    return work(tx, toCurrent(user, session));
  });
}

type UserRow = Prisma.UserGetPayload<{ include: typeof withAccess & typeof withRoles }>;

function toCurrent(user: UserRow, session: { id: string; verified: boolean }): Current {
  const roles = user.roles.map((r) => r.role);
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    company: { id: user.company.id, name: user.company.name, timeZone: user.company.timeZone, currency: user.company.currency },
    today: todayIn(user.company.timeZone),
    employee: user.employee,
    roles: roles.map((r) => r.name),
    isOwner: roles.some((r) => r.builtIn === 'owner'),
    grants: combineGrants(roles.flatMap(grantsOf)),
    next: nextStep(user, roles, session.verified),
    twoFactorOn: user.totpEnabledAt !== null,
    sessionId: session.id,
  };
}

/** Someone who is not at the keyboard, for work the worker does as them. Null once they lost access. */
export async function currentFor(tx: Tx, userId: string) {
  const user = await tx.user.findUnique({ where: { id: userId }, include: { ...withAccess, ...withRoles } });
  return user && !isShutOut(user) ? toCurrent(user, { id: '', verified: true }) : null;
}

/** Everyone who can sign in now, with what each may do. */
export async function activeUsers(tx: Tx) {
  const users = await tx.user.findMany({
    where: { emailVerifiedAt: { not: null } },
    include: { ...withAccess, ...withRoles },
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
  });
  return users.filter((user) => !isShutOut(user)).map((user) => toCurrent(user, { id: '', verified: true }));
}

/** Creates a session and returns a function that hands its cookie to the browser. */
export async function startSession(tx: Tx, user: { id: string; companyId: string }) {
  const token = newToken();
  const { id: userId, companyId } = user;
  await tx.session.deleteMany({ where: { userId, expiresAt: { lte: new Date() } } });
  await tx.session.create({
    data: { companyId, userId, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + SESSION_MS) },
  });
  return (res: Response) => res.cookie(COOKIE, token, { ...cookieOptions, maxAge: SESSION_MS });
}

export const clearSessionCookie = (res: Response) => res.clearCookie(COOKIE, cookieOptions);
