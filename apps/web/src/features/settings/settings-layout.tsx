import { Outlet } from 'react-router';
import { SETTINGS_NAV, useSignedIn, visible } from '../../components/app-layout.tsx';
import { Tabs } from '../../components/tabs.tsx';

export function SettingsLayout() {
  const me = useSignedIn();
  return (
    <>
      <Tabs label="Settings" items={visible(SETTINGS_NAV, me)} />
      <Outlet context={me} />
    </>
  );
}
