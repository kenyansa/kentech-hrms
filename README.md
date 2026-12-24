<p align="center"><img src="brand/logo.svg" alt="KenTech Softwares HRMS: where happy teams thrive" width="300"></p>

An HR system for several companies. Each company signs up, invites its people, and gives each one a role that decides what they can see and do.

**Built so far:** sign-up, email verification, sign-in, password reset, two-factor login, invitations, roles with scopes, sign-in history, the audit log, branches and departments, employee records with dated job history, the directory and org chart, documents, beneficiaries, approvals, and leave. Claims, notifications and reports come next.

## Run it on your computer

You need Node.js 24 and PostgreSQL 16 or later.

```sh
npm install
npm run db:setup     # creates .env and two databases; asks for your sudo password
npm run db:migrate
npm run dev
```

Open http://localhost:5174 and set up a company. Emails are saved in `var/mail` instead of being sent. To see the latest one, with its link:

```sh
npm run mail
```

To try it with 200 made-up people, run `npm run db:sample`. It prints a login for each role.

`db:setup` uses `sudo -u postgres psql`. If your PostgreSQL works differently, give your own command: `PG_ADMIN="psql -h localhost -U postgres" npm run db:setup`

Keep a copy of `ENCRYPTION_KEY` from `.env`. Without it, encrypted data cannot be read.

## Check it

| Command | Checks |
|---|---|
| `npm run typecheck` and `npm run lint` | Types and code rules |
| `npm test` | Rules, API, permissions and company isolation |
| `npm run test:e2e` | Whole journeys in a browser, at computer and phone sizes. Once first: `npx playwright install chromium` |

`npm test` and `npm run test:e2e` share the test database, so run one at a time.

## Where things are

| Folder | Holds |
|---|---|
| `apps/api` | Express API and database migrations |
| `apps/web` | React app |
| `packages/shared` | Rules used by both: input checks, permissions |
| `e2e` | Browser tests |
| `brand` | The logo. `npm run logo` draws it again |
| `docs/adr` | Why the system is built this way |
