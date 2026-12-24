import { cellText, LARGE_REPORT, type ReportDefinition, reportDefinition, type ReportFormat, todayIn } from '@hrms/shared';
import { recordChange } from '../../lib/audit.ts';
import { companiesWithExports, type Tx, withCompany } from '../../lib/db.ts';
import { ApiError, safeError } from '../../lib/errors.ts';
import { keepFile } from '../../lib/files.ts';
import type { Context } from '../../lib/route.ts';
import { type Current, currentFor } from '../auth/session.ts';
import { notify } from '../notifications/notify.ts';
import { runReport, type Table } from './engine.ts';
import { makeFile } from './files.ts';

export function coverFor(me: Current, name: string, now = new Date()) {
  const clock = new Intl.DateTimeFormat('en-GB', { timeZone: me.company.timeZone, hour: '2-digit', minute: '2-digit' });
  const at = cellText(`${todayIn(me.company.timeZone, now)} ${clock.format(now)}`, 'time');
  return { name, company: me.company.name, currency: me.company.currency, by: me.name, at };
}

/** Makes the file and says it is ready. Not inside a transaction, because a large file takes a while. */
async function finishExport(
  { id, format, name }: { id: string; format: ReportFormat; name: string },
  me: Current,
  table: Table,
  definition: ReportDefinition,
) {
  const body = await makeFile(format, table, coverFor(me, name), definition.summary);
  const storageKey = await keepFile(body);
  return {
    // Mail servers refuse large files.
    attach: table.attachable && body.length <= 5_000_000,
    ready: { where: { id }, data: { state: 'ready' as const, storageKey, rows: table.rows.length } },
  };
}

/** Makes a file now, or leaves a large one to the worker. Either way it is logged. */
export async function startExport({ tx, me, audit }: Context, name: string, definition: ReportDefinition, format: ReportFormat) {
  const table = await runReport(tx, me, definition, { full: true });
  const rows = table.rows.length;
  const large = !definition.summary && rows > LARGE_REPORT;
  if (large && format === 'pdf') throw new ApiError(409, 'pdf_too_long');
  const run = await tx.reportRun.create({ data: { companyId: me.company.id, userId: me.id, name, definition, format, rows } });
  await audit({
    action: 'report.exported',
    entity: 'report',
    entityId: run.id,
    after: { name, format, rows, dataset: definition.dataset, privateDetails: table.secret },
  });
  if (large) return { id: run.id, state: 'waiting' as const };
  await tx.reportRun.update((await finishExport(run, me, table, definition)).ready);
  return { id: run.id, state: 'ready' as const };
}

const TRIES = 3;
/** Another worker may take an export again after this, if the one making it has stopped. */
const HOLD = 10 * 60_000;

const takeOne = (companyId: string) =>
  withCompany(companyId, async (tx) => {
    const [due] = await tx.$queryRaw<{ id: string }[]>`
      SELECT id::text FROM report_run WHERE state = 'waiting' AND run_at <= now()
      ORDER BY run_at LIMIT 1 FOR UPDATE SKIP LOCKED`;
    if (!due) return null;
    return tx.reportRun.update({ where: { id: due.id }, data: { runAt: new Date(Date.now() + HOLD), attempts: { increment: 1 } } });
  });

type Run = NonNullable<Awaited<ReturnType<typeof takeOne>>>;

const tellReady = (tx: Tx, run: Run, attach: boolean) =>
  run.scheduleId
    ? notify(tx, run.companyId, [run.userId], {
        text: `“${run.name}” is ready. It is kept for 7 days.`,
        path: '/app/reports/files',
        key: `export:${run.id}`,
        email: {
          subject: run.name,
          text: attach
            ? 'Your report is attached. It holds what you may see, so take care who you send it to. You can also open it here for 7 days:'
            : 'Your report is ready. It is not attached, because it is large or holds private details. Sign in to open it, within 7 days:',
          attachmentId: attach ? run.id : undefined,
        },
      })
    : notify(tx, run.companyId, [run.userId], {
        text: `Your report “${run.name}” is ready. It is kept for 7 days.`,
        path: '/app/reports/files',
        key: `export:${run.id}`,
        email: { subject: 'Your report is ready' },
      });

async function tellFailed(tx: Tx, run: Run) {
  // Whoever set up the schedule can put it right. The recipient cannot.
  const schedule = run.scheduleId && (await tx.reportSchedule.findUnique({ where: { id: run.scheduleId } }));
  const { name: to } = await tx.user.findUniqueOrThrow({ where: { id: run.userId } });
  await notify(tx, run.companyId, [schedule ? schedule.ownerId : run.userId], {
    text: schedule
      ? `“${run.name}” could not be made for ${to}. Try Excel, or a shorter period.`
      : `Your report “${run.name}” could not be made. Try a shorter period.`,
    path: schedule ? '/app/reports/schedules' : '/app/reports/files',
    key: `export:${run.id}`,
    email: { subject: schedule ? 'A scheduled report could not be made' : 'Your report could not be made' },
  });
}

/** One company with many reports cannot keep the others waiting. */
const AT_ONCE = 20;

/** Makes scheduled reports, and those too large to wait for. Each holds what its reader may see now. */
export async function runExports() {
  for (const companyId of await companiesWithExports()) {
    for (let i = 0; i < AT_ONCE; i++) {
      const run = await takeOne(companyId);
      if (!run) break;
      await makeOne(companyId, run);
    }
  }
}

async function makeOne(companyId: string, run: Run) {
  try {
    const definition = reportDefinition.parse(run.definition);
    const result = await withCompany(
      companyId,
      async (tx) => {
        const me = await currentFor(tx, run.userId);
        if (!me) throw new ApiError(403, 'forbidden');
        const table = await runReport(tx, me, definition, { full: true });
        if (run.format === 'pdf' && !definition.summary && table.rows.length > LARGE_REPORT) throw new ApiError(409, 'pdf_too_long');
        return { me, table };
      },
      { timeout: 5 * 60_000 },
    );
    const { ready, attach } = await finishExport(run, result.me, result.table, definition);
    await withCompany(companyId, async (tx) => {
      await tx.reportRun.update(ready);
      await tellReady(tx, run, attach);
      if (!run.scheduleId) return;
      const { name, format, id: entityId, userId } = run;
      const after = { name, format, rows: result.table.rows.length, dataset: definition.dataset, to: userId, attached: attach, privateDetails: result.table.secret };
      await recordChange(tx, { companyId, actorId: null }, { action: 'report.sent', entity: 'report', entityId, after });
    });
  } catch (err) {
    const again = run.attempts < TRIES && !(err instanceof ApiError);
    console.error(JSON.stringify({ level: 'error', job: 'export', id: run.id, attempts: run.attempts, error: safeError(err) }));
    await withCompany(companyId, async (tx) => {
      const data = again ? { runAt: new Date(Date.now() + run.attempts * 60_000) } : { state: 'failed' as const };
      await tx.reportRun.update({ where: { id: run.id }, data });
      if (!again) await tellFailed(tx, run);
    });
  }
}
