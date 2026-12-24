# 20. Which permissions a company can put in its own roles

Date: 24 December 2026. Status: accepted. Extends [ADR 3](0003-roles-and-permissions.md).

## Context

ADR 3 made room for custom roles. A screen that offers every permission with every scope would let people build roles that look right and are not: leave without the people it belongs to, or a permission for one team that the API only checks for the whole company.

## Decision

- `packages/shared/src/roles.ts` lists what can be given, with a plain name, the scopes it can have, and what else it needs. The form and the API both check it.
- **Some permissions cover the whole company or nothing**: changing records, checking documents, adjusting leave, deciding amounts, paying, settings, access and the audit log. A smaller scope for one of them is added only together with a test that every route honours it.
- **Asking for leave and claiming are left out.** Everyone has them through the Employee role, for themselves alone.
- **Nobody can make or change a role that holds more than they do**, before or after the change.
- Built-in roles cannot be changed, only copied. A role that someone has, or that an approval step has used, cannot be deleted.
- A change works from the next request, and is in the audit log with the old and new permissions.

## Consequences

- Anyone with a custom role needs two-factor login, like all roles but Employee.
- A new permission needs a line in that file before companies can give it. Until then only built-in roles have it.

## Turned down

- **Changing built-in roles.** Each release may add to them, and it could not tell a choice from an old version.
