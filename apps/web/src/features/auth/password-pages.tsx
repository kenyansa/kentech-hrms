import { emailInput, type LinkView, MIN_PASSWORD, newPassword } from '@hrms/shared';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { z } from 'zod';
import { Button } from '../../components/button.tsx';
import { Field } from '../../components/field.tsx';
import { Loading, Notice } from '../../components/notice.tsx';
import { api, ApiError, messageOf } from '../../lib/api.ts';
import { forgetSession } from '../../lib/session.ts';
import { useApiForm } from '../../lib/use-api-form.ts';
import { AuthPage, TextLink } from './auth-page.tsx';

export function ForgottenPasswordPage() {
  const [sent, setSent] = useState(false);
  const { register, onSubmit, errors, error, busy } = useApiForm(emailInput, { email: '' }, async (values) => {
    await api.post('/auth/forgotten-password', values);
    setSent(true);
  });
  return (
    <AuthPage title="Forgotten password" intro="We will email you a link to choose a new one.">
      {sent ? (
        <Notice>If that address has an account, a link is on its way. It works once, within one hour.</Notice>
      ) : (
        <form onSubmit={(event) => void onSubmit(event)} noValidate className="space-y-5">
          {error && <Notice kind="error">{messageOf(error)}</Notice>}
          <Field
            label="Email"
            type="email"
            autoComplete="username"
            error={errors.email?.message}
            {...register('email')}
          />
          <Button type="submit" busy={busy} className="w-full">
            Send link
          </Button>
        </form>
      )}
      <p className="text-sm">
        <TextLink to="/sign-in">Back to sign in</TextLink>
      </p>
    </AuthPage>
  );
}

/** The token after "#" in an email link, and what the link is for. */
function useLink() {
  const [token] = useState(() => window.location.hash.slice(1));
  const link = useQuery({
    queryKey: ['link', token],
    queryFn: () => api.post<LinkView>('/auth/link', { token }),
    staleTime: Infinity,
    retry: false,
  });
  return { token, ...link };
}

function BadLink({ error, children }: { error: unknown; children: React.ReactNode }) {
  const expired = error instanceof ApiError && [400, 410].includes(error.status);
  return (
    <AuthPage title={expired ? 'This link no longer works' : 'We could not check this link'}>
      <Notice kind="error">
        {expired ? 'It has expired, or it has already been used.' : messageOf(error)}
      </Notice>
      {expired && <p className="text-sm text-muted">{children}</p>}
    </AuthPage>
  );
}

/** Asks for a click, because some email scanners open links by themselves. */
export function VerifyEmailPage() {
  const { token, data, error } = useLink();
  const navigate = useNavigate();
  const form = useApiForm(z.object({}), {}, async () => {
    await api.post('/auth/verify-email', { token });
    await navigate('/sign-in', { state: { notice: 'Your email is verified. Sign in to continue.' } });
  });
  if (error || (data && data.kind !== 'verify')) {
    return (
      <BadLink error={error ?? new ApiError(410)}>
        Already verified? <TextLink to="/sign-in">Sign in</TextLink>. You can also ask for a new link there.
      </BadLink>
    );
  }
  if (!data) return <Loading />;
  return (
    <AuthPage title="Verify your email" intro={`Confirm that ${data.email} is yours to finish setting up ${data.companyName}.`}>
      {form.error && <Notice kind="error">{messageOf(form.error)}</Notice>}
      <form onSubmit={(event) => void form.onSubmit(event)}>
        <Button type="submit" busy={form.busy} className="w-full">
          Verify email
        </Button>
      </form>
    </AuthPage>
  );
}

/** For both invitations and resets. */
export function SetPasswordPage() {
  const { token, data, error } = useLink();
  const navigate = useNavigate();
  const { register, onSubmit, errors, ...form } = useApiForm(
    z.object({ password: newPassword }),
    { password: '' },
    async ({ password }) => {
      await api.post('/auth/password', { token, password });
      // Any session in this browser has just been ended.
      forgetSession();
      await navigate('/sign-in', { state: { notice: 'Your password is set. Sign in to continue.' } });
    },
  );
  if (error || (data && data.kind === 'verify')) {
    return (
      <BadLink error={error ?? new ApiError(410)}>
        For an invitation, ask your HR team to send it again. For a password reset,{' '}
        <TextLink to="/forgotten-password">ask for a new link</TextLink>.
      </BadLink>
    );
  }
  if (!data) return <Loading />;
  const invited = data.kind === 'invite';
  return (
    <AuthPage
      title={invited ? `Join ${data.companyName}` : 'Choose a new password'}
      intro={invited ? `Welcome, ${data.name}. Choose a password for ${data.email}.` : `For ${data.email}.`}
    >
      {form.error && <Notice kind="error">{messageOf(form.error)}</Notice>}
      <form onSubmit={(event) => void onSubmit(event)} noValidate className="space-y-5">
        {/* Lets password managers save the right account. */}
        <input type="email" autoComplete="username" value={data.email} readOnly hidden />
        <Field
          label="New password"
          type="password"
          autoComplete="new-password"
          hint={`At least ${MIN_PASSWORD} characters. A few unrelated words work well.`}
          error={errors.password?.message}
          {...register('password')}
        />
        <Button type="submit" busy={form.busy} className="w-full">
          Set password
        </Button>
      </form>
    </AuthPage>
  );
}
