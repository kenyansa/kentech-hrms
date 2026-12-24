# 4. Our own sign-in, with sessions in the database

Date: 24 December 2026. Status: accepted.

## Context

Disabling someone must end their access at once. Accounts that can see other people's records should not stay open on an unattended computer. The `fish-point` project already has tested code for sign-in, reset links and two-factor login.

## Decision

**Sessions**

- A session is a random 256-bit token in a cookie that is `HttpOnly`, `SameSite=Strict` and, in production, `Secure`. The database keeps only its SHA-256 hash.
- A session lasts 12 hours. For anyone with more than the Employee role it also ends after 30 minutes without activity.
- Every change must also come from our own address, checked through the `Origin` header.

**Passwords**

- At least 12 characters, and not a common one. No rules about symbols, which push people towards `Password123!`.
- Stored with Argon2id.

**Not revealing who has an account**

- Sign-up, sign-in and password reset answer the same whether or not the address is registered.
- For an unknown address, sign-in checks the password against a dummy hash, so it takes about as long.
- Reset emails are looked up and sent after the reply. The owner of an address that is already registered hears about a second sign-up by email.

**Links in emails**

- Each works once: 24 hours to verify, 3 days to join, 1 hour to reset. Only the hash is stored.
- The token comes after `#` in the address, so it never reaches server logs.
- The verification page asks for a click, because some email scanners open links by themselves.
- Setting a new password ends every session, and the next sign-in still needs the second factor.

**Unverified sign-ups cannot hold an address.** Signing up again replaces an unverified sign-up. An invitation replaces one that is more than a day old. Otherwise, anyone could block a stranger's address by signing up with it.

**Attempt limits.** 10 failures in 15 minutes, for each account and each network address. They are counted in the database before the check, so attempts sent together cannot slip through, and successes are taken back off.

## Consequences

- Disabling a user, changing a role or suspending a company takes effect on the next request.
- Every request reads the session and roles from the database. That is a few quick lookups, and accepted for now.
- Someone who keeps guessing can lock an account's sign-in for 15 minutes. A slower limit would only help the guesser.
- We maintain security code ourselves, so the tests in `auth.test.ts` matter more than most.
- HR learns that an address is in use when an invitation is refused. The plan does not promise otherwise.

## Turned down

- **JWTs without a session table.** They cannot be cancelled early without a list of cancelled tokens, which is a session table again.
- **Auth0, Clerk and similar.** Quick to start, but they charge per user, hold personal data in another country, and make company isolation depend on two systems.
- **Codes by SMS.** They cost money for each sign-in and can be stolen by taking over the phone number.
