import { type ProfileChanges, SENSITIVE_FIELDS, type SensitiveField } from '@hrms/shared';
import type { Employee, Prisma } from '../../generated/prisma/client.ts';
import { toDateOrNull } from '../../lib/dates.ts';
import { sendEmail } from '../../lib/email.ts';
import { decrypt, encrypt } from '../../lib/encryption.ts';
import type { Context } from '../../lib/route.ts';
import { paymentChangedEmail } from './emails.ts';
import { displayName } from './job.ts';

const contextOf = (employeeId: string, field: SensitiveField) => `employee:${employeeId}:${field}`;

export function readSensitive(employee: Employee, field: SensitiveField) {
  const value = employee[field];
  return value === null ? null : decrypt(value, contextOf(employee.id, field));
}

/** The last three characters, unless that would show nearly all of it. */
export const mask = (value: string | null) =>
  value === null ? null : `••••${value.length > 5 ? value.slice(-3) : ''}`;

export const maskedSensitive = (employee: Employee) =>
  Object.fromEntries(SENSITIVE_FIELDS.map((field) => [field, mask(readSensitive(employee, field))])) as Record<
    SensitiveField,
    string | null
  >;

const isSensitive = (field: string): field is SensitiveField => (SENSITIVE_FIELDS as readonly string[]).includes(field);

/**
 * Saves identity and payment details, encrypting what must be. Tells the employee when their
 * payment details change, whoever changed them. Returns the names of the fields that differ.
 */
export async function saveDetails({ tx, afterCommit }: Context, employeeId: string, changes: ProfileChanges) {
  const employee = await tx.employee.findUniqueOrThrow({ where: { id: employeeId }, include: { user: true } });
  const data: Prisma.EmployeeUncheckedUpdateInput = {};
  const changed: string[] = [];
  for (const [field, value] of Object.entries(changes) as [keyof ProfileChanges, string | null | undefined][]) {
    if (value === undefined) continue;
    if (isSensitive(field)) {
      if (readSensitive(employee, field) === value) continue;
      data[field] = value === null ? null : encrypt(value, contextOf(employeeId, field));
    } else if (field === 'dateOfBirth') {
      if ((employee.dateOfBirth?.toISOString().slice(0, 10) ?? null) === value) continue;
      data.dateOfBirth = toDateOrNull(value);
    } else {
      if (employee[field] === value) continue;
      Object.assign(data, { [field]: value });
    }
    changed.push(field);
  }
  if (changed.length === 0) return changed;
  const saved = await tx.employee.update({ where: { id: employeeId }, data });
  if (saved.userId && (changed.includes('legalName') || changed.includes('preferredName'))) {
    await tx.user.update({ where: { id: saved.userId }, data: { name: displayName(saved) } });
  }
  const email = employee.user?.email ?? employee.workEmail ?? employee.personalEmail;
  if (changed.includes('payment') && email) {
    afterCommit(() => sendEmail(paymentChangedEmail({ name: displayName(saved), email })).catch(() => undefined));
  }
  return changed;
}
