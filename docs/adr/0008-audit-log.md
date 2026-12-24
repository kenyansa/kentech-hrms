# 8. An audit log the application cannot rewrite

Date: 24 December 2026. Status: accepted.

## Context

Companies need to answer "who changed this, and when?", sometimes in a dispute. A log that the application can edit proves little, because a bug or a stolen session could change it.

## Decision

- `audit_log` holds who, what, which record, the values before and after, the request ID and the time.
- An entry is written in the same transaction as the change. Neither can exist without the other.
- The API's database user may add and read entries. It has no permission to change, delete or empty the table. The same goes for `sign_in_event`.
- Sign-ins have a table of their own. There are many more of them, and each person can see their own.
- Actions are named `thing.what_happened`, such as `user.roles_changed`.
- Passwords, tokens and sensitive fields never go in an entry. For a sensitive field, record that it changed, not its value.

## Consequences

- A bug in the application cannot remove history. Someone with the database owner's password still could, so keep that password off the web server.
- Users cannot be deleted while entries name them. Disable them instead.
- The one exception is a sign-up that nobody verified. It is removed with its entries, because no company ever existed.
- The table only grows. Deciding how long to keep entries is still open, as section 14 of the plan says.

## Turned down

- **Database triggers.** They catch every change, but do not know who is signed in or why something changed.
- **Event sourcing.** The leave ledger will work that way because balances need it. For everything else it is far more than the question requires.
- **An outside log service.** It would send personal data to one more company.
