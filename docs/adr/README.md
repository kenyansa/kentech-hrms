# Architecture decision records

Each record explains one decision that would be costly to reverse: what forced it, what we chose, what it costs, and what we turned down.

| # | Decision | Status |
|---|---|---|
| [1](0001-typescript-workspaces.md) | One TypeScript repository with shared rules | Accepted |
| [2](0002-company-isolation.md) | Company isolation in three layers | Accepted |
| [3](0003-roles-and-permissions.md) | Permissions with scopes, built-in roles in code | Accepted |
| [4](0004-sign-in-and-sessions.md) | Our own sign-in, with sessions in the database | Accepted |
| [5](0005-two-factor-and-encryption.md) | Authenticator apps, and encryption in the application | Accepted |
| [6](0006-route-list.md) | Every route in one list, one transaction per request | Accepted |
| [7](0007-postgres-and-express.md) | Express and PostgreSQL, without Redis | Accepted |
| [8](0008-audit-log.md) | An audit log the application cannot rewrite | Accepted |
| [9](0009-hr-gives-manager-role.md) | HR may give the Manager role | Accepted; amends 3 |
| [10](0010-dated-job-history.md) | Job changes are dated entries | Accepted |
| [11](0011-approvals.md) | One approval system for every kind of request | Accepted |
| [12](0012-files.md) | Uploaded files | Accepted |
| [13](0013-leave-ledger.md) | Leave balances from a ledger that is only added to | Accepted |
| [14](0014-claims-and-payments.md) | Claims lock once sent, payments are recorded and not made | Accepted |
| [15](0015-notifications-and-worker.md) | Emails wait in the database, a worker sends them | Accepted; extends 7 |
| [16](0016-reports.md) | One report engine, with the reader's own access | Accepted; amended by 18 |
| [17](0017-docker.md) | Docker Compose, one image for the API and the worker | Accepted |
| [18](0018-scheduled-reports.md) | Scheduled reports, attached only when nothing in them is private | Accepted; amends 16 |
| [19](0019-backups-and-monitoring.md) | Backups that restore themselves to prove they work | Accepted |
| [20](0020-custom-roles.md) | Which permissions a company can put in its own roles | Accepted; extends 3 |

**Adding one.** Copy the headings of an existing record and take the next number. Do not rewrite an accepted record when the decision changes: write a new one, and mark the old one "Replaced by ADR n".
