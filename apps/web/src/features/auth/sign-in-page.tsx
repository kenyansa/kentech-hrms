import { signInInput } from '@hrms/shared';
import { useLocation } from 'react-router';
import { Button } from '../../components/button.tsx';
import { Field } from '../../components/field.tsx';
import { Notice } from '../../components/notice.tsx';
import { api, ApiError, messageOf } from '../../lib/api.ts';
import { refreshMe } from '../../lib/session.ts';
import { useApiForm } from '../../lib/use-api-form.ts';
import { AuthPage, TextLink } from './auth-page.tsx';
import { SendVerificationAgain } from './sign-up-page.tsx';

/** Once signed in, the routes in main.tsx move on to the next page. */
export function SignInPage() {
  const notice = (useLocation().state as { notice?: string } | null)?.notice;
  const { register, onSubmit, errors, error, busy, getValues } = useApiForm(
    signInInput,
    { email: '', password: '' },
    async (values) => {
      await api.post('/auth/sign-in', values);
      await refreshMe();
    },
  );
  const unverified = error instanceof ApiError && error.code === 'email_not_verified';
  return (
    <AuthPage title="Sign in">
      {notice && !error && <Notice>{notice}</Notice>}
      {error && <Notice kind="error">{messageOf(error)}</Notice>}
      {unverified && <SendVerificationAgain email={getValues('email')} />}
      <form onSubmit={(event) => void onSubmit(event)} noValidate className="space-y-5">
        <Field
          label="Email"
          type="email"
          autoComplete="username"
          error={errors.email?.message}
          {...register('email')}
        />
        <Field
          label="Password"
          type="password"
          autoComplete="current-password"
          error={errors.password?.message}
          {...register('password')}
        />
        <Button type="submit" busy={busy} className="w-full">
          Sign in
        </Button>
      </form>
      <p className="text-sm">
        <TextLink to="/forgotten-password">Forgotten password?</TextLink>
      </p>
      <p className="text-sm text-muted">
        New here? <TextLink to="/sign-up">Set up your company</TextLink>
      </p>
    </AuthPage>
  );
}
