import { cellText, type FieldType, type ReportResult } from '@hrms/shared';
import { Fragment } from 'react';
import { Button } from '../../components/button.tsx';
import { cn } from '../../lib/cn.ts';

const isNumber = (type: FieldType) => type === 'money' || type === 'days' || type === 'number' || type === 'percent';
const cellStyle = (type: FieldType) => cn('px-4 py-2.5 align-top', isNumber(type) && 'text-right whitespace-nowrap tabular-nums', (type === 'date' || type === 'time') && 'whitespace-nowrap');

/** A page of a report, with the totals of the whole of it. */
export function ReportTable({ report: r, onPage }: { report: ReportResult; onPage?: (page: number) => void }) {
  const { summary } = r.definition;
  const shown = r.columns.map((_, i) => i).filter((i) => !summary || r.totals[i] !== null);
  const pages = Math.max(1, Math.ceil(r.total / r.pageSize));
  const hasTotals = r.totals.some((cell) => cell !== null);
  const firstTotal = shown.findIndex((i) => r.totals[i] !== null);
  /** Totals line up under their columns. The words before them take the empty ones. */
  const totalCells = (totals: ReportResult['totals'], label: string) => (
    <>
      {(summary || firstTotal !== 0) && (
        <th scope="row" colSpan={summary ? 1 : firstTotal === -1 ? shown.length : firstTotal} className="px-4 py-2.5 text-left font-semibold">
          {label}
        </th>
      )}
      {(summary ? shown : firstTotal === -1 ? [] : shown.slice(firstTotal)).map((i) => (
        <td key={i} className={cn(cellStyle(r.columns[i]!.type), 'font-semibold')}>
          {cellText(totals[i]!, r.columns[i]!.type)}
        </td>
      ))}
    </>
  );
  if (r.total === 0) {
    return <p className="rounded-xl border border-dashed border-line py-12 text-center text-sm text-muted">Nothing matches this report.</p>;
  }
  return (
    <div className="space-y-4">
      <div role="region" aria-label={r.name} tabIndex={0} className="relative overflow-x-auto rounded-xl border border-line bg-white">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-line text-muted">
            <tr>
              {summary && (
                <th scope="col" className="px-4 py-3 font-medium">
                  Group
                </th>
              )}
              {shown.map((i) => {
                const { key, label, type } = r.columns[i]!;
                return (
                  <th key={key} scope="col" className={cn('px-4 py-3 font-medium whitespace-nowrap', isNumber(type) && 'text-right')}>
                    {label}
                    {type === 'money' && ` (${r.currency})`}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {summary
              ? r.groups.map((group, n) => <tr key={n}>{totalCells(group.totals, group.name)}</tr>)
              : r.rows.map((row, n) => (
                  <Fragment key={n}>
                    {row.group !== null && row.group !== r.rows[n - 1]?.group && (
                      <tr className="bg-page">{totalCells(r.groups[row.group]!.totals, `${r.groups[row.group]!.name} (${r.groups[row.group]!.count})`)}</tr>
                    )}
                    <tr>
                      {row.cells.map((cell, i) => (
                        <td key={i} className={cellStyle(r.columns[i]!.type)}>
                          {cellText(cell, r.columns[i]!.type)}
                        </td>
                      ))}
                    </tr>
                  </Fragment>
                ))}
          </tbody>
          {hasTotals && (
            <tfoot className="border-t-2 border-ink">
              <tr>{totalCells(r.totals, 'Total')}</tr>
            </tfoot>
          )}
        </table>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-4 text-sm text-muted">
        <p>
          {r.total === 1 ? '1 row' : `${r.total} rows`}
          {summary && ` in ${r.groups.length === 1 ? '1 group' : `${r.groups.length} groups`}`}
          {!summary && pages > 1 && !onPage && `, the first ${r.rows.length} shown`}
        </p>
        {onPage && !summary && pages > 1 && (
          <nav aria-label="Pages" className="flex items-center gap-4">
            <Button look="plain" disabled={r.page <= 1} onClick={() => onPage(r.page - 1)}>
              Previous
            </Button>
            <span>
              Page {r.page} of {pages}
            </span>
            <Button look="plain" disabled={r.page >= pages} onClick={() => onPage(r.page + 1)}>
              Next
            </Button>
          </nav>
        )}
      </div>
    </div>
  );
}
