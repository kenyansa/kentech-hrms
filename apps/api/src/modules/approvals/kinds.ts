import {
  type ApprovalKind,
  type ApprovalView,
  type DecisionInput,
  type ProfileChangeField,
  type ProfileChanges,
  SENSITIVE_FIELDS,
  type SensitiveField,
} from '@hrms/shared';
import type { ProfileChange } from '../../generated/prisma/client.ts';
import { fromDateOrNull } from '../../lib/dates.ts';
import type { Tx } from '../../lib/db.ts';
import { decrypt, encrypt } from '../../lib/encryption.ts';
import type { Context } from '../../lib/route.ts';
import { claimApproval as claim } from '../claims/approval.ts';
import { leaveApproval as leave } from '../leave/approval.ts';
import { readSensitive, saveDetails } from '../people/details.ts';
import { employeesFor } from '../people/scope.ts';

export interface Kind {
  /** A few words for each record, for lists. */
  summaries: (tx: Tx, subjectIds: string[]) => Promise<Map<string, string>>;
  /** Where the person who asked can follow it. Without one, the approval itself. */
  path?: (subjectId: string) => string;
  /** What an approver needs to see. */
  details: (context: Context, subjectId: string) => Promise<ApprovalView['details']>;
  /** Runs on every approval, before `approved`. Refuses it by throwing. */
  reviewed?: (context: Context, subjectId: string, input: DecisionInput) => Promise<void>;
  /** Runs once, in the same transaction as the last approval. */
  approved: (context: Context, subjectId: string) => Promise<void>;
  /** Runs when a request stops waiting any other way, in the same transaction. */
  stopped?: (context: Context, subjectId: string, state: 'rejected' | 'returned' | 'withdrawn') => Promise<void>;
}

const LABELS: Record<ProfileChangeField, string> = {
  legalName: 'Legal name',
  preferredName: 'Preferred name',
  dateOfBirth: 'Date of birth',
  sex: 'Sex',
  nationality: 'Nationality',
  nationalId: 'ID or passport number',
  kraPin: 'KRA PIN',
  nssfNumber: 'NSSF number',
  shaNumber: 'SHA number',
  payment: 'Bank account or M-Pesa number',
};

const changesContext = (employeeId: string) => `employee:${employeeId}:profile_change`;
export const packChanges = (employeeId: string, changes: ProfileChanges) =>
  encrypt(JSON.stringify(changes), changesContext(employeeId));
export const unpackChanges = ({ employeeId, changes }: ProfileChange) =>
  JSON.parse(decrypt(changes, changesContext(employeeId))) as ProfileChanges;

const isSensitive = (field: string): field is SensitiveField => (SENSITIVE_FIELDS as readonly string[]).includes(field);

const profileChange: Kind = {
  async summaries(tx, subjectIds) {
    const changes = await tx.profileChange.findMany({ where: { id: { in: subjectIds } } });
    return new Map(changes.map((c) => [c.id, c.fields.map((f) => LABELS[f as ProfileChangeField]).join(', ')]));
  },

  async details({ tx, me, audit }, subjectId) {
    const change = await tx.profileChange.findUniqueOrThrow({ where: { id: subjectId }, include: { employee: true } });
    const { employee } = change;
    const mayRead =
      (await tx.employee.count({
        where: { AND: [{ id: employee.id }, await employeesFor(tx, me, 'employee.read_sensitive')] },
      })) > 0;
    const values = unpackChanges(change);
    const fields = change.fields as ProfileChangeField[];
    const shown = fields.filter((field) => isSensitive(field) && mayRead);
    if (shown.length > 0 && me.employee?.id !== employee.id) {
      await audit({ action: 'employee.sensitive_viewed', entity: 'employee', entityId: employee.id, after: { fields: shown } });
    }
    return fields.map((field) => {
      const to = values[field] ?? null;
      if (!isSensitive(field)) {
        return { label: LABELS[field], from: field === 'dateOfBirth' ? fromDateOrNull(employee.dateOfBirth) : employee[field], to };
      }
      return mayRead
        ? { label: LABELS[field], from: readSensitive(employee, field), to }
        : { label: LABELS[field], from: 'Hidden', to: 'Hidden' };
    });
  },

  async approved(context, subjectId) {
    const change = await context.tx.profileChange.findUniqueOrThrow({ where: { id: subjectId } });
    const changed = await saveDetails(context, change.employeeId, unpackChanges(change));
    await context.audit({
      action: 'employee.details_changed',
      entity: 'employee',
      entityId: change.employeeId,
      after: { changed, by: 'approved request' },
    });
  },
};

export const KINDS: Record<ApprovalKind, Kind> = { profile_change: profileChange, leave, leave_hr: leave, claim };
