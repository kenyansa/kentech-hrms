# KenTech HRMS

HR system for several companies. `plan.md` is the spec (kept locally, not in this repository). `docs/adr/` explains why things are the way they are: read the matching ADR before changing sign-in, permissions, company isolation, routes, the audit log, job history, approvals, files, leave, claims, notifications, reports, schedules, roles, backups or Docker.

## Rules

- **TypeScript only**, strict, including scripts and config. No JavaScript or shell scripts. No `any`. Import with the `.ts`/`.tsx` extension. SQL belongs in migrations.
- **Company data only through `withCompany`.** Take `company_id` from the session, never from the request.
- **Every API route uses `route()` or `publicRoute()`** and joins the list in `apps/api/src/app.ts`. Adding a public route means changing the list in `every-route.test.ts` on purpose.
- **A new table needs** `company_id`, foreign keys that include it, row-level security, a policy, and only the grants it needs. Copy the first migration.
- **Never edit a migration that has been pushed.** Add a new one.
- **People's records go through `employeesFor()`**, or a `Resource` on the route. It turns someone's scopes into a filter. For what was true on a date, use `jobsOn()`.
- **Leave days are whole hundredths**, and all leave arithmetic is in `modules/leave/rules.ts`. Call `settleLeave()` before adding to the ledger.
- **Check input with Zod.** Schemas used by both sides live in `packages/shared`. A form sends the checked value, so a schema must accept its own output.
- **Tell people with `notify()`, or `queueEmails()` for an email alone**, inside the transaction. Only the worker sends. Daily jobs must be safe to repeat.
- **Reports read through a dataset** in `modules/reports/datasets.ts`, with its permission. Mark private fields `secret`, and those that must not be emailed `inside`.
- **A new permission** needs a line in `packages/shared/src/roles.ts` before companies can give it.
- **Record every change** with `audit()`, in the same transaction.
- **Never log or email** passwords, tokens, ID numbers, bank details or medical reasons. Store sensitive fields with `encrypt()`.
- Money is whole cents: `parseMoney()` and `formatMoney()`. Times are UTC in the database and shown in the company's time zone.
- Plain, short English in the interface. WCAG 2.2 AA. Every screen must work on a phone.
- Comments say why, not what.

## Commands

`npm run dev` · `typecheck` · `lint` · `test` · `test:e2e` · `db:migrate` · `db:sample` (200 made-up people) · `mail` (latest development email) · `docker:setup`, `docker`, `docker:stop`, `docker:logs`, `docker:sample`, `docker:backup`, `docker:restore`

Before saying something is done, run `typecheck`, `lint` and `test`; also `test:e2e` if a screen changed. `test` and `test:e2e` share a database, so run one at a time.

## Making changes

- Behaviour changes come with a test. Permission and isolation tests are never weakened to make something pass.
- A decision that is costly to reverse gets an ADR in `docs/adr`.
- Commit messages: `feat:`, `fix:`, `docs:`, `chore:` and what changed, in plain words.
- The GitHub repository is public. Never commit `.env`, `.env.docker`, real personal data or `plan.md`.
