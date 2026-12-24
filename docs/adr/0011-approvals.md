# 11. One approval system for every kind of request

Date: 24 December 2026. Status: accepted.

## Context

Changes of details, leave and claims all need approval, in one to three steps that each company chooses. People change managers, go away and leave while requests are waiting. Writing this three times would give three different sets of mistakes.

## Decision

- `modules/approvals/engine.ts` handles steps, decisions and who may act. It does not know what is being approved. `kinds.ts` has one entry for each kind: how to describe it, what to show an approver, and what to do once it is approved.
- Saving a workflow makes a new version. A request finishes on the version it started with.
- Who can approve is worked out when it is asked, and not stored. A new manager sees waiting requests at once, and someone disabled or suspended stops seeing them.
- Nobody approves their own request, whether as approver, stand-in or by moving it to someone. If a step has nobody left, it goes to HR, then to the owners. An only owner may decide their own, and the record says so.
- A stand-in acts only between their two dates. The record names both people. They can see the request and nothing else about the person.
- A decision names the step it is for and locks the request. If two arrive together, the second is refused.
- The approved change is made in the same transaction as the last approval, so neither can happen alone.
- A request that is sent back starts again from the first step, because it may have changed.
- Approvers without `employee.read_sensitive` see that a sensitive detail would change, but not its value. When others see it, that is logged.

## Consequences

- A new kind of request needs a table for its data, an entry in `kinds.ts` and a starting workflow for each company.
- Listing an inbox works out the approvers of every open request in the company. That is quick for hundreds. If a company ever has many thousands open at once, it will need an index of who is waiting.
- Reminders about waiting requests need the background worker, on day 4.

## Turned down

- **Storing the approver on each request.** Every change of manager, role, status or absence would have to update waiting requests, and one missed case leaves a request stuck.
- **A ready-made workflow engine.** They are built for far more than three steps in a row and would add a second place where permissions are decided.
