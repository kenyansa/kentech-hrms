import {
  documentDecisionInput,
  documentState,
  type DocumentToCheck,
  documentUploadInput,
  type DocumentView,
  type EmployeeDocuments,
  type IncompleteEmployee,
} from '@hrms/shared';
import { randomUUID } from 'node:crypto';
import type { EmploymentType, Prisma } from '../../generated/prisma/client.ts';
import { fromDateOrNull, toDate, toDateOrNull } from '../../lib/dates.ts';
import type { Tx } from '../../lib/db.ts';
import { ApiError } from '../../lib/errors.ts';
import { FileReply, saveUpload } from '../../lib/files.ts';
import { readList } from '../../lib/list.ts';
import { route } from '../../lib/route.ts';
import type { Current } from '../auth/session.ts';
import { notify } from '../notifications/notify.ts';
import { displayName } from '../people/job.ts';
import { employeesFor } from '../people/scope.ts';

/** Employees do not see what HR keeps for itself, even about them. */
const visibleTo = (me: Current): Prisma.DocumentTypeWhereInput =>
  me.grants['document.verify'] ? {} : { visibility: 'employee_and_hr' };

/** Someone else checks your documents. An owner may have nobody else, so they are allowed. */
const mayCheck = (me: Current, employeeId: string) =>
  Boolean(me.grants['document.verify']) && (me.employee?.id !== employeeId || me.isOwner);

const requiredTypes = (tx: Tx, me: Current) =>
  tx.documentType.findMany({
    where: { archivedAt: null, NOT: { requiredFor: { isEmpty: true } }, ...visibleTo(me) },
    orderBy: { name: 'asc' },
  });

/** Verified, not replaced, and not past its date. */
const good = (today: string): Prisma.DocumentWhereInput => ({
  status: 'verified',
  replacedAt: null,
  OR: [{ expiresOn: null }, { expiresOn: { gte: toDate(today) } }],
});

const needs = (type: { requiredFor: EmploymentType[] }, employmentType: EmploymentType) =>
  type.requiredFor.includes(employmentType);

