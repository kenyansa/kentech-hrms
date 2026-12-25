import { type ReactNode, useEffect, useRef } from 'react';
import { messageOf } from '../lib/api.ts';
import type { Option } from '../lib/options.ts';
import type { List } from '../lib/use-list.ts';
import { Button } from './button.tsx';
import { Loading, Notice } from './notice.tsx';

export interface Filter {
  name: string;
  /** What the empty choice says, such as "Every branch". */
  all: string;
  options: readonly Option[];
}

interface ListProps<T> {
  list: List<T>;
  empty: string;
  searchLabel?: string;
  filters?: Filter[];
}

interface SearchBoxProps {
  label: string;
  search: string;
  onSearch: (value: string) => void;
  className: string;
}

/**
 * Keeps its own text while someone types. The address bar changes a moment later, so showing what
 * it says would lose letters.
 */
function SearchBox({ label, search, onSearch, className }: SearchBoxProps) {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (input.current && input.current !== document.activeElement) input.current.value = search;
  }, [search]);
  return (
    <input
      ref={input}
      type="search"
      aria-label={label}
      placeholder={label}
      defaultValue={search}
      onChange={(event) => onSearch(event.target.value)}
      className={className}
    />
  );
}

/** Search, filters, pages, and clear loading, empty and error states around any list. */
export function ListView<T>({
  list,
  empty,
  searchLabel,
  filters = [],
  children,
}: ListProps<T> & { children: (items: T[]) => ReactNode }) {
  const { data, error, page, search } = list;
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const box = 'block min-h-11 w-full rounded-lg border border-field bg-white px-3 text-base sm:w-auto sm:text-sm';
  return (
    <div className="space-y-4">
      {(searchLabel || filters.length > 0) && (
        <div className="grid grid-cols-2 gap-3 sm:flex sm:flex-wrap">
          {searchLabel && (
            <SearchBox label={searchLabel} search={search} onSearch={list.setSearch} className={`${box} col-span-2 sm:min-w-72`} />
          )}
          {filters.map(({ name, all, options }) => (
            <select
              key={name}
              aria-label={all}
              value={list.filter(name)}
              onChange={(event) => list.setFilter(name, event.target.value)}
              className={`${box} sm:max-w-52`}
            >
              <option value="">{all}</option>
              {options.map(([value, text]) => (
                <option key={value} value={value}>
                  {text}
                </option>
              ))}
            </select>
          ))}
        </div>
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
          {search
            ? `Nothing matches “${search}”.`
            : list.narrowed
              ? 'Nothing matches these filters.'
              : page > 1
                ? 'There is nothing on this page.'
                : empty}
        </p>
      ) : (
        children(data.items)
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

export interface Column<T> {
  title: string;
  cell: (item: T) => ReactNode;
}

interface TableProps<T> extends ListProps<T> {
  /** Says what the table holds, for screen readers. */
  label: string;
  columns: Column<T>[];
}

export function DataTable<T extends { id: string }>({ label, columns, ...props }: TableProps<T>) {
  return (
    <ListView {...props}>
      {(items) => (
        <div
          role="region"
          aria-label={label}
          tabIndex={0}
          // Relative, or hidden text for screen readers escapes it and widens the whole page.
          className="relative overflow-x-auto rounded-xl border border-line bg-white"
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
              {items.map((item) => (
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
    </ListView>
  );
}
