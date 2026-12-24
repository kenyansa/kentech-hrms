import { type ReportDefinition, reportDefinition, type ReportSource } from '@hrms/shared';
import type { Tx } from '../../lib/db.ts';
import { ApiError } from '../../lib/errors.ts';
import { savedReportsFor } from '../../lib/resources.ts';
import type { Current } from '../auth/session.ts';
import { STANDARD_REPORTS } from './standard.ts';

/** Finds the report someone chose, with what they changed on screen. */
export async function resolve(
  tx: Tx,
  me: Current,
  { report, period, filters }: ReportSource,
): Promise<{ name: string; definition: ReportDefinition }> {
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
