import type { Me } from '@hrms/shared';
import { Tabs } from '../../components/tabs.tsx';
import { can } from '../../lib/session.ts';

/** Whether they may see the claims of people other than themselves. */
const seesClaims = (me: Me) => me.grants['claim.read']?.some((scope) => scope !== 'own') ?? false;
/** Whether the Claims pages have anything for them. */
export const usesClaims = (me: Me) => (me.employeeId !== null && can(me, 'claim.submit')) || seesClaims(me);

export function ClaimTabs({ me }: { me: Me }) {
  const items = [
    { to: '/app/claims', label: 'My claims', end: true },
    ...(seesClaims(me) ? [{ to: '/app/claims/all', label: 'All claims' }] : []),
    ...(can(me, 'claim.pay') ? [{ to: '/app/claims/payments', label: 'Payments' }] : []),
  ];
  return items.length > 1 ? <Tabs label="Claims" items={items} /> : null;
}
