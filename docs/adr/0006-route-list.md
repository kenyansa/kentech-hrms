# 6. Every route in one list, one transaction per request

Date: 24 December 2026. Status: accepted.

## Context

The usual way to protect a route is to remember to add a check to it. One forgotten check is enough to leak data. The plan asks for a test that covers every route, and that new routes join automatically.

## Decision

- A route is data: `route(method, path, access, handler, resource?)`. `access` has no default. It is `password`, `signed-in` or a permission. A public route needs a different function, `publicRoute`.
- `apps/api/src/app.ts` mounts the list of routes and nothing else, except the health check.
- `test/every-route.test.ts` reads the same list and calls each route without a session, without the second factor, without the permission, from another company and from another website. The public routes are written out in the test, so opening one takes a deliberate change.
- A path with `:id` must name its `resource`. The wrapper finds that record under RLS and answers `404` before the handler runs. A new kind of resource does not compile until the test has an example of it.
- A handler runs inside one transaction, limited to the user's company. It returns its answer, which is sent only after the commit. Emails go in `afterCommit`.

## Consequences

- A route without a decision about access cannot be written.
- The browser never hears "done" about something that was rolled back.
- When an error undoes the transaction but a record must survive, such as a wrong code in the sign-in history, it needs a transaction of its own.
- If the server stops between the commit and the email, the email is lost. People can ask for another link or invitation. The email outbox planned for day 4 closes this gap.
- The test proves that a permission is needed, not that its scope is applied to records. Each module tests its own scopes.

## Turned down

- **Express middleware on each router.** Nothing notices when it is missing.
- **NestJS guards and decorators.** They solve the same problem with a framework we chose not to use (ADR 7).
