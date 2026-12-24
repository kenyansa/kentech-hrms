import type { Page } from '@hrms/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router';
import { api } from './api.ts';

/** A list from the API. The page and search stay in the address bar, so they survive a reload. */
export function useList<T>(path: string) {
  const [params, setParams] = useSearchParams();
  const search = params.get('search') ?? '';
  const page = Math.max(1, Math.trunc(Number(params.get('page'))) || 1);
  const query = new URLSearchParams({ page: String(page), search });
  const list = useQuery({
    queryKey: [path, page, search],
    queryFn: () => api.get<Page<T>>(`${path}?${query}`),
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
    setSearch: (value: string) => change('search', value, true),
    setPage: (value: number) => change('page', value > 1 ? String(value) : '', false),
  };
}
export type List<T> = ReturnType<typeof useList<T>>;
