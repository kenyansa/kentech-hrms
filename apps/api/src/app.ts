import { randomUUID } from 'node:crypto';
import cookieParser from 'cookie-parser';
import express, { type RequestHandler } from 'express';
import helmet from 'helmet';
import { config } from './config.ts';
import { db } from './lib/db.ts';
import { lateWork } from './lib/heartbeat.ts';
import { ApiError, errorHandler } from './lib/errors.ts';
import { mount, type Route } from './lib/route.ts';
import { auditRoutes } from './modules/audit/routes.ts';
import { authRoutes } from './modules/auth/routes.ts';
import { approvalRoutes } from './modules/approvals/routes.ts';
import { paymentRoutes } from './modules/claims/payments.ts';
import { claimRoutes } from './modules/claims/routes.ts';
import { documentRoutes } from './modules/documents/routes.ts';
import { leaveRoutes } from './modules/leave/routes.ts';
import { leaveSetupRoutes } from './modules/leave/setup-routes.ts';
import { notificationRoutes } from './modules/notifications/routes.ts';
import { organisationRoutes } from './modules/organisation/routes.ts';
import { peopleRoutes } from './modules/people/routes.ts';
import { reportRoutes } from './modules/reports/routes.ts';
import { scheduleRoutes } from './modules/reports/schedule-routes.ts';
import { roleRoutes } from './modules/users/roles.ts';
import { userRoutes } from './modules/users/routes.ts';

/** Every route in the API. test/every-route.test.ts checks access to each one. */
export const routes: Route[] = [
  ...authRoutes,
  ...userRoutes,
  ...roleRoutes,
  ...organisationRoutes,
  ...peopleRoutes,
  ...documentRoutes,
  ...leaveRoutes,
  ...leaveSetupRoutes,
  ...approvalRoutes,
  // Before the claims, so that /claims/payable is not read as a claim's id.
  ...paymentRoutes,
  ...claimRoutes,
  ...notificationRoutes,
  ...reportRoutes,
  ...scheduleRoutes,
  ...auditRoutes,
];

/** Logs the path without its query, which may hold a name someone searched for. */
const requestLog: RequestHandler = (req, res, next) => {
  const requestId = randomUUID();
  const started = performance.now();
  res.locals.requestId = requestId;
  res.set('X-Request-Id', requestId);
  if (config.NODE_ENV !== 'test') {
    res.on('finish', () => {
      const { method, path } = req;
      const ms = Math.round(performance.now() - started);
      console.log(JSON.stringify({ level: 'info', requestId, method, path, status: res.statusCode, ms }));
    });
  }
  next();
};

/** On top of the SameSite cookie: changes must come from our own site. */
const requireSameOrigin: RequestHandler = (req, _res, next) => {
  const isRead = req.method === 'GET' || req.method === 'HEAD';
  if (!isRead && req.get('origin') !== new URL(config.WEB_ORIGIN).origin) throw new ApiError(403, 'bad_origin');
  next();
};

export function createApp() {
  const app = express();
  app.set('trust proxy', config.TRUST_PROXY);
  app.use(requestLog, helmet());
  app.get('/api/health', async (_req, res) => {
    await db.$queryRaw`SELECT 1`;
    res.json({ ok: true });
  });
  // For an uptime check, which cannot see that emails or backups have stopped.
  app.get('/api/health/background', async (_req, res) => {
    const late = await lateWork();
    res.status(late.length > 0 ? 503 : 200).json({ ok: late.length === 0, late });
  });
  app.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  app.use('/api/v1', requireSameOrigin, express.json({ limit: '100kb' }), cookieParser(), mount(routes));
  app.use(() => {
    throw new ApiError(404, 'not_found');
  });
  app.use(errorHandler);
  return app;
}
