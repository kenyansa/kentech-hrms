# 15. Emails wait in the database, and a worker sends them

Date: 24 December 2026. Status: accepted. Extends ADR 7.

## Context

An email sent during a request can fail after the change is saved, or go out for a change that was undone. Reminders, expiring documents and large reports also need something that runs without a person.

## Decision

- **Outbox.** `queueEmails()` and `notify()` write rows in the same transaction as the change. Either both exist or neither does.
- **Worker.** A second process, `apps/api/src/worker.ts`, uses the same code. It sends emails, makes large reports and runs daily jobs. PostgreSQL hands each row to one worker, so several can run.
- **Retries.** After 1, 5 and 15 minutes, then 1, 4, 8 and 12 hours. After that it is marked as failed.
- **Privacy.** The text is encrypted while it waits and erased once sent. Emails and notifications say that a leave request needs a decision, never which kind of leave. They hold no ID numbers, bank details or reasons.
- **Preferences.** People can turn off news about their own requests. Requests that wait for them and security messages always arrive.
- **Daily jobs** run once a day for each company, by the calendar of its time zone. Each is safe to repeat. They credit leave, remind approvers after two and five working days, warn about documents at 60, 30 and 7 days and about contracts and probation at 30, and delete what is no longer needed: report files after 7 days, email records after 30, read notifications after 180.

## Consequences

- The worker must be running. If it stops, emails and reminders wait, and nothing is lost.
- An email can arrive twice, if the worker stops between sending it and writing that down. Losing one is worse.
- In the app, new notifications show within a minute, not at once.

## Turned down

- **Redis and a queue library.** Another service to run and back up, and it cannot share a transaction with the change.
- **Cron on the server.** It cannot retry one email, and each company has its own midnight.
