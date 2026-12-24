# 3. Permissions with scopes, built-in roles in code

Date: 24 December 2026. Status: accepted. Amended by [ADR 9](0009-hr-gives-manager-role.md), extended by [ADR 20](0020-custom-roles.md).

## Context

"Can approve leave" is not enough. A manager approves leave for their team, and HR for the whole company. Companies also want roles of their own. Section 3 of the plan sets the rules, including that nobody can give away more than they hold.

## Decision

- A **permission** is an action, such as `leave.approve`. The list is a constant in `packages/shared/src/permissions.ts`, so a misspelt permission does not compile.
- A **scope** says whose records it covers: `own`, `team`, `department`, `branch` or `company`.
- A **role** is a set of permission and scope pairs. Someone with several roles can reach every record that any of them covers.
- `team` does not include yourself. This is what stops a manager approving their own leave through their Manager role.
- **Built-in roles take their permissions from code.** The database stores only a row with the role's key, for each company. Custom roles store their permissions in `role_permission`.
- Permissions are worked out again on every request. Nothing is kept in the session, so a change of role applies at once.
- `route()` checks that the person holds the permission in some scope. The module then uses `covers()` to apply the scope to records, and answers `404` for a record outside it.
- `holdsAll()` decides whether someone may give a role. Only `company` counts as wider than another scope.

## Consequences

- A new permission in a built-in role reaches every company when the code is deployed, with no data to update.
- A release can widen a built-in role in every company at once, so changes to that file need a careful review.
- **HR cannot make someone a Manager, Finance or Auditor.** Those roles include claim or audit permissions that HR does not hold. Under the rule that nobody gives more than they hold, only an owner can do it.
- Only owners may change, disable or reset another owner. Changes to users lock the company row and take turns, so two owners cannot remove each other at the same moment and leave none.

## Turned down

- **Copying built-in permissions into every company's rows.** Every release that adds a permission would need a data migration, and a missed one would leave companies different from each other.
- **Fixed roles only** (`if role === 'hr'`). It cannot express scopes or custom roles.
- **A policy engine such as Casbin or OPA.** Powerful, but the rules here fit in one file that anyone can read.
