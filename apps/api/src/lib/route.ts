import { type Request, type Response, Router } from 'express';
import { holds, type Permission } from '@hrms/shared';
import { z } from 'zod';
import { type Current, openSession } from '../modules/auth/session.ts';
import { type Change, recordChange } from './audit.ts';
import type { Tx } from './db.ts';
import { ApiError } from './errors.ts';

/**
 * Who may call a route:
 * - `public`: anyone
 * - `password`: someone who gave the right password but may still lack the second factor
 * - `signed-in`: anyone fully signed in
 * - a permission: someone who holds it in any scope. The handler applies the scope to records
 */
export type Access = 'public' | 'password' | 'signed-in' | Permission;

/** Kinds of record that `:id` can name, and how to find one. Row-level security adds the company. */
const RESOURCES = {
  user: (tx: Tx, id: string) => tx.user.findUnique({ where: { id }, select: { id: true } }),
};
export type Resource = keyof typeof RESOURCES;

export interface PublicContext {
  req: Request;
  res: Response;
}

export interface Context extends PublicContext {
  /** The transaction this whole request runs in, limited to the user's company. */
  tx: Tx;
  me: Current;
  /** The checked `:id`, or an empty string on routes without one. */
  id: string;
  audit: (change: Change) => Promise<unknown>;
  /** Runs once the changes are saved, before the reply. For emails. */
  afterCommit: (work: () => Promise<void>) => void;
}

type Method = 'get' | 'post' | 'put' | 'delete';

export interface Route {
  method: Method;
  path: string;
  access: Access;
  resource?: Resource;
  handle: (req: Request, res: Response) => Promise<unknown>;
}

export const publicRoute = (
  method: Method,
  path: string,
  handler: (context: PublicContext) => Promise<unknown>,
): Route => ({ method, path, access: 'public', handle: (req, res) => handler({ req, res }) });

/**
 * A route for signed-in people. Whatever the handler returns is sent as JSON after the transaction
 * commits; nothing returned means 204. A path with `:id` must say which `resource` it names, so
 * that another company's record is refused before the handler runs.
 */
export function route(
  method: Method,
  path: string,
  access: Exclude<Access, 'public'>,
  handler: (context: Context) => Promise<unknown>,
  resource?: Resource,
): Route {
  if (path.includes('/:id') !== Boolean(resource)) throw new Error(`${path}: give a resource exactly when it has :id`);
  return {
    method,
    path,
    access,
    resource,
    handle: async (req, res) => {
      const later: (() => Promise<void>)[] = [];
      const result = await openSession(req, async (tx, me) => {
        if (access !== 'password' && me.next !== null) throw new ApiError(401, 'not_signed_in');
        if (access !== 'password' && access !== 'signed-in' && !holds(me.grants, access)) {
          throw new ApiError(403, 'forbidden');
        }
        let id = '';
        if (resource) {
          const parsed = z.uuid().safeParse(req.params.id);
          if (!parsed.success || !(await RESOURCES[resource](tx, parsed.data))) throw new ApiError(404, 'not_found');
          id = parsed.data;
        }
        const who = { companyId: me.company.id, actorId: me.id, requestId: res.locals.requestId as string };
        return handler({
          req,
          res,
          tx,
          me,
          id,
          audit: (change) => recordChange(tx, who, change),
          afterCommit: (work) => void later.push(work),
        });
      });
      for (const work of later) await work();
      return result;
    },
  };
}

export function mount(routes: Route[]) {
  const router = Router();
  for (const { method, path, handle } of routes) {
    router[method](path, async (req, res) => {
      const result = await handle(req, res);
      if (result === undefined) res.status(204).end();
      else res.json(result);
    });
  }
  return router;
}
