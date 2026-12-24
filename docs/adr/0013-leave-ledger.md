# 13. Leave balances come from a ledger that is only added to

Date: 24 December 2026. Status: accepted.

## Context

A leave balance changes every month without anyone doing anything, and also when days are taken, given, carried over or expire. HR records some of this late. People ask why their balance is what it is, and what it will be in August. A stored number cannot answer either, and two changes at once can corrupt it.

## Decision

- **The ledger.** `leave_ledger` has one row for each change, and the application can only add rows. A balance on a day is the sum of the rows dated up to that day.
- **One calculation.** `modules/leave/rules.ts` is arithmetic with no database. The same function gives today's balance, a future one, and the check on a new request, so they cannot disagree. Days are whole hundredths.
- **Each row says what it is about**, such as `month:2026-04-01` or `taken:<request>:<year>`, with a sequence number. Together they are unique, so nothing is credited twice. A correction is a new row for the same thing.
- **Expiry and year end are worked out again each time.** If leave from December is recorded in January, the next run adds rows that correct what expired or was carried over.
- **Reading never needs the ledger to be up to date.** Credits that are due but not written yet are included in the answer. Anything that changes someone's leave first writes them and locks that person, so two requests at once take turns.
- **Policies have versions with a start date** and are never edited. Days already earned stay.
- **Booking ahead** counts days earned by then, and is refused if any later booking would be left short.
- **Overlaps** are refused by the database as well, with an exclusion constraint. It counts half days.
- **Maternity and similar leave** is checked for each request and has no ledger.
- **Privacy.** Colleagues see that someone is away, not why. Only the employee and HR can open an attached document. Messages are encrypted.

## Consequences

- Nothing depends on a nightly job being on time. The worker on day 4 only needs to call `settleLeave`.
- A credit is final once written. Changing someone's department or policy does not change past credits, and HR adjusts the balance if it should.
- Working out 200 people takes about a tenth of a second. Writing their credits for the first time takes a few seconds, because it covers every year they have worked. The worker must do it in batches, or a company with more than about a thousand people would run out of time.
- The leave year cannot move once leave is recorded.
- Someone added with an old start date shows everything earned since, as if they had never taken leave. HR sets an opening balance, which replaces what came before.
- PostgreSQL needs its `btree_gist` extension, which comes with it. The owner of the database can turn it on.

## Turned down

- **A balance column.** Quick to read, but it cannot explain itself or be corrected safely.
- **Only calculating, with no rows.** A change to a policy or a person's department would change the past.
- **Approval before cancelling leave that has not started.** Managers would have to approve someone coming to work.
