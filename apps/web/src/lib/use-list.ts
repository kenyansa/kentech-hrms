import type { Page } from '@hrms/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router';
import { api } from './api.ts';

/** A list from the API. The page, search and filters stay in the address bar, so they survive a reload. */
export function useList<T>(path: string, filters: string[] = []) {
  const [params, setParams] = useSearchParams();
  const search = params.get('search') ?? '';
  const page = Math.max(1, Math.trunc(Number(params.get('page'))) || 1);
  const query = new URLSearchParams({ page: String(page), search });
  for (const name of filters) {
    const value = params.get(name);
    if (value) query.set(name, value);
  }
  const list = useQuery({
    queryKey: [path, query.toString()],
    queryFn: () => api.get<Page<T>>(`${path}${path.includes('?') ? '&' : '?'}${query}`),
    placeholderData: keepPreviousData,
  });
  const change = (name: string, value: string, replace: boolean) =>
    setParams(
      (old) => {
        const next = new URLSearchParams(old);
        if (value) next.set(name, value);
        else next.delete(name);
        if (name !== 'page') next.delete('page');
        return next;
      },
      { replace },
    );
  return {
    ...list,
    search,
    page,
    /** Whether anything narrows the list. */
    narrowed: search !== '' || filters.some((name) => params.has(name)),
    setSearch: (value: string) => change('search', value, true),
    setPage: (value: number) => change('page', value > 1 ? String(value) : '', false),
    filter: (name: string) => params.get(name) ?? '',
    setFilter: (name: string, value: string) => change(name, value, true),
  };
}
export type List<T> = ReturnType<typeof useList<T>>;
