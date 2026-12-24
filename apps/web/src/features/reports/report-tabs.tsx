import { useSignedIn } from '../../components/app-layout.tsx';
import { Tabs } from '../../components/tabs.tsx';
import { can } from '../../lib/session.ts';

export function ReportTabs() {
  const me = useSignedIn();
  return (
    <Tabs
      label="Reports"
      items={[
        { to: '/app/reports', label: 'Reports', end: true },
        ...(can(me, 'report.schedule') ? [{ to: '/app/reports/schedules', label: 'Schedules' }] : []),
        { to: '/app/reports/files', label: 'My files' },
      ]}
    />
  );
}
