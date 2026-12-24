import {
  type BuilderSetup,
  type Page,
  type ReportDefinition,
  reportDefinition,
  type ReportExport,
  reportExportInput,
  type ReportLibrary,
  type ReportResult,
  reportRunInput,
  type ReportSource,
  savedReportInput,
} from '@hrms/shared';
import { ApiError, isUniqueViolation } from '../../lib/errors.ts';
import { FileReply } from '../../lib/files.ts';
import { readList } from '../../lib/list.ts';
import { savedReportsFor } from '../../lib/resources.ts';
import { type Context, route } from '../../lib/route.ts';
import { checkDefinition, datasetsFor, mayRun, mayUse, runReport } from './engine.ts';
import { startExport } from './exports.ts';
import { FILE_KIND } from './files.ts';
import { STANDARD_REPORTS } from './standard.ts';

/** Finds the report someone chose, with what they changed on screen. */
async function resolve({ tx, me }: Context, { report, period, filters }: ReportSource): Promise<{ name: string; definition: ReportDefinition }> {
  const change = (definition: ReportDefinition): ReportDefinition => ({
    ...definition,
    period: period ?? definition.period,
    filters: { ...definition.filters, ...filters },
  });
  if (report.kind === 'custom') {
    // Choosing your own fields is a permission of its own.
    if (!me.grants['report.build']) throw new ApiError(403, 'forbidden');
    return { name: report.name || 'Preview', definition: change(report.definition) };
  }
  if (report.kind === 'standard') {
    const standard = STANDARD_REPORTS.find((r) => r.key === report.key);
    if (!standard) throw new ApiError(404, 'not_found');
    return { name: standard.name, definition: change(standard.definition) };
  }
  const saved = await tx.savedReport.findFirst({ where: { id: report.id, ...savedReportsFor(me) } });
  if (!saved) throw new ApiError(404, 'not_found');
  return { name: saved.name, definition: change(reportDefinition.parse(saved.definition)) };
}

async function setShares({ tx, me }: Context, reportId: string, roleIds: string[]) {
  const roles = await tx.role.count({ where: { id: { in: roleIds } } });
  if (roles !== new Set(roleIds).size) throw new ApiError(404, 'not_found');
  await tx.reportShare.deleteMany({ where: { reportId } });
  await tx.reportShare.createMany({ data: roleIds.map((roleId) => ({ companyId: me.company.id, reportId, roleId })) });
}

/** Someone can only save what they could run, so that a shared report is never a surprise. */
function readSaved({ me, req }: Context) {
  const input = savedReportInput.parse(req.body);
  checkDefinition(input.definition);
  if (!mayUse(me, input.definition.dataset)) throw new ApiError(403, 'forbidden');
  return input;
}
const nameTaken = (err: unknown) => {
  throw isUniqueViolation(err) ? new ApiError(409, 'name_taken', 'name') : err;
};

