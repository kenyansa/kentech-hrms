import {
  contactInput,
  dateOnly,
  type DirectoryEntry,
  EMPLOYEE_STATUSES,
  employeeDetailsInput,
  type EmployeeRow,
  type EmployeeView,
  EMPLOYMENT_TYPES,
  holds,
  jobChangeInput,
  type JobHistoryEntry,
  type JobOnDate,
  loginInput,
  newEmployeeInput,
  type OrgChartNode,
  type PersonRef,
  revealInput,
  sensitiveInput,
  statusChangeInput,
} from '@hrms/shared';
import { z } from 'zod';
import type { Prisma } from '../../generated/prisma/client.ts';
import { fromDate, fromDateOrNull, toDate, toDateOrNull } from '../../lib/dates.ts';
import { ApiError, isUniqueViolation } from '../../lib/errors.ts';
import { FileReply, saveUpload } from '../../lib/files.ts';
import { readList } from '../../lib/list.ts';
import { type Context, route } from '../../lib/route.ts';
import { settleLeave } from '../leave/service.ts';
import { inviteUser } from '../users/service.ts';
import { maskedSensitive, readSensitive, saveDetails } from './details.ts';
import { familyRoutes } from './family.ts';
import { changeJob, changeStatus, checkPlaces, displayName, firstEntries, JOB_FIELDS, jobsOn, nameJobValues } from './job.ts';
import { departmentsWithin, employeesFor } from './scope.ts';

const places = {
  branch: { select: { id: true, name: true } },
  department: { select: { id: true, name: true } },
  jobTitle: { select: { id: true, name: true } },
} as const;

const contains = (search: string) => ({ contains: search, mode: 'insensitive' }) as const;

const matchesPlace = (search: string): Prisma.EmployeeWhereInput[] => [
  { jobTitle: { name: contains(search) } },
  { department: { name: contains(search) } },
  { branch: { name: contains(search) } },
];

/** For people who may read the record. */
const matches = (search: string): Prisma.EmployeeWhereInput =>
  search
    ? {
        OR: [
          { legalName: contains(search) },
          { preferredName: contains(search) },
          { staffNumber: contains(search) },
          ...matchesPlace(search),
        ],
      }
    : {};

/** For the directory: only what it shows, so searching cannot reveal a legal name or staff number. */
const matchesPublic = (search: string): Prisma.EmployeeWhereInput =>
  search
    ? {
        OR: [
          { preferredName: contains(search) },
          { preferredName: null, legalName: contains(search) },
          ...matchesPlace(search),
        ],
      }
    : {};

const byName = [{ legalName: 'asc' }, { id: 'asc' }] satisfies Prisma.EmployeeOrderByWithRelationInput[];

const listFilters = z.object({
  branchId: z.uuid().optional(),
  departmentId: z.uuid().optional(),
  status: z.enum(EMPLOYEE_STATUSES).optional(),
  employmentType: z.enum(EMPLOYMENT_TYPES).optional(),
});

const uniqueOr = (err: unknown) => {
  throw isUniqueViolation(err) ? new ApiError(409, 'staff_number_taken', 'staffNumber') : err;
};

/** HR edits others. Their own details go through the same approval as everyone's. */
function refuseSelf({ me, id }: Context) {
  if (me.employee?.id === id && !me.isOwner) throw new ApiError(409, 'not_yourself');
}

async function employeeRole({ tx }: Context) {
  const role = await tx.role.findFirstOrThrow({ where: { builtIn: 'employee' } });
  return [role.id];
}

