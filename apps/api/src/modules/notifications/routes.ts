import { emailSettingsInput, type NotificationView, type Page } from '@hrms/shared';
import { readList } from '../../lib/list.ts';
import { route } from '../../lib/route.ts';

export const notificationRoutes = [
  route('get', '/me/notifications', 'signed-in', async ({ tx, me, req }): Promise<Page<NotificationView> & { unread: number }> => {
    const { range, toPage } = readList(req);
    const where = { userId: me.id };
    const rows = await tx.notification.findMany({ where, ...range, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }] });
    return {
      ...toPage(
        rows.map(({ id, text, path, readAt, createdAt }) => ({ id, text, path, read: readAt !== null, at: createdAt.toISOString() })),
        await tx.notification.count({ where }),
      ),
      unread: await tx.notification.count({ where: { ...where, readAt: null } }),
    };
  }),
  /** Marks everything up to now as read. */
  route('post', '/me/notifications/read', 'signed-in', async ({ tx, me }) => {
    await tx.notification.updateMany({ where: { userId: me.id, readAt: null }, data: { readAt: new Date() } });
  }),
  route('get', '/me/email-settings', 'signed-in', async ({ tx, me }) => {
    const { emailUpdates } = await tx.user.findUniqueOrThrow({ where: { id: me.id } });
    return { emailUpdates };
  }),
  route('put', '/me/email-settings', 'signed-in', async ({ tx, me, req }) => {
    await tx.user.update({ where: { id: me.id }, data: emailSettingsInput.parse(req.body) });
  }),
];
