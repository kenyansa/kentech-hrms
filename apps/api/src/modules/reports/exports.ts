import { cellText, LARGE_REPORT, type ReportDefinition, reportDefinition, type ReportFormat, todayIn } from '@hrms/shared';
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
  const storageKey = await keepFile(await makeFile(format, table, coverFor(me, name), definition.summary));
  return { where: { id }, data: { state: 'ready' as const, storageKey, rows: table.rows.length } };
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
  await tx.reportRun.update(await finishExport(run, me, table, definition));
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

const tell = (tx: Tx, run: { id: string; companyId: string; userId: string; name: string }, ready: boolean) =>
  notify(tx, run.companyId, [run.userId], {
    text: ready ? `Your report “${run.name}” is ready. It is kept for 7 days.` : `Your report “${run.name}” could not be made. Try a shorter period.`,
    path: '/app/reports/files',
    key: `export:${run.id}`,
    email: { subject: ready ? 'Your report is ready' : 'Your report could not be made' },
  });

/** Makes the reports that were too large to wait for. Each runs with what its owner may see now. */
export async function runExports() {
  for (const companyId of await companiesWithExports()) {
    const run = await takeOne(companyId);
    if (!run) continue;
    try {
      const definition = reportDefinition.parse(run.definition);
      const result = await withCompany(
        companyId,
        async (tx) => {
          const me = await currentFor(tx, run.userId);
          if (!me) throw new ApiError(403, 'forbidden');
          return { me, table: await runReport(tx, me, definition, { full: true }) };
        },
        { timeout: 5 * 60_000 },
      );
      const ready = await finishExport(run, result.me, result.table, definition);
      await withCompany(companyId, async (tx) => {
        await tx.reportRun.update(ready);
        await tell(tx, run, true);
      });
    } catch (err) {
      const again = run.attempts < TRIES && !(err instanceof ApiError);
      console.error(JSON.stringify({ level: 'error', job: 'export', id: run.id, attempts: run.attempts, error: safeError(err) }));
      await withCompany(companyId, async (tx) => {
        const data = again ? { runAt: new Date(Date.now() + run.attempts * 60_000) } : { state: 'failed' as const };
        await tx.reportRun.update({ where: { id: run.id }, data });
        if (!again) await tell(tx, run, false);
      });
    }
  }
}
