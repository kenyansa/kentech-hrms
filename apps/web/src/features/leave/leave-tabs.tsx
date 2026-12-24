import type { Me } from '@hrms/shared';
import { Tabs } from '../../components/tabs.tsx';
import { can } from '../../lib/session.ts';

/** Whether they may see the leave of people other than themselves. */
export const seesLeave = (me: Me) => me.grants['leave.read']?.some((scope) => scope !== 'own') ?? false;

export const LeaveTabs = ({ me }: { me: Me }) => (
  <Tabs
    label="Leave"
    items={[
      { to: '/app/leave', label: 'My leave', end: true },
      { to: '/app/leave/away', label: 'Who is away' },
      ...(seesLeave(me)
        ? [
            { to: '/app/leave/requests', label: 'Requests' },
            { to: '/app/leave/balances', label: 'Balances' },
          ]
        : []),
      ...(can(me, 'leave.adjust') ? [{ to: '/app/leave/grants', label: 'Give days' }] : []),
    ]}
  />
);