export const documentRoutes = [
  route(
    'get',
    '/employees/:id/documents',
    'document.read',
    async ({ tx, me, id }): Promise<EmployeeDocuments> => {
      const { employmentType } = await tx.employee.findUniqueOrThrow({ where: { id } });
      const documents = await tx.document.findMany({
        where: { employeeId: id, type: visibleTo(me) },
        orderBy: [{ type: { name: 'asc' } }, { seriesId: 'asc' }, { version: 'desc' }],
        include: { type: true, person: true, file: true, uploadedBy: true, checkedBy: true },
      });
      const done = await tx.document.findMany({ where: { employeeId: id, ...good(me.today) }, select: { typeId: true } });
      const doneIds = new Set(done.map((d) => d.typeId));
      const required = (await requiredTypes(tx, me)).filter((type) => needs(type, employmentType));
      return {
        documents: documents.map((d): DocumentView => ({
          id: d.id,
          type: { id: d.type.id, name: d.type.name },
          person: d.person && { id: d.person.id, name: d.person.name },
          version: d.version,
          state: documentState({ status: d.status, expiresOn: fromDateOrNull(d.expiresOn) }, me.today),
          expiresOn: fromDateOrNull(d.expiresOn),
          rejectionReason: d.rejectionReason,
          fileName: d.file.name,
          fileType: d.file.type,
          uploadedAt: d.createdAt.toISOString(),
          uploadedBy: d.uploadedBy.name,
          checkedBy: d.checkedBy?.name ?? null,
          replaced: d.replacedAt !== null,
          canCheck: d.status === 'pending' && d.replacedAt === null && mayCheck(me, id),
        })),
        required: required.map((type) => ({ typeId: type.id, name: type.name, done: doneIds.has(type.id) })),
      };
    },
    'employee',
  ),

  /** The body is the file. What it is goes in the query. */
  route(
    'post',
    '/employees/:id/documents',
    'document.upload',
    async (context) => {
      const { tx, me, id, req, audit } = context;
      const input = documentUploadInput.parse(req.query);
      const type = await tx.documentType.findFirst({ where: { id: input.typeId, archivedAt: null, ...visibleTo(me) } });
      if (!type) throw new ApiError(404, 'not_found');
      const person =
        input.personId &&
        (await tx.relatedPerson.findFirst({ where: { id: input.personId, employeeId: id, archivedAt: null } }));
      if (input.personId && !person) throw new ApiError(404, 'not_found');

      const file = await saveUpload(context, input.fileName);
      let old = null;
      if (input.replacesId) {
        old = await tx.document.findFirst({ where: { id: input.replacesId, employeeId: id, typeId: type.id } });
        if (!old) throw new ApiError(404, 'not_found');
        // Only one upload can replace a version.
        const { count } = await tx.document.updateMany({
          where: { id: old.id, replacedAt: null },
          data: { replacedAt: new Date() },
        });
        if (count === 0) throw new ApiError(409, 'already_checked');
      }
      const document = await tx.document.create({
        data: {
          companyId: me.company.id,
          employeeId: id,
          typeId: type.id,
          personId: old?.personId ?? input.personId,
          fileId: file.id,
          seriesId: old?.seriesId ?? randomUUID(),
          version: (old?.version ?? 0) + 1,
          expiresOn: toDateOrNull(input.expiresOn),
          uploadedById: me.id,
        },
      });
      await audit({
        action: old ? 'document.replaced' : 'document.uploaded',
        entity: 'document',
        entityId: document.id,
        after: { type: type.name, version: document.version },
      });
      return { id: document.id };
    },
    'employee',
    true,
  ),

  route(
    'get',
    '/documents/:id/file',
    'document.read',
    async ({ tx, id, req, audit }) => {
      const { file, type } = await tx.document.findUniqueOrThrow({ where: { id }, include: { file: true, type: true } });
      const download = req.query.download === '1';
      await audit({
        action: download ? 'document.downloaded' : 'document.viewed',
        entity: 'document',
        entityId: id,
        after: { type: type.name },
      });
      return new FileReply(file, download);
    },
    'document',
  ),

  route(
    'post',
    '/documents/:id/decision',
    'document.verify',
    async ({ tx, me, id, req, audit }) => {
      const { decision, reason } = documentDecisionInput.parse(req.body);
      const document = await tx.document.findUniqueOrThrow({ where: { id }, include: { type: true, employee: true } });
      if (!mayCheck(me, document.employeeId)) throw new ApiError(403, 'own_document');
      const { count } = await tx.document.updateMany({
        where: { id, status: 'pending', replacedAt: null },
        data: {
          status: decision,
          rejectionReason: decision === 'rejected' ? reason : null,
          checkedById: me.id,
          checkedAt: new Date(),
        },
      });
      if (count === 0) throw new ApiError(409, 'already_checked');
      await audit({
        action: `document.${decision}`,
        entity: 'document',
        entityId: id,
        after: { type: document.type.name, ...(decision === 'rejected' && { reason }) },
      });
      if (decision === 'rejected' && document.type.visibility !== 'hr_only') {
        await notify(tx, me.company.id, [document.employee.userId], {
          text: `Your ${document.type.name} was not accepted: ${reason}`,
          path: '/app/profile/documents',
          email: { subject: 'A document was not accepted', text: 'HR did not accept a document you sent. Sign in to see why, and send another.' },
        });
      }
    },
    'document',
  ),

  route('get', '/documents/to-check', 'document.verify', async ({ tx, me, req }) => {
    const { search, range, toPage } = readList(req);
    const where: Prisma.DocumentWhereInput = {
      status: 'pending',
      replacedAt: null,
      AND: [
        { employee: await employeesFor(tx, me, 'document.verify') },
        me.isOwner || !me.employee ? {} : { employeeId: { not: me.employee.id } },
        search ? { employee: { legalName: { contains: search, mode: 'insensitive' } } } : {},
      ],
    };
    const documents = await tx.document.findMany({
      where,
      ...range,
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      include: { type: true, person: true, employee: true },
    });
    const items = documents.map((d): DocumentToCheck => ({
      id: d.id,
      name: d.type.name,
      employee: { id: d.employee.id, name: displayName(d.employee) },
      uploadedAt: d.createdAt.toISOString(),
      person: d.person?.name ?? null,
    }));
    return toPage(items, await tx.document.count({ where }));
  }),

  /** Who is missing what. */
  route('get', '/documents/incomplete', 'document.verify', async ({ tx, me, req }) => {
    const { search, range, toPage } = readList(req);
    const types = await requiredTypes(tx, me);
    const people = await tx.employee.findMany({
      where: {
        AND: [
          await employeesFor(tx, me, 'document.verify'),
          { status: { not: 'exited' } },
          search ? { legalName: { contains: search, mode: 'insensitive' } } : {},
        ],
      },
      orderBy: [{ legalName: 'asc' }, { id: 'asc' }],
      select: { id: true, legalName: true, preferredName: true, employmentType: true },
    });
    const done = await tx.document.findMany({ where: good(me.today), select: { employeeId: true, typeId: true } });
    const has = new Set(done.map((d) => `${d.employeeId}:${d.typeId}`));
    const incomplete = people.flatMap((e): IncompleteEmployee[] => {
      const required = types.filter((type) => needs(type, e.employmentType));
      const missing = required.filter((type) => !has.has(`${e.id}:${type.id}`)).map((type) => type.name);
      if (missing.length === 0) return [];
      const complete = Math.floor((100 * (required.length - missing.length)) / required.length);
      return [{ id: e.id, name: displayName(e), complete, missing }];
    });
    return toPage(incomplete.slice(range.skip, range.skip + range.take), incomplete.length);
  }),
];
