import { STARTING_DOCUMENT_TYPES } from '@hrms/shared';
import type { Tx } from '../../lib/db.ts';

/** What every new company starts with, so that it works before anyone opens the settings. */
export async function giveStartingSetup(tx: Tx, companyId: string, hrRoleId: string) {
  await tx.workSchedule.create({
    data: { companyId, name: 'Monday to Friday', workDays: [1, 2, 3, 4, 5], isDefault: true },
  });
  await tx.documentType.createMany({ data: STARTING_DOCUMENT_TYPES.map((type) => ({ companyId, ...type })) });
  const workflow = await tx.workflowVersion.create({ data: { companyId, kind: 'profile_change', version: 1 } });
  await tx.workflowStep.create({
    data: { companyId, versionId: workflow.id, position: 1, approver: 'role', roleId: hrRoleId },
  });
}
