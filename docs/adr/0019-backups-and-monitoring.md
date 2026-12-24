# 19. Backups that restore themselves to prove they work

Date: 24 December 2026. Status: accepted.

## Context

The system holds records that companies must keep for years. Backups usually fail quietly: they stop, or turn out not to restore on the day they are needed. The same is true of the worker: if it stops, the app still looks fine while no email leaves.

## Decision

- **A `backup` container** makes a copy every night at 02:00 in Kenya and keeps 30 days. A night when the server was off is made up for as soon as it is back.
- **Database first, then files.** A file is always saved before the row that names it, so the copy never names a file it lacks. Files never change, so each is stored once for all backups. That also covers a file someone deletes by mistake.
- **Each backup is restored before it counts.** It goes into a new, empty database that the app cannot reach, and every file it names is looked for, and new ones compared with their fingerprint. Only then does it get its name and is an old one deleted. If a file is lost, the backup is kept, because it is still the best there is, but the health check does not count it.
- **A restore never overwrites.** The backup is restored and checked beside the live database, which is then renamed and kept.
- **`/api/health/background`** answers 503 when emails, reports, daily jobs or backups have stopped, or an email has waited for an hour. It names what is late and nothing about any company. An uptime service that reads it is the alarm, and works even if the whole server is down.
- **CI** makes a backup, deletes the database and files, restores, and signs in.

## Consequences

- Backups are on the same disk until `BACKUP_DIR` points elsewhere or something copies them away. A burnt server takes both. This is the owner's to set up, because it depends on the host.
- Backups hold names, addresses and documents. ID and bank numbers in them are encrypted, but the copy elsewhere must be encrypted as a whole.
- `ENCRYPTION_KEY` is not in the backup on purpose. It must be kept in another safe place, or those numbers are lost.
- Up to a day of work can be lost. Less needs continuous copying of the database's log, which a hosted PostgreSQL offers.
- Checking needs room for a second copy of the database for a few minutes.

## Turned down

- **A shell script and cron on the server.** It lives outside the repository, and nobody hears when it fails.
- **Sending alerts ourselves.** A server that is down cannot say so.
