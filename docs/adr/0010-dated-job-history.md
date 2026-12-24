# 10. Job changes are dated entries

Date: 24 December 2026. Status: accepted.

## Context

HR often records a change after it happened: a transfer from the first of the month is entered on the tenth. Leave, claims and reports then need to know what was true on a given day, not only what is true now. The audit log cannot answer this, because it records when someone typed a change and not when it took effect.

## Decision

- Five fields have dated history: status, branch, department, job title and manager. Each change adds a row to `job_history` with the field, the date it takes effect, the old and new values, the reason and who made it.
- The value on a day is the newest entry dated on or before that day. `jobsOn()` in `apps/api/src/modules/people/job.ts` answers this for one person or many.
- `employee` also holds today's values, written in the same transaction, so lists and permission checks stay quick.
- The first entries are dated from the start date, so every day of employment has an answer.
- A change may be dated from the start date up to today, but not before the latest entry for the same field.
- A rehire continues the same record. The start date moves, and the first period stays in the history.
- Changes that touch the reporting line lock the company's row, so two at the same moment cannot create a loop.

## Consequences

- Correcting an old entry means adding a new one. Nothing is rewritten.
- A change cannot be entered ahead of time yet. That needs something to apply it on the day, which arrives with the background worker on day 4.
- Values are stored as IDs, so a renamed department shows its new name in old entries.
- Any new code that needs someone's department on a date must use `jobsOn()`, not the employee row.

## Turned down

- **A full copy of the employee for every change.** It repeats sensitive data and makes "what changed" hard to read.
- **Start and end dates on every row.** Two dates must then agree with each other, and a gap or overlap becomes possible.
- **Allowing changes before an existing entry.** Today's value would no longer be the last one entered, which surprises people more than the refusal does.
