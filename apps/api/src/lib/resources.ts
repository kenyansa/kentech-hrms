import type { Permission } from '@hrms/shared';
import type { Current } from '../modules/auth/session.ts';
import { canSeeRequest } from '../modules/approvals/engine.ts';
import { employeesFor } from '../modules/people/scope.ts';
import type { Prisma } from '../generated/prisma/client.ts';
import type { Tx } from './db.ts';

type Access = 'password' | 'signed-in' | Permission;
type Finder = (tx: Tx, id: string, me: Current, access: Access) => Promise<unknown>;

const id = { select: { id: true } } as const;

/** The employees that the route's permission covers. Without a permission, everyone in the company. */
const covered = async (tx: Tx, me: Current, access: Access): Promise<Prisma.EmployeeWhereInput> =>
  access === 'password' || access === 'signed-in' ? {} : employeesFor(tx, me, access);

/** People may edit their own details; HR may edit anyone's. */
const editable = async (tx: Tx, me: Current): Promise<Prisma.EmployeeWhereInput> => {
  // Prisma drops an empty filter inside OR, so "everyone" cannot be one of the choices.
  if (me.grants['employee.write']?.includes('company')) return {};
  return { OR: [{ id: { in: me.employee ? [me.employee.id] : [] } }, await employeesFor(tx, me, 'employee.write')] };
};

/**
 * Kinds of record that `:id` can name, and how to find one that this person may reach. Anything
 * else answers 404. Row-level security adds the company.
 */
const RESOURCES = {
  user: (tx, id_) => tx.user.findUnique({ where: { id: id_ }, ...id }),
  employee: async (tx, id_, me, access) =>
    tx.employee.findFirst({ where: { AND: [{ id: id_ }, await covered(tx, me, access)] }, ...id }),
  /** An employee whose own details, family or photo this person may change. */
  editableEmployee: async (tx, id_, me) =>
    tx.employee.findFirst({ where: { AND: [{ id: id_ }, await editable(tx, me)] }, ...id }),
  contact: async (tx, id_, me) =>
    tx.emergencyContact.findFirst({ where: { id: id_, employee: await editable(tx, me) }, ...id }),
  relative: async (tx, id_, me) =>
    tx.relatedPerson.findFirst({ where: { id: id_, archivedAt: null, employee: await editable(tx, me) }, ...id }),
  document: async (tx, id_, me, access) =>
    tx.document.findFirst({
      where: {
        id: id_,
        employee: await covered(tx, me, access),
        // Employees do not see what HR keeps for itself, even about them.
        ...(me.grants['document.verify'] ? {} : { type: { visibility: 'employee_and_hr' } }),
      },
      ...id,
    }),
  branch: (tx, id_) => tx.branch.findFirst({ where: { id: id_, archivedAt: null }, ...id }),
  department: (tx, id_) => tx.department.findFirst({ where: { id: id_, archivedAt: null }, ...id }),
  jobTitle: (tx, id_) => tx.jobTitle.findFirst({ where: { id: id_, archivedAt: null }, ...id }),
  schedule: (tx, id_) => tx.workSchedule.findFirst({ where: { id: id_, archivedAt: null }, ...id }),
  documentType: (tx, id_) => tx.documentType.findFirst({ where: { id: id_, archivedAt: null }, ...id }),
  holiday: (tx, id_) => tx.holiday.findUnique({ where: { id: id_ }, ...id }),
  standIn: (tx, id_, me) => tx.approverStandIn.findFirst({ where: { id: id_, userId: me.id }, ...id }),
  leaveRequest: async (tx, id_, me, access) =>
    tx.leaveRequest.findFirst({ where: { id: id_, employee: await covered(tx, me, access) }, ...id }),
  myLeaveRequest: (tx, id_, me) =>
    tx.leaveRequest.findFirst({ where: { id: id_, requestedById: me.id, employeeId: { in: me.employee ? [me.employee.id] : [] } }, ...id }),
  leaveType: (tx, id_) => tx.leaveType.findUnique({ where: { id: id_ }, ...id }),
  leavePolicy: (tx, id_) => tx.leavePolicy.findUnique({ where: { id: id_ }, ...id }),
  leaveBatch: (tx, id_) => tx.leaveGrantBatch.findUnique({ where: { id: id_ }, ...id }),
  approval: async (tx, id_, me) => ((await canSeeRequest(tx, id_, me)) ? { id: id_ } : null),
} satisfies Record<string, Finder>;

export type Resource = keyof typeof RESOURCES;

export const findResource = (resource: Resource, tx: Tx, recordId: string, me: Current, access: Access) =>
  (RESOURCES[resource] as Finder)(tx, recordId, me, access);
