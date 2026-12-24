# 9. HR may give the Manager role

Date: 24 December 2026. Status: accepted. Amends [ADR 3](0003-roles-and-permissions.md).

## Context

Nobody can give a permission they do not hold. The Manager role includes approving claims, which HR does not hold, so only an owner could make someone a manager. Promotions are HR's daily work, and waiting for an owner each time is not practical.

## Decision

- Anyone who holds `user.invite` for the whole company may give or take away the **built-in** Manager role.
- Nothing else changes. HR still cannot give Finance, Auditor or Owner, and cannot add or remove HR admin on an existing user.
- A company's own copy of the Manager role is not covered, because it may hold anything.

`mayGive()` in `packages/shared/src/permissions.ts` holds the rule, so the browser and the API agree.

## Consequences

- HR can give someone `claim.approve` for their team without holding it. A manager's approval alone does not pay a claim: finance must still approve it.
- An HR admin could make a colleague a manager to approve something they want. The audit log names whoever changed the role.

## Turned down

- **Giving HR `claim.approve`.** HR would then see and approve claims, which the plan keeps with managers and finance.
- **Letting HR give any role.** HR could then make a new owner.
