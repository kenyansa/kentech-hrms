import { codeInput, type RecoveryCodes, type TwoFactorSetup } from '@hrms/shared';
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { renderSVG } from 'uqr';
import { Button } from '../../components/button.tsx';
import { Field } from '../../components/field.tsx';
import { Notice } from '../../components/notice.tsx';
import { api, messageOf } from '../../lib/api.ts';
import { refreshMe, signOut } from '../../lib/session.ts';
import { useApiForm } from '../../lib/use-api-form.ts';
import { AuthPage } from './auth-page.tsx';

const SignOutButton = () => (
  <Button look="quiet" onClick={() => void signOut()}>
    Sign out
  </Button>
);

export function EnterCodePage() {
  const { register, onSubmit, errors, error, busy } = useApiForm(codeInput, { code: '' }, async (values) => {
    await api.post('/auth/two-factor/verify', values);
    await refreshMe();
  });
  return (
    <AuthPage title="Enter your code" intro="Open your authenticator app and type the six digits for KenTech HRMS.">
      <form onSubmit={(event) => void onSubmit(event)} noValidate className="space-y-5">
        {error && <Notice kind="error">{messageOf(error)}</Notice>}
        <Field
          label="Code"
          autoComplete="one-time-code"
          autoCapitalize="characters"
          hint="Lost your phone? Type one of your recovery codes instead."
          error={errors.code?.message}
          {...register('code')}
        />
        <Button type="submit" busy={busy} className="w-full">
          Continue
        </Button>
      </form>
      <SignOutButton />
    </AuthPage>
  );
}

export function SetUpTwoFactorPage({ onCodes, codes }: { onCodes: (codes: string[]) => void; codes?: string[] }) {
  return (
    <AuthPage
      title={codes ? 'Save your recovery codes' : 'Set up two-factor login'}
      intro={
        codes
          ? undefined
          : 'Your role can see other people’s records, so signing in needs a code from your phone as well as your password.'
      }
    >
      <TwoFactorSteps codes={codes} onCodes={onCodes} onDone={() => void refreshMe()} />
      {!codes && <SignOutButton />}
    </AuthPage>
  );
}

interface StepsProps {
  codes?: string[];
  onCodes: (codes: string[]) => void;
  onDone: () => void;
}

/** Scan, confirm, save the recovery codes. Also used from the account page. */
export function TwoFactorSteps({ codes, onCodes, onDone }: StepsProps) {
  const setup = useMutation({ mutationFn: () => api.post<TwoFactorSetup>('/auth/two-factor/setup') });
  const { register, onSubmit, errors, error, busy } = useApiForm(codeInput, { code: '' }, async (values) => {
    onCodes((await api.post<RecoveryCodes>('/auth/two-factor/enable', values)).codes);
  });

  if (codes) return <SaveCodes codes={codes} onDone={onDone} />;
  if (!setup.data) {
    return (
      <div className="space-y-4">
        {setup.error && <Notice kind="error">{messageOf(setup.error)}</Notice>}
        <p className="text-sm">
          You need an authenticator app, such as Google Authenticator, Microsoft Authenticator or Aegis.
        </p>
        <Button busy={setup.isPending} onClick={() => setup.mutate()}>
          I have an app
        </Button>
      </div>
    );
  }
  const { secret, uri } = setup.data;
  return (
    <form onSubmit={(event) => void onSubmit(event)} noValidate className="space-y-5">
      {error && <Notice kind="error">{messageOf(error)}</Notice>}
      <p className="text-sm">Scan this with your app, then type the six digits it shows.</p>
      <img
        src={`data:image/svg+xml,${encodeURIComponent(renderSVG(uri))}`}
        alt="QR code for your authenticator app"
        className="size-48 rounded-lg border border-line bg-white p-2"
      />
      <p className="text-sm text-muted">
        Cannot scan it? Type this key into the app:{' '}
        <code className="block pt-1 font-mono text-ink">{secret.replace(/(.{4})(?=.)/g, '$1 ')}</code>
      </p>
      <Field
        label="Code"
        inputMode="numeric"
        autoComplete="one-time-code"
        error={errors.code?.message}
        {...register('code')}
      />
      <Button type="submit" busy={busy}>
        Turn on
      </Button>
    </form>
  );
}

function SaveCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState<boolean>();
  const copy = () =>
    navigator.clipboard.writeText(codes.join('\n')).then(
      () => setCopied(true),
      () => setCopied(false),
    );
  return (
    <div className="space-y-5">
      <Notice kind="warn">
        If you lose your phone, each of these signs you in once. We cannot show them again, so keep them somewhere safe
        and away from your phone.
      </Notice>
      <ul aria-label="Recovery codes" className="grid grid-cols-2 gap-2 rounded-lg border border-line bg-white p-4">
        {codes.map((code) => (
          <li key={code} className="font-mono text-sm">
            {code}
          </li>
        ))}
      </ul>
      <Button look="plain" onClick={() => void copy()}>
        {copied ? 'Copied' : 'Copy codes'}
      </Button>
      {copied === false && <Notice kind="error">Your browser did not allow copying. Write the codes down.</Notice>}
      <label className="flex items-center gap-3 text-sm">
        <input
          type="checkbox"
          checked={saved}
          onChange={(event) => setSaved(event.target.checked)}
          className="size-5 accent-accent"
        />
        I have saved these codes
      </label>
      <Button disabled={!saved} onClick={onDone}>
        Continue
      </Button>
    </div>
  );
}