export const reportRoutes = [
  route('get', '/reports', 'report.run', async ({ tx, me }): Promise<ReportLibrary> => {
    const saved = await tx.savedReport.findMany({
      where: savedReportsFor(me),
      include: { owner: { select: { name: true } }, shares: true },
      orderBy: { name: 'asc' },
    });
    return {
      standard: STANDARD_REPORTS.filter((r) => mayRun(me, r.definition)).map(({ key, group, name, about }) => ({ key, group, name, about })),
      saved: saved.map(({ id, name, owner, ownerId, shares, definition }) => {
        const saved = reportDefinition.parse(definition);
        const isMine = ownerId === me.id;
        return { id, name, owner: owner.name, isMine, roleIds: isMine ? shares.map((s) => s.roleId) : [], dataset: mayRun(me, saved) ? saved.dataset : null };
      }),
    };
  }),
  /** What a report can be made from. */
  route('get', '/reports/fields', 'report.build', async ({ tx, me }): Promise<BuilderSetup> => ({
    datasets: datasetsFor(me),
    roles: await tx.role.findMany({ select: { id: true, name: true }, orderBy: { createdAt: 'asc' } }),
  })),

  /** Changes nothing, but a definition is too long for an address. */
  route('post', '/reports/run', 'report.run', async (context): Promise<ReportResult> => {
    const { tx, me, req } = context;
    const { page, pageSize, ...source } = reportRunInput.parse(req.body);
    const { name, definition } = await resolve(context, source);
    const table = await runReport(tx, me, definition, { full: false });
    return {
      name,
      definition,
      columns: table.columns,
      rows: definition.summary ? [] : table.rows.slice((page - 1) * pageSize, page * pageSize),
      groups: table.groups,
      totals: table.totals,
      total: table.rows.length,
      page,
      pageSize,
      notes: table.notes,
      hidden: table.hidden,
      currency: me.company.currency,
    };
  }),

  route('post', '/reports/exports', 'report.run', async (context): Promise<Pick<ReportExport, 'id' | 'state'>> => {
    const { format, ...source } = reportExportInput.parse(context.req.body);
    const { name, definition } = await resolve(context, source);
    return startExport(context, name, definition, format);
  }),
  route('get', '/reports/exports', 'report.run', async ({ tx, me, req }): Promise<Page<ReportExport>> => {
    const { range, toPage } = readList(req);
    const where = { userId: me.id };
    const runs = await tx.reportRun.findMany({ where, ...range, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }] });
    return toPage(
      runs.map(({ id, name, format, state, rows, storageKey, createdAt }) => ({
        id,
        name,
        format,
        state: state === 'ready' && !storageKey ? 'deleted' : state,
        rows,
        createdAt: createdAt.toISOString(),
      })),
      await tx.reportRun.count({ where }),
    );
  }),
  route(
    'get',
    '/reports/exports/:id/file',
    'report.run',
    async ({ tx, me, id }) => {
      const { name, format, storageKey, createdAt } = await tx.reportRun.findUniqueOrThrow({ where: { id } });
      if (!storageKey) throw new ApiError(404, 'not_found');
      const { type } = FILE_KIND[format];
      const day = new Intl.DateTimeFormat('sv-SE', { timeZone: me.company.timeZone }).format(createdAt);
      return new FileReply({ storageKey, type, name: `${name} ${day}.${format}` }, true);
    },
    'reportExport',
  ),

  route('post', '/reports/saved', 'report.build', async (context) => {
    const { tx, me, audit } = context;
    const { name, definition, roleIds } = readSaved(context);
    const { id } = await tx.savedReport
      .create({ data: { companyId: me.company.id, ownerId: me.id, name, definition } })
      .catch(nameTaken);
    await setShares(context, id, roleIds);
    await audit({ action: 'report.saved', entity: 'report', entityId: id, after: { name, roleIds } });
    return { id };
  }),
  /** For changing it in the builder. */
  route(
    'get',
    '/reports/saved/:id',
    'report.build',
    async ({ tx, id }) => {
      const { name, definition, shares } = await tx.savedReport.findUniqueOrThrow({ where: { id }, include: { shares: true } });
      return { name, definition: reportDefinition.parse(definition), roleIds: shares.map((s) => s.roleId) };
    },
    'mySavedReport',
  ),
  route(
    'put',
    '/reports/saved/:id',
    'report.build',
    async (context) => {
      const { tx, id, audit } = context;
      const { name, definition, roleIds } = readSaved(context);
      await tx.savedReport.update({ where: { id }, data: { name, definition } }).catch(nameTaken);
      await setShares(context, id, roleIds);
      await audit({ action: 'report.changed', entity: 'report', entityId: id, after: { name, roleIds } });
    },
    'mySavedReport',
  ),
  route(
    'delete',
    '/reports/saved/:id',
    'report.build',
    async ({ tx, id, audit }) => {
      const { name } = await tx.savedReport.delete({ where: { id } });
      await audit({ action: 'report.deleted', entity: 'report', entityId: id, before: { name } });
    },
    'mySavedReport',
  ),
];
