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

/** Never says what the details are. */
export const paymentAskedEmail = (to: Person) =>
  letter(
    to,
    'Someone asked to change your payment details',
    'A request to change where you are paid was sent from your KenTech HRMS account. HR will check it.',
    'If this was not you, tell HR straight away and reset your password.',
  );

export const paymentChangedEmail = (to: Person) =>
  letter(
    to,
    'Your payment details have changed',
    'The details of where you are paid have been changed in KenTech HRMS.',
    'If you did not expect this, tell HR straight away.',
  );
