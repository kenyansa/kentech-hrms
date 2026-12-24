import type { SignInView } from '@hrms/shared';
import { useState } from 'react';
import { PageTitle, useSignedIn } from '../../components/app-layout.tsx';
import { Badge } from '../../components/badge.tsx';
import { Button } from '../../components/button.tsx';
import { DataTable } from '../../components/data-table.tsx';
import { Dialog } from '../../components/dialog.tsx';
import { refreshMe } from '../../lib/session.ts';
import { useList } from '../../lib/use-list.ts';
import { TwoFactorSteps } from '../auth/two-factor.tsx';
import { signInColumns } from '../settings/sign-ins-page.tsx';

export function AccountPage() {
  const me = useSignedIn();
  const [settingUp, setSettingUp] = useState(false);
  const [codes, setCodes] = useState<string[]>();
  const signIns = useList<SignInView>('/me/sign-ins');
  const close = () => {
    setSettingUp(false);
    setCodes(undefined);
    void refreshMe();
  };
  return (
    <>
      <PageTitle title="My account" intro={me.email} />
      <section className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-line bg-white p-5">
        <div className="max-w-lg">
          <h2 className="flex items-center gap-3 text-base">
            Two-factor login {me.twoFactorOn ? <Badge tone="good">On</Badge> : <Badge>Off</Badge>}
          </h2>
          <p className="mt-1 text-sm text-muted">
            {me.twoFactorOn
              ? 'Signing in needs a code from your phone. If you lose both your phone and your recovery codes, an owner can reset it.'
              : 'Ask for a code from your phone as well as your password, so a stolen password is not enough.'}
          </p>
        </div>
        {!me.twoFactorOn && <Button onClick={() => setSettingUp(true)}>Turn on</Button>}
      </section>
      <section className="mt-10">
        <h2 className="mb-4 text-lg">Recent sign-ins</h2>
        <DataTable
          label="Your recent sign-ins"
          list={signIns}
          columns={signInColumns.filter((column) => column.title !== 'Person')}
          empty="No sign-ins yet."
        />
      </section>
      {settingUp && (
        <Dialog title={codes ? 'Save your recovery codes' : 'Turn on two-factor login'} onClose={close}>
          <TwoFactorSteps codes={codes} onCodes={setCodes} onDone={close} />
        </Dialog>
      )}
    </>
  );
}
