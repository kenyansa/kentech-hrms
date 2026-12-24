import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FILE_TYPES } from '@hrms/shared';
import { config } from '../config.ts';
import { ApiError } from './errors.ts';
import type { Context } from './route.ts';

type FileType = (typeof FILE_TYPES)[number];

/** Files on a private disk. A bucket for production needs only another object with these two. */
const store = {
  folder: config.FILES_DIR ?? fileURLToPath(new URL('../../../../var/files/', import.meta.url)),
  path(key: string) {
    // Two levels, so no folder grows too large to list.
    return join(this.folder, key.slice(0, 2), key);
  },
  async put(key: string, body: Buffer) {
    await mkdir(join(this.folder, key.slice(0, 2)), { recursive: true, mode: 0o700 });
    await writeFile(this.path(key), body, { mode: 0o600, flag: 'wx' });
  },
  get(key: string) {
    return readFile(this.path(key));
  },
  delete(key: string) {
    return rm(this.path(key), { force: true });
  },
};

/** Keeps a file that the system made itself. Returns its key. */
export async function keepFile(body: Buffer) {
  const key = randomUUID();
  await store.put(key, body);
  return key;
}
export const readKept = (key: string) => store.get(key);
export const deleteFile = (key: string) => store.delete(key);

/** What a file really is, from its first bytes. Its name and claimed type prove nothing. */
export function fileTypeOf(body: Buffer): FileType | null {
  if (body.subarray(0, 5).toString('latin1') === '%PDF-') return 'application/pdf';
  if (body.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return 'image/jpeg';
  if (body.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  return null;
}

/**
 * Saves the file that came as the request's body. If the transaction fails later, the file stays
 * on disk without a row, where nothing can reach it.
 */
export async function saveUpload({ req, tx, me }: Context, name: string, allowed?: FileType[]) {
  const body: unknown = req.body;
  if (!Buffer.isBuffer(body)) throw new ApiError(400, 'file_type');
  const type = fileTypeOf(body);
  if (!type || (allowed && !allowed.includes(type))) throw new ApiError(400, 'file_type');
  const storageKey = randomUUID();
  await store.put(storageKey, body);
  return tx.file.create({
    data: {
      companyId: me.company.id,
      storageKey,
      name,
      type,
      size: body.length,
      sha256: createHash('sha256').update(body).digest('hex'),
      uploadedById: me.id,
    },
  });
}

/** Returned by a handler to send a file instead of JSON. */
export class FileReply {
  readonly file: { storageKey: string; type: string; name: string };
  readonly download: boolean;
  constructor(file: { storageKey: string; type: string; name: string }, download = false) {
    this.file = file;
    this.download = download;
  }

  read() {
    return store.get(this.file.storageKey);
  }

  /** Stops the browser running anything inside the file or guessing that it is something else. */
  headers() {
    // Browsers cannot show a PDF in a sandbox. Their PDF viewers are isolated from the page anyway.
    const sandbox = this.file.type === 'application/pdf' ? '' : 'sandbox; ';
    return {
      'Content-Type': this.file.type,
      'Content-Disposition': `${this.download ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(this.file.name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)}`,
      'Content-Security-Policy': `${sandbox}default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'self'`,
      'X-Content-Type-Options': 'nosniff',
    };
  }
}
