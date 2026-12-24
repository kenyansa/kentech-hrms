# 1. One TypeScript repository with shared rules

Date: 24 December 2026. Status: accepted.

## Context

One developer builds the system with an AI coding agent. The browser and the API must agree on what a valid email, password, leave request or permission is. When those rules are written twice, they drift apart, and the browser promises something that the API refuses.

## Decision

- One repository with npm workspaces: `apps/api`, `apps/web` and `packages/shared`.
- TypeScript everywhere, including scripts, tests and configuration. ESLint reports any JavaScript file as an error.
- `packages/shared` holds Zod schemas, permission rules and other plain functions without database or browser access. Both apps import its source directly, so it has no build step.
- Strict checks, plus `noUncheckedIndexedAccess`, which makes "this item may be missing" visible.
- Node 24 runs the helper scripts as they are. `tsx` runs the API, because Prisma's generated client uses TypeScript features that Node does not strip by itself.
- SQL is allowed only in migrations and in the few queries Prisma cannot express.

## Consequences

- Changing a rule in `packages/shared` changes both sides at once, and the type checker lists every place affected.
- The browser downloads the shared rules, so nothing secret may go in that package.
- Types do not check data that arrives at run time. Zod does that at the edges.

## Turned down

- **Separate repositories.** Every change to a rule would need two coordinated releases.
- **A build step for the shared package.** It adds a watcher and stale output, and nobody outside this repository uses the package.
- **Generating a client from an OpenAPI file.** Useful once other people call the API. Until then it is one more thing to keep up to date.
