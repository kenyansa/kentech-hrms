import { emailInput, MIN_PASSWORD, signUpInput } from '@hrms/shared';
import { useState } from 'react';
import { Button } from '../../components/button.tsx';
import { Field } from '../../components/field.tsx';
import { Notice } from '../../components/notice.tsx';
import { api, messageOf } from '../../lib/api.ts';
import { useApiForm } from '../../lib/use-api-form.ts';
import { AuthPage, TextLink } from './auth-page.tsx';

export function SignUpPage() {
  const [sentTo, setSentTo] = useState<string>();
  const { register, onSubmit, errors, error, busy } = useApiForm(
    signUpInput,
    { name: '', email: '', companyName: '', password: '' },
    async (values) => {
      await api.post('/auth/sign-up', values);
      setSentTo(values.email);
    },
  );

  if (sentTo) {
    return (
      <AuthPage title="Check your email" intro={`We sent a link to ${sentTo}. Open it within 24 hours to finish.`}>
        <SendVerificationAgain email={sentTo} />
        <p className="text-sm text-muted">
          Already verified? <TextLink to="/sign-in">Sign in</TextLink>
        </p>
      </AuthPage>
    );
  }
  return (
    <AuthPage
      title="Set up your company"
      intro="You will be the owner. Everyone else joins when you invite them."
    >
      <form onSubmit={(event) => void onSubmit(event)} noValidate className="space-y-5">
        {error && <Notice kind="error">{messageOf(error)}</Notice>}
        <Field label="Your name" autoComplete="name" error={errors.name?.message} {...register('name')} />
        <Field
          label="Company name"
          autoComplete="organization"
          error={errors.companyName?.message}
          {...register('companyName')}
        />
        <Field
          label="Work email"
          type="email"
          autoComplete="email"
          error={errors.email?.message}
          {...register('email')}
        />
        <Field
          label="Password"
          type="password"
          autoComplete="new-password"
          hint={`At least ${MIN_PASSWORD} characters. A few unrelated words work well.`}
          error={errors.password?.message}
          {...register('password')}
        />
        <Button type="submit" busy={busy} className="w-full">
          Create company
        </Button>
      </form>
      <p className="text-sm text-muted">
        Have an account? <TextLink to="/sign-in">Sign in</TextLink>
      </p>
    </AuthPage>
  );
}

export function SendVerificationAgain({ email }: { email: string }) {
  const [sent, setSent] = useState(false);
  const { onSubmit, error, busy } = useApiForm(emailInput, { email }, async (values) => {
    await api.post('/auth/verification-email', values);
    setSent(true);
  });
  if (sent) return <Notice>If that address still needs verifying, a new link is on its way.</Notice>;
  return (
    <form onSubmit={(event) => void onSubmit(event)} className="space-y-3">
      {error && <Notice kind="error">{messageOf(error)}</Notice>}
      <Button type="submit" look="plain" busy={busy}>
        Send the link again
      </Button>
    </form>
  );
}
