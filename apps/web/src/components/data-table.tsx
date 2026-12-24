import type { ReactNode } from 'react';
import { messageOf } from '../lib/api.ts';
import type { List } from '../lib/use-list.ts';
import { Button } from './button.tsx';
import { Loading, Notice } from './notice.tsx';

export interface Column<T> {
  title: string;
  cell: (item: T) => ReactNode;
}

interface Props<T> {
  /** Says what the table holds, for screen readers. */
  label: string;
  list: List<T>;
  columns: Column<T>[];
  empty: string;
  searchLabel?: string;
}

/** The one table for every list: search, pages, and clear loading, empty and error states. */
export function DataTable<T extends { id: string }>({ label, list, columns, empty, searchLabel }: Props<T>) {
  const { data, error, page, search } = list;
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  return (
    <div className="space-y-4">
      {searchLabel && (
        <input
          type="search"
          aria-label={searchLabel}
          placeholder={searchLabel}
          value={search}
          onChange={(event) => list.setSearch(event.target.value)}
          className="block min-h-11 w-full rounded-lg border border-field bg-white px-3 text-base sm:max-w-xs sm:text-sm"
        />
      )}
      {error ? (
        <Notice kind="error">
          {messageOf(error)}{' '}
          <button type="button" className="font-semibold underline" onClick={() => void list.refetch()}>
            Try again
          </button>
        </Notice>
      ) : !data ? (
        <Loading />
      ) : data.items.length === 0 ? (
        <p className="rounded-xl border border-dashed border-line py-12 text-center text-sm text-muted">
          {search ? `Nothing matches “${search}”.` : page > 1 ? 'There is nothing on this page.' : empty}
        </p>
      ) : (
        <div
          role="region"
          aria-label={label}
          tabIndex={0}
          className="overflow-x-auto rounded-xl border border-line bg-white"
        >
          <table className="w-full text-left text-sm">
            <thead className="border-b border-line text-muted">
              <tr>
                {columns.map((column) => (
                  <th key={column.title} scope="col" className="px-4 py-3 font-medium whitespace-nowrap">
                    {column.title}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {data.items.map((item) => (
                <tr key={item.id}>
                  {columns.map((column) => (
                    <td key={column.title} className="px-4 py-3 align-middle">
                      {column.cell(item)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {(pages > 1 || page > 1) && (
        <nav aria-label="Pages" className="flex items-center justify-between gap-4 text-sm">
          <Button look="plain" disabled={page <= 1} onClick={() => list.setPage(Math.min(page - 1, pages))}>
            Previous
          </Button>
          <span className="text-muted">
            Page {page} of {pages}
          </span>
          <Button look="plain" disabled={page >= pages} onClick={() => list.setPage(page + 1)}>
            Next
          </Button>
        </nav>
      )}
    </div>
  );
}
