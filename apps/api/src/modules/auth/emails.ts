import type { Email } from '../../lib/email.ts';

interface Person {
  name: string;
  email: string;
}

const letter = (to: Person, subject: string, ...lines: string[]): Email => ({
  to: to.email,
  subject,
  text: [`Hello ${to.name},`, ...lines].join('\n\n'),
});

export const verifyEmail = (to: Person, companyName: string, link: string) =>
  letter(
    to,
    'Verify your email for KenTech HRMS',
    `Someone signed up ${companyName} on KenTech HRMS with this address. If it was you, open this link to verify it. It works once, within 24 hours:`,
    link,
    'If it was not you, ignore this email.',
  );

export const alreadyRegisteredEmail = (to: Person, signInUrl: string) =>
  letter(
    to,
    'You already have a KenTech HRMS account',
    'Someone tried to sign up with this address, which already has an account. If it was you, sign in or choose "Forgotten password" here:',
    signInUrl,
    'If it was not you, you do not need to do anything.',
  );

export const resetEmail = (to: Person, link: string) =>
  letter(
    to,
    'Reset your KenTech HRMS password',
    'Open this link to choose a new password. It works once, within one hour:',
    link,
    'If you did not ask for this, ignore this email. Your password stays the same.',
  );

export const invitationEmail = (to: Person, from: string, companyName: string, link: string) =>
  letter(
    to,
    `Join ${companyName} on KenTech HRMS`,
    `${from} has invited you to ${companyName} on KenTech HRMS. Open this link to choose your password. It works once, within three days:`,
    link,
    'If you were not expecting this, ignore this email.',
  );

export const passwordSetEmail = (to: Person) =>
  letter(
    to,
    'Your KenTech HRMS password was set',
    'The password for your account has just been set. If this was not you, reset it now and tell your HR team.',
  );

export const twoFactorOnEmail = (to: Person) =>
  letter(
    to,
    'Two-factor login is on',
    'Your KenTech HRMS account now asks for a code from your authenticator app. If you did not do this, tell your HR team straight away.',
  );

export const twoFactorResetEmail = (to: Person, by: string) =>
  letter(
    to,
    'Your two-factor login was reset',
    `${by} removed the authenticator app from your KenTech HRMS account and signed you out everywhere. You can set up a new one when you next sign in.`,
    'If you did not ask for this, tell your HR team straight away.',
  );
