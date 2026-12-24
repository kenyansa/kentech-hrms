# 12. Uploaded files

Date: 24 December 2026. Status: accepted.

## Context

Employees upload identity documents, contracts and certificates. These are the most sensitive things in the system, and a file from a stranger can also carry an attack.

## Decision

- Files are kept outside the web root under random names, in `FILES_DIR`. The database holds the original name, size, type and SHA-256 hash.
- There are no public or shareable links. Every view goes through the API, which checks permission first and answers `404` to anyone else. Views and downloads of documents are logged.
- Only PDF, JPEG and PNG up to 10 MB are accepted. The type comes from the first bytes of the file; its name and claimed type are ignored.
- Files are sent with that type, `nosniff`, and a content policy that stops scripts.
- The request body is the file itself, with its details in the address. This needs no library for multi-part forms.
- Replacing a document adds a version. The old file stays, and only the newest version counts.
- A document must be checked by someone other than its owner, except where an owner of the company has nobody else.
- Photos are in the directory, so all colleagues can see them.

## Consequences

- Production needs a disk that is backed up together with the database. Moving to a storage bucket means replacing the two functions in `store` in `apps/api/src/lib/files.ts`.
- If a request fails after its file is written, the file stays on disk with nothing pointing to it. It cannot be reached.
- Files are not encrypted by the application, so the disk must be encrypted. They are not scanned for viruses either. Both belong in the hosting decision on day 5.
- Expiry dates count at once, but emails about documents that are about to expire need the background worker, on day 4.

## Turned down

- **Files in the database.** Backups grow quickly and every read takes memory in PostgreSQL.
- **Signed links to a bucket.** A link works for whoever holds it, and views would not be logged.
