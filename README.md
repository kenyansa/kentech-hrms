<p align="center"><img src="brand/logo.svg" alt="KenTech Softwares HRMS: where happy teams thrive" width="300"></p>

An HR system for several companies. Each company signs up, invites its people, and gives each one a role that decides what they can see and do.

**Built so far:** sign-up, email verification, sign-in, password reset, two-factor login, invitations, roles with scopes, sign-in history, the audit log, branches and departments, employee records with dated job history, the directory and org chart, documents, beneficiaries, approvals, leave, expense claims and their payments, notifications by app and email, reports with Excel and PDF, a report builder, reports sent on a schedule, roles of a company's own, and nightly backups.

<p align="center"><a href="https://kenyansa.github.io/kentech-hrms/#demo"><b>▶ Watch the 4-minute demo</b></a> · <a href="https://kenyansa.github.io/kentech-hrms/">Project page</a> · <a href="#how-it-works-module-by-module">Screenshots</a></p>

[![The home page of an HR admin: their leave, who is away today, and figures for the company](site/images/home.webp)](https://kenyansa.github.io/kentech-hrms/)

## How it works, module by module

The companies and people shown are made up.

### People, directory and documents

HR keeps one record for each employee. A change of job has a date, so the record can show what was true on any day. Employees send their documents from their own profile, and HR checks them.

| | |
|---|---|
| ![The list of employees, with search and filters](site/images/people.webp)<br>**People:** search, and filter by department, branch, status or contract | ![Job history, with the department someone was in on 20 November](site/images/history.webp)<br>**Job history:** the answer for any date |
| ![The org chart, opened at Finance](site/images/org-chart.webp)<br>**Org chart:** who reports to whom | ![An employee's documents, with one verified and four still needed](site/images/documents.webp)<br>**Documents:** what is verified, and what is still missing |

### Leave

An employee asks from a phone, and sees what will be left before sending. Their manager decides. Only working days count, without holidays.

| | |
|---|---|
| ![Who is away in December](site/images/away.webp)<br>**Who is away:** colleagues see that someone is away, not why | ![The leave balances of everyone](site/images/balances.webp)<br>**Balances:** to use, booked and waiting |

### Expense claims and payments

An employee adds a photo of each receipt. The manager approves, then Finance, who can allow less and say why. The company pays outside the system, and someone who did not approve the claim records the payment.

| | |
|---|---|
| ![A paid claim, with less allowed for a dinner over the limit](site/images/claim.webp)<br>**A claim:** 2,000 of 2,500 allowed, with the reason | ![Nine approved claims, chosen to be paid together](site/images/payments.webp)<br>**Payments:** approved claims, paid in one batch |

### On a phone

Every screen works on a phone, and people are told about each step in the app and by email.

| | | |
|---|---|---|
| ![Asking for leave](site/images/phone-leave.webp)<br>**Asking for leave** | ![A claim, after it was paid](site/images/phone-claim.webp)<br>**A claim** | ![Notifications about leave and a claim](site/images/phone-notifications.webp)<br>**Notifications** |

### Reports

Ready-made reports and a builder, on screen, in Excel or PDF, or sent by email on a schedule. Each person who opens a report sees only the people they may see.

| | |
|---|---|
| ![The employee list, filtered to Finance](site/images/report.webp)<br>**A ready-made report** | ![The report builder](site/images/builder.webp)<br>**The report builder** |

### Settings and control

| | |
|---|---|
| ![Leave rules for each kind of leave](site/images/leave-rules.webp)<br>**Leave rules:** days, pay and carry-over | ![Approval steps for claims and leave](site/images/approval-steps.webp)<br>**Approval steps:** who approves what, in order |
| ![Roles, with what each may do](site/images/roles.webp)<br>**Roles:** what each may do, and for whom | ![The audit log](site/images/audit-log.webp)<br>**Audit log:** who did what, and when |

## Run it with Docker

The quickest way. You need Docker and Node.js 24, and nothing else.

```sh
npm run docker:setup    # writes .env.docker, with new passwords
npm run docker          # builds and starts everything; the first time takes a few minutes
npm run docker:sample   # optional: a company of 200 made-up people, with a login for each role
```

The app is at http://localhost:8080, and its emails at http://localhost:8025. `npm run docker:logs` follows the logs, and `npm run docker:stop` stops it and keeps the data.

**On a server.** Point a domain name at it, open ports 80 and 443, and run `npm run docker:setup -- hr.example.com`. Fill in your email provider in `.env.docker`, then `npm run docker`. The certificate is automatic. To update, pull the new code and run `npm run docker` again.

**Before real people use it:**

1. Keep a copy of `ENCRYPTION_KEY` from `.env.docker` somewhere safe, apart from the backups. Without it, ID and bank numbers cannot be read.
2. Get the backups off the server. Set `BACKUP_DIR` in `.env.docker` to a folder on another disk (`sudo chown 1000:1000` it), or copy that folder elsewhere every day, encrypted.
3. Point an uptime service at `https://hr.example.com/api/health/background`. It answers 503 and says what stopped if emails, reports, daily jobs or backups do.

| Command | Does |
|---|---|
| `npm run docker:backup` | A backup now. One is made every night at 02:00 Kenyan time anyway, checked by restoring it, and kept for 30 days |
| `npm run docker:restore -- latest` | Stops the app and puts a backup in place, or name one, such as `2026-12-24T23-00-05Z`. Then `npm run docker` starts it again. The database that was there is renamed, not deleted |
| `npm run docker:suspend -- owner@example.com` | Shuts that person's whole company out. Add `--resume` to let it back in |

**To move to a new server**, run `docker:setup` there, put the old `ENCRYPTION_KEY` in its `.env.docker`, set `BACKUP_DIR` to a copy of the backups, then restore and start.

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
| `docker` | Settings for Caddy and a new database, and the backup program |
| `brand` | The logo. `npm run logo` draws it again |
| `site` | The project page, screenshots and demo video |
| `docs/adr` | Why the system is built this way |
