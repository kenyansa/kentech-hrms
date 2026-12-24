# 7. Express and PostgreSQL, without Redis

Date: 24 December 2026. Status: accepted.

## Context

The long-term blueprint suggests NestJS, Redis and BullMQ. Release 1 has 4.5 days and one developer, and `fish-point` already has working Express code for sign-in, email and tests.

## Decision

- **Express 5** for the API. It passes errors from async handlers to one error handler.
- **PostgreSQL 16 or later with Prisma** for everything that is stored, including attempt limits. Background jobs will use tables in the same database.
- One application split into modules (`auth`, `users`, `audit` and so on). A module changes another module's tables only through that module's code.
- Local development uses the PostgreSQL already on the computer. Docker is not needed.

## Consequences

- One service to run, back up and watch.
- A job or email can be saved in the same transaction as the change that caused it. With Redis, a crash between the two could lose one of them.
- Attempt limits work with several copies of the API running, at the cost of a write for each attempt.
- PostgreSQL handles far more jobs than HR work creates. If reports or payroll outgrow it, move only that work.
- Without NestJS, structure depends on our own rules. ADR 6 and the lint rules enforce the important ones.

## Turned down

- **NestJS.** A good fit for a larger team. It would mean rewriting the code we are reusing.
- **Redis with BullMQ.** Faster, but adds a service, and work can no longer share a transaction with the data.
- **Serverless hosting.** Scheduled reports and daily leave credits need a worker that is always on.
