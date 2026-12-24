# 2. Company isolation in three layers

Date: 24 December 2026. Status: accepted.

## Context

One installation holds the ID numbers, bank details and medical certificates of many companies' employees. Showing one company's data to another would be the worst failure this system can have. The usual protection, `WHERE company_id = ?` in every query, fails the first time someone forgets it.

## Decision

Three layers, each of which works if the others fail.

1. **The API** takes the company from the session, never from the request.
2. **Foreign keys** include `company_id`. The database refuses, for example, to give a user a role that belongs to another company, even for a user with full access.
3. **Row-level security (RLS)** on every table with company data. A policy compares `company_id` with the setting `app.company_id`. If the setting is missing, it is null, which matches nothing.

How it fits together:

- `withCompany(companyId, work)` in `apps/api/src/lib/db.ts` opens a transaction, sets the company for that transaction only, and runs `work`. Because the setting ends with the transaction, a pooled connection cannot carry it to the next request.
- There are two database users. `hrms_owner` owns the tables and runs migrations. The API connects as `hrms_app`, which owns nothing and cannot bypass RLS.
- `hrms_app` gets the least each table needs. It cannot delete a company or a user.
- Sign-in and email links start before the company is known. Four functions run as the owner for this: `find_login`, `find_session`, `find_email_link` and `discard_unverified_sign_up`. The first three return IDs only; everything else is then read under RLS.
- A lint rule stops modules from importing the unrestricted `db` client. The exception is `accounts.ts`, which needs it for sign-up.

`rate_limit` has no company and no RLS. It counts attempts made before anyone is known, and its keys are hashed.

## Consequences

- A forgotten filter returns no rows instead of another company's rows.
- `test/isolation.test.ts` reads the database catalogue and fails if any table lacks RLS or its policy. A new table cannot be missed.
- Every new table needs hand-written SQL in its migration for RLS and grants. Prisma does not generate it.
- Every request for company data uses a transaction, which holds a connection while it runs. Slow work, such as password hashing or sending email, stays outside.
- Work across companies must go one company at a time. That is intended.
- The connection is fixed to UTC. The database driver sends dates in UTC without saying so, and a server set to Nairobi time reads them three hours out. This happened during development: one-hour links had expired before they were sent. A test now covers it.

## Turned down

- **A database per company.** The strongest separation, but each migration would run once per company, and small customers would cost as much as large ones.
- **A schema per company.** The same migration problem, and a wrong `search_path` fails silently.
- **Filters added by the ORM.** They protect only the queries that go through them, not raw SQL or links between records.
