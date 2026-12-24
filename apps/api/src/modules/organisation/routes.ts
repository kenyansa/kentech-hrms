import {
  companyInput,
  type CompanySettings,
  departmentInput,
  type DepartmentView,
  documentTypeInput,
  type DocumentTypeView,
  holidayInput,
  type HolidayView,
  holidayYearInput,
  kenyanHolidays,
  namedInput,
  type Organisation,
  scheduleInput,
} from '@hrms/shared';
import { fromDate, toDate } from '../../lib/dates.ts';
import type { Tx } from '../../lib/db.ts';
import { ApiError, isUniqueViolation } from '../../lib/errors.ts';
import { type Context, route } from '../../lib/route.ts';
import { lockCompany } from '../people/job.ts';
import { departmentsWithin } from '../people/scope.ts';
import { recountLeave, settleLeave } from '../leave/service.ts';
import { requireAnOwner } from '../users/service.ts';

const uniqueName = (err: unknown) => {
  throw isUniqueViolation(err) ? new ApiError(409, 'name_taken', 'name') : err;
};

const named = { where: { archivedAt: null }, orderBy: { name: 'asc' }, select: { id: true, name: true } } as const;

async function departments(tx: Tx): Promise<DepartmentView[]> {
  const rows = await tx.department.findMany({ where: { archivedAt: null }, orderBy: { name: 'asc' } });
  const counts = await tx.employee.groupBy({
    by: ['departmentId'],
    where: { status: { not: 'exited' }, departmentId: { not: null } },
    _count: true,
  });
  const direct = new Map(counts.map((c) => [c.departmentId, c._count]));
  const total = (id: string): number =>
    rows.filter((d) => d.parentId === id).reduce((sum, d) => sum + total(d.id), direct.get(id) ?? 0);
  return rows.map(({ id, name, parentId, approvedHeadcount }) => {
    const headcount = total(id);
    return {
      id,
      name,
      parentId,
      approvedHeadcount,
      headcount,
      vacancies: approvedHeadcount === null ? null : Math.max(0, approvedHeadcount - headcount),
    };
  });
}

async function saveDepartment({ tx, me, id, req, audit }: Context) {
  const data = departmentInput.parse(req.body);
  await lockCompany({ tx, me });
  if (data.parentId) {
    const parent = await tx.department.findFirst({ where: { id: data.parentId, archivedAt: null } });
    if (!parent) throw new ApiError(404, 'not_found');
    if (id && (await departmentsWithin(tx, id)).includes(data.parentId)) {
      throw new ApiError(409, 'department_loop', 'parentId');
    }
  }
  const saved = await (
    id
      ? tx.department.update({ where: { id }, data })
      : tx.department.create({ data: { companyId: me.company.id, ...data } })
  ).catch(uniqueName);
  await audit({
    action: id ? 'organisation.department_changed' : 'organisation.department_added',
    entity: 'organisation',
    entityId: saved.id,
    after: data,
  });
}

/** Archives something that nobody uses now. History keeps its name. */
async function archive({ id, audit }: Context, kind: string, inUse: Promise<number>, save: (at: Date) => Promise<unknown>) {
  if ((await inUse) > 0) throw new ApiError(409, 'in_use');
  await save(new Date());
  await audit({ action: `organisation.${kind}_archived`, entity: 'organisation', entityId: id });
}

const current = { status: { not: 'exited' } } as const;

