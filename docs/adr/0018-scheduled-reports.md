# 18. Scheduled reports, attached only when nothing in them is private

Date: 24 December 2026. Status: accepted. Amends [ADR 16](0016-reports.md), which turned down sending reports by email.

## Context

HR and Finance want the same reports every week or month without signing in for them. An attachment leaves every control the app has: it can be forwarded, and nobody can take it back. But many reports, such as a headcount or a staff list, are sent around by hand today anyway.

## Decision

- **Each recipient gets their own file**, made with what they may see at that moment. The sender's access is never lent to anyone. Only people who could run the report themselves can be chosen, and one who loses access is left out from then on.
- **The file is attached only if the report holds nothing private.** It is not attached if it shows, filters, sorts or groups by a private field, one that needs a further permission, or a kind of leave, which can tell of an illness. The audit log is never attached. Neither is a file over 5 MB. The email then has a link, which needs a sign-in and works for 7 days.
- **The owner's access is checked on every run.** If they left or lost the permission, the schedule stops, and they and HR are told. This keeps a leaver's schedules from sending data for years.
- **Times are in the company's time zone.** The next run is stored as a moment, and worked out again each day in case holidays, working days or the time zone changed. Monthly schedules use day 1 to 28 or the last working day, so no month is skipped.
- **Nothing is sent twice.** A due schedule is locked, its files are ordered, and its next run is stored, all in one transaction. After time without the server it runs once, not once for each missed day.
- **Every file sent is in the audit log**, with who got it and whether it was attached. The sender sees that it was made, not what is in it.

## Consequences

- A new field in a dataset must say if it is private (`secret`), or fine on screen but not in an inbox (`inside`).
- A schedule for 50 people makes 50 files. That is slower than one, and the only way each holds the right rows.
- PDFs over 5,000 rows fail, and the owner is told to choose Excel.

## Turned down

- **One file for everyone.** Either it leaks, or it is cut down to what the least trusted reader may see.
- **Sending to any address.** Nobody could say what an outsider may see, or stop it when they leave.
- **Password-protected files.** The password ends up in the next email.
