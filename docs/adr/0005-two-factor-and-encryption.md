# 5. Authenticator apps, and encryption in the application

Date: 24 December 2026. Status: accepted.

## Context

A stolen HR password would expose a whole company. The database will also hold ID numbers, KRA PINs and bank details, and backups of it will exist in several places.

## Decision

**Two-factor login**

- Codes from an authenticator app (TOTP, RFC 6238). Required for everyone with more than the Employee role. Employees may turn it on, and a company can require it for all.
- Until the second factor is given, a session can only set it up, enter a code, or sign out. It holds no permissions.
- A code is accepted up to 30 seconds early or late, and only once. The time step of the last code is stored and must increase, which one conditional update enforces.
- Eight recovery codes are shown once. Only their hashes are stored, and each is deleted when used. The page keeps them on screen until the person confirms they are saved.
- Someone who loses both their phone and their codes asks an owner, who can reset it. They are told by email.

**Encryption of sensitive fields**

- `encrypt(text, context)` uses AES-256-GCM with a new random value each time. The key comes from `ENCRYPTION_KEY`, never from the database.
- `context` names the record and field, such as `user:<id>:totp`. Decryption fails if it does not match, so nobody with write access to the database can move one person's encrypted value to another record.
- Values start with `v1.`, which leaves room for a new key or method.

## Consequences

- A copy of the database or a backup does not reveal these fields.
- **Losing `ENCRYPTION_KEY` loses the data.** It must be backed up, separately from the database.
- Encrypted fields cannot be searched or sorted in SQL. If finding someone by ID number is needed, add a keyed hash beside the field.
- Changing the key needs a script that encrypts every value again. It does not exist yet.
- A company whose only owner loses everything needs help from whoever runs the server. Companies should have two owners.

## Turned down

- **Passkeys.** Better protection against fake sign-in pages, and worth adding later. Not every phone and shared computer in use supports them well.
- **Encryption inside PostgreSQL (`pgcrypto`).** The key would travel in queries and could end up in the database's logs.
- **Encrypting the disk only.** It protects a stolen disk, not a leaked backup or an SQL mistake. Hosting should do this as well.