export const peopleRoutes = [
  /** What everyone may know about their colleagues. */
  route('get', '/directory', 'signed-in', async ({ tx, req }) => {
    const { search, range, toPage } = readList(req);
    const { branchId, departmentId } = listFilters.parse(req.query);
    const where: Prisma.EmployeeWhereInput = {
      AND: [
        { status: { not: 'exited' }, branchId },
        departmentId ? { departmentId: { in: await departmentsWithin(tx, departmentId) } } : {},
        matchesPublic(search),
      ],
    };
    const people = await tx.employee.findMany({ where, ...range, orderBy: byName, include: places });
    const items = people.map((e): DirectoryEntry => ({
      id: e.id,
      name: displayName(e),
      jobTitle: e.jobTitle?.name ?? null,
      department: e.department?.name ?? null,
      branch: e.branch?.name ?? null,
      workEmail: e.workEmail,
      workPhone: e.workPhone,
      hasPhoto: e.photoFileId !== null,
    }));
    return toPage(items, await tx.employee.count({ where }));
  }),

  /** Every name, for choosing a person. */
  route('get', '/directory/names', 'signed-in', async ({ tx }): Promise<PersonRef[]> => {
    const people = await tx.employee.findMany({ where: { status: { not: 'exited' } }, orderBy: byName });
    return people.map((e) => ({ id: e.id, name: displayName(e) }));
  }),

  /** Users who have no employee record yet. */
  route('get', '/unlinked-users', 'user.invite', ({ tx }) =>
    tx.user.findMany({
      where: { employee: null, disabledAt: null },
      orderBy: { name: 'asc' },
      select: { id: true, name: true, email: true },
    }),
  ),

  /** One level of the chart: the people under someone, or those with no manager. */
  route('get', '/org-chart', 'signed-in', async ({ tx, req }): Promise<OrgChartNode[]> => {
    const { under } = z.object({ under: z.uuid().optional() }).parse(req.query);
    const people = await tx.employee.findMany({
      where: { managerId: under ?? null, status: { not: 'exited' } },
      orderBy: byName,
      include: { ...places, _count: { select: { reports: { where: { status: { not: 'exited' } } } } } },
    });
    return people.map((e) => ({
      id: e.id,
      name: displayName(e),
      jobTitle: e.jobTitle?.name ?? null,
      department: e.department?.name ?? null,
      hasPhoto: e.photoFileId !== null,
      reports: e._count.reports,
    }));
  }),

  route('get', '/employees', 'employee.read', async ({ tx, me, req }) => {
    const { search, range, toPage } = readList(req);
    const { departmentId, status, ...filters } = listFilters.parse(req.query);
    const where: Prisma.EmployeeWhereInput = {
      AND: [
        await employeesFor(tx, me, 'employee.read'),
        filters,
        // People who left appear only when asked for.
        { status: status ?? { not: 'exited' } },
        departmentId ? { departmentId: { in: await departmentsWithin(tx, departmentId) } } : {},
        matches(search),
      ],
    };
    const people = await tx.employee.findMany({ where, ...range, orderBy: byName, include: places });
    const items = people.map((e): EmployeeRow => ({
      id: e.id,
      name: displayName(e),
      staffNumber: e.staffNumber,
      status: e.status,
      employmentType: e.employmentType,
      jobTitle: e.jobTitle?.name ?? null,
      department: e.department?.name ?? null,
      branch: e.branch?.name ?? null,
      startDate: fromDate(e.startDate),
    }));
    return toPage(items, await tx.employee.count({ where }));
  }),

  route('post', '/employees', 'employee.write', async (context) => {
    const { tx, me, req, audit } = context;
    const { invite, ...input } = newEmployeeInput.parse(req.body);
    await checkPlaces(tx, input);
    if (invite && !holds(me.grants, 'user.invite')) throw new ApiError(403, 'forbidden');
    const user = invite
      ? await inviteUser(context, { name: input.legalName, email: input.workEmail!, roleIds: await employeeRole(context) })
      : null;
    const employee = await tx.employee
      .create({
        data: {
          ...input,
          companyId: me.company.id,
          userId: user?.id,
          status: invite ? 'invited' : input.probationEnd && input.probationEnd >= me.today ? 'probation' : 'active',
          startDate: toDate(input.startDate),
          leaveOpenFrom: toDate(input.startDate),
          probationEnd: toDateOrNull(input.probationEnd),
        },
      })
      .catch(uniqueOr);
    await tx.jobHistory.createMany({ data: firstEntries(employee, me.id) });
    await audit({
      action: 'employee.added',
      entity: 'employee',
      entityId: employee.id,
      after: { name: employee.legalName, staffNumber: employee.staffNumber },
    });
    return { id: employee.id };
  }),

  route(
    'get',
    '/employees/:id',
    'employee.read',
    async ({ tx, me, id }): Promise<EmployeeView> => {
      const e = await tx.employee.findUniqueOrThrow({
        where: { id },
        include: {
          ...places,
          manager: { select: { id: true, legalName: true, preferredName: true } },
          _count: { select: { reports: { where: { status: { not: 'exited' } } } } },
        },
      });
      const within = async (permission: 'employee.write' | 'employee.read_sensitive') =>
        (await tx.employee.count({ where: { AND: [{ id }, await employeesFor(tx, me, permission)] } })) > 0;
      const isMe = me.employee?.id === id;
      const canEdit = (await within('employee.write')) && (!isMe || me.isOwner);
      const seesLeaving = holds(me.grants, 'employee.write');
      return {
        id,
        name: displayName(e),
        isMe,
        canEdit,
        userId: e.userId,
        staffNumber: e.staffNumber,
        legalName: e.legalName,
        preferredName: e.preferredName,
        dateOfBirth: fromDateOrNull(e.dateOfBirth),
        sex: e.sex,
        nationality: e.nationality,
        hasPhoto: e.photoFileId !== null,
        workEmail: e.workEmail,
        workPhone: e.workPhone,
        personalEmail: e.personalEmail,
        phone: e.phone,
        address: e.address,
        sensitive: (await within('employee.read_sensitive')) ? maskedSensitive(e) : null,
        status: e.status,
        branch: e.branch,
        department: e.department,
        jobTitle: e.jobTitle,
        manager: e.manager && { id: e.manager.id, name: displayName(e.manager) },
        workScheduleId: e.workScheduleId,
        employmentType: e.employmentType,
        startDate: fromDate(e.startDate),
        probationEnd: fromDateOrNull(e.probationEnd),
        contractEnd: fromDateOrNull(e.contractEnd),
        leavingReason: seesLeaving ? e.leavingReason : null,
        noticeDate: fromDateOrNull(e.noticeDate),
        lastDay: fromDateOrNull(e.lastDay),
        leavingNotes: seesLeaving ? e.leavingNotes : null,
        reports: e._count.reports,
      };
    },
    'employee',
  ),

  route(
    'put',
    '/employees/:id',
    'employee.write',
    async (context) => {
      const { tx, me, id, req, audit } = context;
      refuseSelf(context);
      const { legalName, preferredName, dateOfBirth, sex, nationality, probationEnd, contractEnd, ...rest } =
        employeeDetailsInput.parse(req.body);
      const changed = await saveDetails(context, id, { legalName, preferredName, dateOfBirth, sex, nationality });
      const before = await tx.employee.findUniqueOrThrow({ where: { id } });
      const data = {
        ...rest,
        probationEnd: probationEnd === undefined ? undefined : toDateOrNull(probationEnd),
        contractEnd: contractEnd === undefined ? undefined : toDateOrNull(contractEnd),
      };
      const text = (value: unknown) => (value instanceof Date ? fromDate(value) : value);
      for (const [field, value] of Object.entries(data)) {
        if (value !== undefined && text(value) !== text(before[field as keyof typeof before])) changed.push(field);
      }
      if (changed.length === 0) throw new ApiError(409, 'nothing_changed');
      // What they earned so far was under the policy for their old kind of employment.
      if (changed.includes('employmentType')) await settleLeave(tx, me, [id]);
      await tx.employee.update({ where: { id }, data }).catch(uniqueOr);
      await audit({ action: 'employee.details_changed', entity: 'employee', entityId: id, after: { changed } });
    },
    'employee',
  ),

  route(
    'put',
    '/employees/:id/sensitive',
    'employee.write',
    async (context) => {
      const { id, req, audit } = context;
      refuseSelf(context);
      const changed = await saveDetails(context, id, sensitiveInput.parse(req.body));
      if (changed.length === 0) throw new ApiError(409, 'nothing_changed');
      await audit({ action: 'employee.sensitive_changed', entity: 'employee', entityId: id, after: { changed } });
    },
    'employee',
  ),

  /** Shows one full value, and records who looked. */
  route(
    'post',
    '/employees/:id/reveal',
    'employee.read_sensitive',
    async ({ tx, id, req, audit }) => {
      const { field } = revealInput.parse(req.body);
      const employee = await tx.employee.findUniqueOrThrow({ where: { id } });
      await audit({ action: 'employee.sensitive_viewed', entity: 'employee', entityId: id, after: { field } });
      return { value: readSensitive(employee, field) };
    },
    'employee',
  ),

  /** Links an existing user, or invites the person at their work email. */
  route(
    'post',
    '/employees/:id/login',
    'employee.write',
    async (context) => {
      const { tx, me, id, req, audit } = context;
      if (!holds(me.grants, 'user.invite')) throw new ApiError(403, 'forbidden');
      const { userId } = loginInput.parse(req.body);
      const employee = await tx.employee.findUniqueOrThrow({ where: { id } });
      if (employee.userId) throw new ApiError(409, 'has_login');
      if (employee.status === 'exited') throw new ApiError(409, 'wrong_status');
      if (!userId && !employee.workEmail) throw new ApiError(409, 'needs_work_email');
      const linked = userId
        ? await tx.user.findFirst({ where: { id: userId, employee: null } })
        : await inviteUser(context, {
            name: displayName(employee),
            email: employee.workEmail!,
            roleIds: await employeeRole(context),
          });
      if (!linked) throw new ApiError(404, 'not_found');
      await tx.employee.update({ where: { id }, data: { userId: linked.id } });
      await audit({ action: 'employee.login_added', entity: 'employee', entityId: id, after: { email: linked.email } });
    },
    'employee',
  ),

  route(
    'post',
    '/employees/:id/job',
    'employee.write',
    (context) => changeJob(context, jobChangeInput.parse(context.req.body)),
    'employee',
  ),
  route(
    'post',
    '/employees/:id/status',
    'employee.write',
    (context) => changeStatus(context, statusChangeInput.parse(context.req.body)),
    'employee',
  ),

  route(
    'get',
    '/employees/:id/history',
    'employee.read',
    async ({ tx, id }): Promise<JobHistoryEntry[]> => {
      const entries = await tx.jobHistory.findMany({
        where: { employeeId: id },
        orderBy: [{ effectiveDate: 'desc' }, { createdAt: 'desc' }, { field: 'asc' }],
        include: { changedBy: { select: { name: true } } },
      });
      const name = await nameJobValues(
        tx,
        entries.flatMap((e) => [e.oldValue, e.newValue].map((value) => ({ field: e.field, value }))),
      );
      return entries.map((e) => ({
        id: e.id,
        field: e.field,
        effectiveDate: fromDate(e.effectiveDate),
        from: name(e.field, e.oldValue),
        to: name(e.field, e.newValue),
        reason: e.reason,
        changedBy: e.changedBy?.name ?? null,
        changedAt: e.createdAt.toISOString(),
      }));
    },
    'employee',
  ),

  /** Their job on one date, whatever has changed since. Null before they started. */
  route(
    'get',
    '/employees/:id/job',
    'employee.read',
    async ({ tx, id, req }): Promise<{ job: JobOnDate | null }> => {
      const { on } = z.object({ on: dateOnly }).parse(req.query);
      const job = (await jobsOn(tx, on, [id])).get(id);
      if (!job) return { job: null };
      const name = await nameJobValues(
        tx,
        JOB_FIELDS.map((field) => ({ field, value: job[field] })),
      );
      return { job: Object.fromEntries(JOB_FIELDS.map((field) => [field, name(field, job[field])])) as JobOnDate };
    },
    'employee',
  ),

  /** Contact details that people keep up to date themselves. */
  route('put', '/me/contact', 'signed-in', async ({ tx, me, req, audit }) => {
    if (!me.employee) throw new ApiError(409, 'no_employee_record');
    const data = contactInput.parse(req.body);
    await tx.employee.update({ where: { id: me.employee.id }, data });
    await audit({ action: 'employee.contact_details_changed', entity: 'employee', entityId: me.employee.id });
  }),

  route(
    'post',
    '/employees/:id/photo',
    'signed-in',
    async (context) => {
      const { tx, id, audit } = context;
      const file = await saveUpload(context, 'photo', ['image/jpeg', 'image/png']);
      await tx.employee.update({ where: { id }, data: { photoFileId: file.id } });
      await audit({ action: 'employee.photo_changed', entity: 'employee', entityId: id });
    },
    'editableEmployee',
    true,
  ),
  /** Photos are in the directory, so every colleague can see them. */
  route(
    'get',
    '/employees/:id/photo',
    'signed-in',
    async ({ tx, id }) => {
      const { photo } = await tx.employee.findUniqueOrThrow({ where: { id }, include: { photo: true } });
      if (!photo) throw new ApiError(404, 'not_found');
      return new FileReply(photo);
    },
    'employee',
  ),

  ...familyRoutes,
];
