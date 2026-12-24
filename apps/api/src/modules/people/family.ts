import {
  beneficiariesInput,
  emergencyContactInput,
  type FamilyView,
  needsGuardian,
  relatedPersonInput,
} from '@hrms/shared';
import { fromDateOrNull, toDateOrNull } from '../../lib/dates.ts';
import { ApiError } from '../../lib/errors.ts';
import { route } from '../../lib/route.ts';

// Details of relatives are not something finance or managers need, so reading them takes
// document.read: employees hold it for themselves, HR and owners for everyone.

const relativeData = (body: unknown) => {
  const input = relatedPersonInput.parse(body);
  return { ...input, dateOfBirth: toDateOrNull(input.dateOfBirth) };
};

export const familyRoutes = [
  route(
    'get',
    '/employees/:id/family',
    'document.read',
    async ({ tx, id }): Promise<FamilyView> => {
      const where = { employeeId: id };
      const contacts = await tx.emergencyContact.findMany({ where, orderBy: { createdAt: 'asc' } });
      const people = await tx.relatedPerson.findMany({
        where: { ...where, archivedAt: null },
        orderBy: { createdAt: 'asc' },
      });
      const versions = await tx.beneficiaryVersion.findMany({
        where,
        orderBy: { version: 'desc' },
        include: { shares: { orderBy: { share: 'desc' } }, submittedBy: { select: { name: true } } },
      });
      return {
        contacts: contacts.map(({ id: contactId, name, relationship, phone }) => ({ id: contactId, name, relationship, phone })),
        people: people.map((p) => ({
          id: p.id,
          name: p.name,
          relationship: p.relationship,
          dateOfBirth: fromDateOrNull(p.dateOfBirth),
          phone: p.phone,
          isNextOfKin: p.isNextOfKin,
          isDependant: p.isDependant,
        })),
        beneficiaries: versions.map((v) => ({
          id: v.id,
          version: v.version,
          submittedAt: v.createdAt.toISOString(),
          submittedBy: v.submittedBy.name,
          shares: v.shares.map(({ personId, name, relationship, share, guardianName, guardianPhone }) => ({
            personId,
            name,
            relationship,
            share,
            guardianName,
            guardianPhone,
          })),
        })),
      };
    },
    'employee',
  ),

  route(
    'post',
    '/employees/:id/contacts',
    'signed-in',
    async ({ tx, me, id, req, audit }) => {
      const data = emergencyContactInput.parse(req.body);
      await tx.emergencyContact.create({ data: { companyId: me.company.id, employeeId: id, ...data } });
      await audit({ action: 'employee.contact_added', entity: 'employee', entityId: id });
    },
    'editableEmployee',
  ),
  route(
    'put',
    '/contacts/:id',
    'signed-in',
    async ({ tx, id, req, audit }) => {
      const data = emergencyContactInput.parse(req.body);
      const { employeeId } = await tx.emergencyContact.update({ where: { id }, data });
      await audit({ action: 'employee.contact_changed', entity: 'employee', entityId: employeeId });
    },
    'contact',
  ),
  route(
    'delete',
    '/contacts/:id',
    'signed-in',
    async ({ tx, id, audit }) => {
      const { employeeId } = await tx.emergencyContact.delete({ where: { id } });
      await audit({ action: 'employee.contact_removed', entity: 'employee', entityId: employeeId });
    },
    'contact',
  ),

  route(
    'post',
    '/employees/:id/relatives',
    'signed-in',
    async ({ tx, me, id, req, audit }) => {
      const data = relativeData(req.body);
      await tx.relatedPerson.create({ data: { companyId: me.company.id, employeeId: id, ...data } });
      await audit({ action: 'employee.relative_added', entity: 'employee', entityId: id });
    },
    'editableEmployee',
  ),
  route(
    'put',
    '/relatives/:id',
    'signed-in',
    async ({ tx, id, req, audit }) => {
      const { employeeId } = await tx.relatedPerson.update({ where: { id }, data: relativeData(req.body) });
      await audit({ action: 'employee.relative_changed', entity: 'employee', entityId: employeeId });
    },
    'relative',
  ),
  /** Submitted lists of beneficiaries still name them, so they are hidden and not deleted. */
  route(
    'delete',
    '/relatives/:id',
    'signed-in',
    async ({ tx, id, audit }) => {
      const { employeeId } = await tx.relatedPerson.update({ where: { id }, data: { archivedAt: new Date() } });
      await audit({ action: 'employee.relative_removed', entity: 'employee', entityId: employeeId });
    },
    'relative',
  ),

  /** Submits a whole new list. Earlier ones are kept. */
  route(
    'post',
    '/employees/:id/beneficiaries',
    'signed-in',
    async ({ tx, me, id, req, audit }) => {
      const { shares } = beneficiariesInput.parse(req.body);
      const companyId = me.company.id;
      const people = await tx.relatedPerson.findMany({
        where: { employeeId: id, archivedAt: null, id: { in: shares.map((s) => s.personId) } },
      });
      const byId = new Map(people.map((p) => [p.id, p]));
      // Two submissions at once would otherwise take the same version number.
      await tx.$queryRaw`SELECT id FROM employee WHERE id = ${id}::uuid FOR UPDATE`;
      const last = await tx.beneficiaryVersion.aggregate({ where: { employeeId: id }, _max: { version: true } });
      const version = await tx.beneficiaryVersion.create({
        data: { companyId, employeeId: id, version: (last._max.version ?? 0) + 1, submittedById: me.id },
      });
      await tx.beneficiaryShare.createMany({
        data: shares.map((share, i) => {
          const person = byId.get(share.personId);
          if (!person) throw new ApiError(404, 'not_found');
          if (needsGuardian(fromDateOrNull(person.dateOfBirth), me.today) && !share.guardianName) {
            throw new ApiError(400, 'guardian_needed', `shares.${i}.guardianName`);
          }
          const { name, relationship, dateOfBirth } = person;
          return { companyId, versionId: version.id, ...share, name, relationship, dateOfBirth };
        }),
      });
      await audit({
        action: 'employee.beneficiaries_submitted',
        entity: 'employee',
        entityId: id,
        after: { version: version.version, people: shares.length },
      });
    },
    'editableEmployee',
  ),
];
