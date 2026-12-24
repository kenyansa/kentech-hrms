import type { AuditEntry } from '@hrms/shared';
import type { Prisma } from '../../generated/prisma/client.ts';
import { readList } from '../../lib/list.ts';
import { route } from '../../lib/route.ts';

export const auditRoutes = [
  route('get', '/audit-log', 'audit.read', async ({ tx, req }) => {
    const { search, range, toPage } = readList(req);
    const where: Prisma.AuditLogWhereInput = search
      ? {
          OR: [
            { action: { contains: search.replaceAll(' ', '_'), mode: 'insensitive' } },
            { actor: { name: { contains: search, mode: 'insensitive' } } },
          ],
        }
      : {};
    const entries = await tx.auditLog.findMany({
      where,
      ...range,
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      include: { actor: { select: { name: true } } },
    });
    const userIds = entries.flatMap((e) => (e.entity === 'user' && e.entityId ? [e.entityId] : []));
    const users = await tx.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } });
    const names = new Map(users.map((u) => [u.id, u.name]));
    const items = entries.map((e): AuditEntry => ({
      id: e.id,
      at: e.createdAt.toISOString(),
      actor: e.actor?.name ?? null,
      action: e.action,
      entity: e.entity,
      subject: (e.entityId && names.get(e.entityId)) ?? null,
      before: e.before,
      after: e.after,
    }));
    return toPage(items, await tx.auditLog.count({ where }));
  }),
];
