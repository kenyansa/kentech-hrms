import type { NotificationView } from '@hrms/shared';
import { useQuery } from '@tanstack/react-query';
import { Bell } from 'lucide-react';
import { useEffect } from 'react';
import { Link, NavLink } from 'react-router';
import { PageTitle } from '../../components/app-layout.tsx';
import { ListView } from '../../components/data-table.tsx';
import { api } from '../../lib/api.ts';
import { formatDateTime } from '../../lib/format.ts';
import { queryClient } from '../../lib/session.ts';
import { useList } from '../../lib/use-list.ts';

const UNREAD = ['/me/notifications', 'unread'];

/** In the bar on every page. Looks for news every minute. */
export function NotificationBell() {
  const { data: unread = 0 } = useQuery({
    queryKey: UNREAD,
    queryFn: async () => (await api.get<{ unread: number }>('/me/notifications?pageSize=1')).unread,
    refetchInterval: 60_000,
  });
  const label = unread === 0 ? 'Notifications' : `Notifications, ${unread} new`;
  return (
    <NavLink
      to="/app/notifications"
      aria-label={label}
      title={label}
      className="relative grid size-11 shrink-0 place-items-center rounded-lg text-white/75 outline-mint hover:bg-white/10 hover:text-white"
    >
      <Bell size={20} aria-hidden />
      {unread > 0 && (
        <span aria-hidden className="absolute top-1 right-0.5 min-w-4.5 rounded-full bg-mint px-1 text-center text-xs font-semibold text-ink-deep">
          {unread > 99 ? '99+' : unread}
        </span>
      )}
    </NavLink>
  );
}

export function NotificationsPage() {
  const list = useList<NotificationView>('/me/notifications');
  const loaded = list.data !== undefined;
  // Seen is read. What was new stays marked on this page until they leave it.
  useEffect(() => {
    if (loaded) void api.post('/me/notifications/read').then(() => queryClient.setQueryData(UNREAD, 0), () => undefined);
  }, [loaded]);
  return (
    <>
      <PageTitle title="Notifications" intro="The newest are first." />
      <ListView list={list} empty="Nothing yet.">
        {(items) => (
          <ul className="divide-y divide-line rounded-xl border border-line bg-white">
            {items.map((n) => (
              <li key={n.id}>
                <Link to={n.path} className="flex items-start gap-3 px-5 py-4 text-sm hover:bg-page">
                  <span aria-hidden className={`mt-1.5 size-2 shrink-0 rounded-full ${n.read ? '' : 'bg-accent'}`} />
                  <span className="min-w-0">
                    <span className={`block break-words ${n.read ? '' : 'font-semibold'}`}>
                      {!n.read && <span className="sr-only">New: </span>}
                      {n.text}
                    </span>
                    <span className="text-muted">{formatDateTime(n.at)}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </ListView>
    </>
  );
}