export const organisationRoutes = [
  /** The choices in forms and filters. Names of departments and branches are in the directory too. */
  route('get', '/organisation', 'signed-in', async ({ tx }): Promise<Organisation> => {
    const schedules = await tx.workSchedule.findMany({
      where: { archivedAt: null },
      orderBy: [{ isDefault: 'desc' }, { name: 'asc' }],
      select: { id: true, name: true, workDays: true, isDefault: true },
    });
    return {
      branches: await tx.branch.findMany(named),
      departments: await departments(tx),
      jobTitles: await tx.jobTitle.findMany(named),
      schedules,
    };
  }),

  route('get', '/company', 'company.settings', async ({ tx, me }): Promise<CompanySettings> => {
    const { name, timeZone, requireTwoFactor, suspendedCanSignIn, suspendedEarnsLeave } =
      await tx.company.findUniqueOrThrow({ where: { id: me.company.id } });
    return { name, timeZone, requireTwoFactor, suspendedCanSignIn, suspendedEarnsLeave };
  }),
  route('put', '/company', 'company.settings', async ({ tx, me, req, audit }) => {
    const data = companyInput.parse(req.body);
    const before = await tx.company.findUniqueOrThrow({ where: { id: me.company.id } });
    if (before.suspendedEarnsLeave !== data.suspendedEarnsLeave) {
      // Credits so far follow the old choice.
      const people = await tx.employee.findMany({ select: { id: true } });
      await settleLeave(
        tx,
        me,
        people.map((e) => e.id),
      );
    }
    await tx.company.update({ where: { id: me.company.id }, data });
    await requireAnOwner(tx, me.company.id);
    await audit({
      action: 'company.settings_changed',
      entity: 'company',
      entityId: me.company.id,
      before: Object.fromEntries(Object.keys(data).map((key) => [key, before[key as keyof typeof data]])),
      after: data,
    });
  }),

  route('post', '/branches', 'company.settings', async ({ tx, me, req, audit }) => {
    const data = namedInput.parse(req.body);
    const { id } = await tx.branch.create({ data: { companyId: me.company.id, ...data } }).catch(uniqueName);
    await audit({ action: 'organisation.branch_added', entity: 'organisation', entityId: id, after: data });
  }),
  route(
    'put',
    '/branches/:id',
    'company.settings',
    async ({ tx, id, req, audit }) => {
      const data = namedInput.parse(req.body);
      await tx.branch.update({ where: { id }, data }).catch(uniqueName);
      await audit({ action: 'organisation.branch_changed', entity: 'organisation', entityId: id, after: data });
    },
    'branch',
  ),
  route(
    'delete',
    '/branches/:id',
    'company.settings',
    (c) =>
      archive(c, 'branch', c.tx.employee.count({ where: { branchId: c.id, ...current } }), (archivedAt) =>
        c.tx.branch.update({ where: { id: c.id }, data: { archivedAt } }),
      ),
    'branch',
  ),

  route('post', '/job-titles', 'company.settings', async ({ tx, me, req, audit }) => {
    const data = namedInput.parse(req.body);
    const { id } = await tx.jobTitle.create({ data: { companyId: me.company.id, ...data } }).catch(uniqueName);
    await audit({ action: 'organisation.job_title_added', entity: 'organisation', entityId: id, after: data });
  }),
  route(
    'put',
    '/job-titles/:id',
    'company.settings',
    async ({ tx, id, req, audit }) => {
      const data = namedInput.parse(req.body);
      await tx.jobTitle.update({ where: { id }, data }).catch(uniqueName);
      await audit({ action: 'organisation.job_title_changed', entity: 'organisation', entityId: id, after: data });
    },
    'jobTitle',
  ),
  route(
    'delete',
    '/job-titles/:id',
    'company.settings',
    (c) =>
      archive(c, 'job_title', c.tx.employee.count({ where: { jobTitleId: c.id, ...current } }), (archivedAt) =>
        c.tx.jobTitle.update({ where: { id: c.id }, data: { archivedAt } }),
      ),
    'jobTitle',
  ),

  route('post', '/departments', 'company.settings', saveDepartment),
  route('put', '/departments/:id', 'company.settings', saveDepartment, 'department'),
  route(
    'delete',
    '/departments/:id',
    'company.settings',
    async (c) => {
      const people = c.tx.employee.count({ where: { departmentId: c.id, ...current } });
      const below = c.tx.department.count({ where: { parentId: c.id, archivedAt: null } });
      await archive(
        c,
        'department',
        Promise.all([people, below]).then(([a, b]) => a + b),
        (archivedAt) => c.tx.department.update({ where: { id: c.id }, data: { archivedAt } }),
      );
    },
    'department',
  ),

  route('post', '/schedules', 'company.settings', async ({ tx, me, req, audit }) => {
    const data = scheduleInput.parse(req.body);
    const { id } = await tx.workSchedule.create({ data: { companyId: me.company.id, ...data } }).catch(uniqueName);
    await audit({ action: 'organisation.schedule_added', entity: 'organisation', entityId: id, after: data });
  }),
  route(
    'put',
    '/schedules/:id',
    'company.settings',
    async ({ tx, id, req, audit }) => {
      const data = scheduleInput.parse(req.body);
      await tx.workSchedule.update({ where: { id }, data }).catch(uniqueName);
      await audit({ action: 'organisation.schedule_changed', entity: 'organisation', entityId: id, after: data });
    },
    'schedule',
  ),
  route(
    'delete',
    '/schedules/:id',
    'company.settings',
    (c) =>
      archive(
        c,
        'schedule',
        // The default covers everyone without a schedule of their own, so it always counts as used.
        Promise.all([
          c.tx.employee.count({ where: { workScheduleId: c.id, ...current } }),
          c.tx.workSchedule.count({ where: { id: c.id, isDefault: true } }),
        ]).then(([a, b]) => a + b),
        (archivedAt) => c.tx.workSchedule.update({ where: { id: c.id }, data: { archivedAt } }),
      ),
    'schedule',
  ),

  route('get', '/holidays', 'signed-in', async ({ tx }): Promise<HolidayView[]> => {
    const holidays = await tx.holiday.findMany({ orderBy: [{ date: 'asc' }, { name: 'asc' }] });
    return holidays.map(({ id, name, date, branchId }) => ({ id, name, date: fromDate(date), branchId }));
  }),
  route('post', '/holidays', 'company.settings', async (context) => {
    const { tx, me, req, audit } = context;
    const { date, ...rest } = holidayInput.parse(req.body);
    const { id } = await tx.holiday.create({ data: { companyId: me.company.id, date: toDate(date), ...rest } });
    await audit({ action: 'organisation.holiday_added', entity: 'organisation', entityId: id, after: { date, ...rest } });
    return { recounted: await recountLeave(context, [date]) };
  }),
  /** Adds Kenya's holidays for a year, leaving out days that already have one for everyone. */
  route('post', '/holidays/kenya', 'company.settings', async (context) => {
    const { tx, me, req, audit } = context;
    const { year } = holidayYearInput.parse(req.body);
    await lockCompany({ tx, me });
    const existing = await tx.holiday.findMany({
      where: { branchId: null, date: { gte: toDate(`${year}-01-01`), lte: toDate(`${year}-12-31`) } },
    });
    const taken = new Set(existing.map((h) => fromDate(h.date)));
    const added = kenyanHolidays(year).filter((h) => !taken.has(h.date));
    await tx.holiday.createMany({
      data: added.map(({ date, name }) => ({ companyId: me.company.id, name, date: toDate(date) })),
    });
    await audit({ action: 'organisation.holidays_added', entity: 'organisation', after: { year, added: added.length } });
    const recounted = await recountLeave(
      context,
      added.map((h) => h.date),
    );
    return { added: added.length, recounted };
  }),
  route(
    'delete',
    '/holidays/:id',
    'company.settings',
    async (context) => {
      const { tx, id, audit } = context;
      const { name, date } = await tx.holiday.delete({ where: { id } });
      await audit({
        action: 'organisation.holiday_removed',
        entity: 'organisation',
        entityId: id,
        before: { name, date: fromDate(date) },
      });
      return { recounted: await recountLeave(context, [fromDate(date)]) };
    },
    'holiday',
  ),

  route('get', '/document-types', 'signed-in', async ({ tx, me }): Promise<DocumentTypeView[]> => {
    return tx.documentType.findMany({
      where: { archivedAt: null, ...(me.grants['document.verify'] ? {} : { visibility: 'employee_and_hr' }) },
      orderBy: { name: 'asc' },
      select: { id: true, name: true, requiredFor: true, expires: true, visibility: true, aboutRelative: true },
    });
  }),
  route('post', '/document-types', 'company.settings', async ({ tx, me, req, audit }) => {
    const data = documentTypeInput.parse(req.body);
    const { id } = await tx.documentType.create({ data: { companyId: me.company.id, ...data } }).catch(uniqueName);
    await audit({ action: 'organisation.document_type_added', entity: 'organisation', entityId: id, after: data });
  }),
  route(
    'put',
    '/document-types/:id',
    'company.settings',
    async ({ tx, id, req, audit }) => {
      const data = documentTypeInput.parse(req.body);
      await tx.documentType.update({ where: { id }, data }).catch(uniqueName);
      await audit({ action: 'organisation.document_type_changed', entity: 'organisation', entityId: id, after: data });
    },
    'documentType',
  ),
  /** Documents already uploaded stay where they are. */
  route(
    'delete',
    '/document-types/:id',
    'company.settings',
    (c) =>
      archive(c, 'document_type', Promise.resolve(0), (archivedAt) =>
        c.tx.documentType.update({ where: { id: c.id }, data: { archivedAt } }),
      ),
    'documentType',
  ),
];
