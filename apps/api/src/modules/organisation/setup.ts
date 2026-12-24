import { randomUUID } from 'node:crypto';
import { type ApprovalKind, STARTING_CATEGORIES, STARTING_DOCUMENT_TYPES, STARTING_LEAVE } from '@hrms/shared';
import type { Prisma } from '../../generated/prisma/client.ts';
import type { Tx } from '../../lib/db.ts';
import { policyColumns } from '../leave/book.ts';

/** What every new company starts with, so that it works before anyone opens the settings. */
export async function giveStartingSetup(tx: Tx, companyId: string, roles: { hr: string; finance: string }) {
  await tx.workSchedule.create({
    data: { companyId, name: 'Monday to Friday', workDays: [1, 2, 3, 4, 5], isDefault: true },
  });
  await tx.documentType.createMany({ data: STARTING_DOCUMENT_TYPES.map((type) => ({ companyId, ...type })) });
  type Step = Pick<Prisma.WorkflowStepCreateManyInput, 'approver' | 'roleId'>;
  const manager: Step = { approver: 'line_manager' };
  const hr: Step = { approver: 'role', roleId: roles.hr };
  const finance: Step = { approver: 'role', roleId: roles.finance };
  const workflows: Record<ApprovalKind, Step[]> = { profile_change: [hr], leave: [manager], leave_hr: [manager, hr], claim: [manager, finance] };
  for (const [kind, steps] of Object.entries(workflows)) {
    const { id: versionId } = await tx.workflowVersion.create({ data: { companyId, kind, version: 1 } });
    await tx.workflowStep.createMany({ data: steps.map((step, i) => ({ companyId, versionId, position: i + 1, ...step })) });
  }
  await tx.expenseCategory.createMany({ data: STARTING_CATEGORIES.map((c, i) => ({ companyId, ...c, position: i + 1 })) });
  for (const [i, { name, law, isActive, rules }] of STARTING_LEAVE.entries()) {
    const type = await tx.leaveType.create({ data: { companyId, name, law, isActive, position: i + 1 } });
    await tx.leavePolicy.create({
      data: { companyId, typeId: type.id, seriesId: randomUUID(), version: 1, ...policyColumns(rules) },
    });
  }
}
