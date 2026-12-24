<p align="center"><img src="brand/logo.svg" alt="KenTech Softwares HRMS: where happy teams thrive" width="300"></p>

An HR system for several companies. Each company signs up, invites its people, and gives each one a role that decides what they can see and do.

**Built so far:** sign-up, email verification, sign-in, password reset, two-factor login, invitations, roles with scopes, sign-in history, the audit log, branches and departments, employee records with dated job history, the directory and org chart, documents, beneficiaries, approvals, leave, expense claims and their payments, notifications by app and email, reports with Excel and PDF, and a report builder.

## Run it with Docker

The quickest way. You need Docker and Node.js 24, and nothing else.

```sh
npm run docker:setup    # writes .env.docker, with new passwords
npm run docker          # builds and starts everything; the first time takes a few minutes
npm run docker:sample   # optional: a company of 200 made-up people, with a login for each role
```

The app is at http://localhost:8080, and its emails at http://localhost:8025. `npm run docker:logs` follows the logs, and `npm run docker:stop` stops it and keeps the data.

**On a server.** Point a domain name at it, open ports 80 and 443, and run `npm run docker:setup -- hr.example.com`. Fill in your email provider in `.env.docker`, then `npm run docker`. The certificate is automatic. To update, pull the new code and run `npm run docker` again.

**Back up** all three, and try restoring them before you need to:

```sh
docker compose --env-file .env.docker exec -T db pg_dump -U postgres -Fc hrms > hrms.dump
docker compose --env-file .env.docker cp api:/data/files ./files-backup
```

The third is `ENCRYPTION_KEY` in `.env.docker`. Keep it apart from the others: without it the data cannot be read, and with it a stolen backup can.

## Run it for development

You need Node.js 24 and PostgreSQL 16 or later.

```sh
npm install
npm run db:setup     # creates .env and two databases; asks for your sudo password
npm run db:migrate
npm run dev          # the API, the worker that sends emails, and the web app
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
| `apps/api` | Express API, background worker and database migrations |
| `apps/web` | React app |
| `packages/shared` | Rules used by both: input checks, permissions |
| `e2e` | Browser tests |
| `docker` | Settings for Caddy and a new database |
| `brand` | The logo. `npm run logo` draws it again |
| `docs/adr` | Why the system is built this way |
