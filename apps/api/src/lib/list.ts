import { listQuery, type Page } from '@hrms/shared';
import type { Request } from 'express';

/** Reads `?page=&pageSize=&search=` the same way for every list. */
export function readList(req: Request) {
  const { page, pageSize, search } = listQuery.parse(req.query);
  return {
    search,
    range: { skip: (page - 1) * pageSize, take: pageSize },
    toPage: <T>(items: T[], total: number): Page<T> => ({ items, total, page, pageSize }),
  };
}
