// Backs up the database and the files every night, and proves each backup by restoring it.
//   backup.ts loop             what the "backup" service runs
//   backup.ts now              one backup, straight away
//   backup.ts restore latest   or the name of a backup; see "npm run docker:restore"
// It uses only what comes with Node.js and PostgreSQL, so the image stays small.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, existsSync } from 'node:fs';
import { copyFile, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { setTimeout as wait } from 'node:timers/promises';
import { promisify } from 'node:util';

const FILES = '/data/files';
const BACKUPS = '/backups';
/** Files never change once saved, so all backups share one copy of each. */
const POOL = join(BACKUPS, 'files');
/** In a backup that lacks files: which ones. */
const PROBLEM = 'lost-files.txt';
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const KEEP = 30 * DAY;
/** Two in the morning in Kenya. */
const AT_UTC = 23 * HOUR;
const say = (message: string, more: object = {}) => console.log(JSON.stringify({ level: 'info', job: 'backup', message, ...more }));

const run = promisify(execFile);
async function sql(database: string, command: string) {
  // The database is just "db" on Docker's own network. The password comes from PGPASSWORD.
  const { stdout } = await run('psql', ['-d', database, '-v', 'ON_ERROR_STOP=1', '-qAtX', '-F', '\t', '-c', command], { maxBuffer: 1 << 30 });
  return stdout.split('\n').filter(Boolean);
}

/** "2026-12-24T23-00-05Z", which sorts by time and works as a folder name. */
const nameFor = (date: Date) => `${date.toISOString().slice(0, 19).replaceAll(':', '-')}Z`;
const timeOf = (name: string) => Date.parse(name.replace(/T(\d\d)-(\d\d)-(\d\d)Z$/, 'T$1:$2:$3Z'));
const listBackups = async () => (await readdir(BACKUPS)).filter((name) => /^\d{4}-\d\d-\d\dT\d\d-\d\d-\d\dZ$/.test(name)).sort();

const keyPath = (folder: string, key: string) => join(folder, key.slice(0, 2), key);
async function keysIn(folder: string) {
  if (!existsSync(folder)) return [];
  const entries = await readdir(folder, { recursive: true, withFileTypes: true });
  return entries.filter((entry) => entry.isFile() && !entry.name.endsWith('.part')).map((entry) => entry.name);
}

/** Copies under another name first, so a copy that was cut short is never taken for a whole one. */
async function copyKey(key: string, from: string, to: string) {
  const target = keyPath(to, key);
  await mkdir(join(to, key.slice(0, 2)), { recursive: true, mode: 0o700 });
  await copyFile(keyPath(from, key), `${target}.part`);
  await rename(`${target}.part`, target);
}

async function sha256(path: string) {
  const hash = createHash('sha256');
  await pipeline(createReadStream(path), hash);
  return hash.digest('hex');
}

/** Restores a dump into a new, empty database and lists the files that it names and the backup lacks. */
async function restoreInto(database: string, dump: string, hashed: (key: string) => boolean) {
  await sql('postgres', `DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
  await sql('postgres', `CREATE DATABASE ${database} OWNER hrms_owner`);
  // The app must not reach a copy that is only being checked.
  await sql('postgres', `REVOKE CONNECT ON DATABASE ${database} FROM PUBLIC`);
  await run('pg_restore', ['-d', database, '--exit-on-error', '--jobs', '2', dump], { maxBuffer: 1 << 28 });
  const files = (await sql(database, 'SELECT storage_key, sha256 FROM file')).map((row) => row.split('\t') as [string, string]);
  const lost: string[] = [];
  for (const [key, expected] of files) {
    const path = keyPath(POOL, key);
    if (!existsSync(path) || (hashed(key) && (await sha256(path)) !== expected)) lost.push(key);
  }
  const [companies = '0', employees = '0', changes = '0'] = (
    await sql(database, 'SELECT (SELECT count(*) FROM company), (SELECT count(*) FROM employee), (SELECT count(*) FROM audit_log)')
  )[0]!.split('\t');
  return { companies: Number(companies), employees: Number(employees), changes: Number(changes), files: files.length, lost };
}

async function backUp() {
  const name = nameFor(new Date());
  const part = join(BACKUPS, `${name}.part`);
  await mkdir(part, { mode: 0o700 });
  const dump = join(part, 'database.dump');
  // The database first: a file is always saved before the row that names it.
  await run('pg_dump', ['-d', 'hrms', '-Fc', '-f', dump]);
  const pool = new Set(await keysIn(POOL));
  const keys = await keysIn(FILES);
  const added = new Set(keys.filter((key) => !pool.has(key)));
  for (const key of added) await copyKey(key, FILES, POOL);
  // Named after this backup, so one started by hand does not get in the way of the nightly one.
  const check = `hrms_check_${name.replace(/\D/g, '')}`;
  const found = await restoreInto(check, dump, (key) => added.has(key));
  await sql('postgres', `DROP DATABASE ${check} WITH (FORCE)`);
  await writeFile(join(part, 'files.txt'), keys.join('\n'), { mode: 0o600 });
  // Still the best copy there is, so it is kept. The health check does not count it.
  if (found.lost.length > 0) {
    await writeFile(join(part, PROBLEM), found.lost.join('\n'), { mode: 0o600 });
    console.error(JSON.stringify({ level: 'error', job: 'backup', error: 'Files are missing or damaged', name, lost: found.lost }));
  }
  await rename(part, join(BACKUPS, name));
  say('Backed up, and restored to check it', { name, bytes: (await stat(join(BACKUPS, name, 'database.dump'))).size, ...found });
  await tidy();
  await tellHealthCheck();
}

/** Drops backups older than 30 days, but never the newest one, and files that none of the rest has. */
async function tidy() {
  const names = await listBackups();
  const old = names.slice(0, -1).filter((name) => timeOf(name) < Date.now() - KEEP);
  for (const name of old) await rm(join(BACKUPS, name), { recursive: true });
  // What is less than a day old may belong to a backup that is still being made.
  const yesterday = Date.now() - DAY;
  for (const entry of await readdir(BACKUPS)) {
    if (entry.endsWith('.part') && timeOf(entry.slice(0, -5)) < yesterday) await rm(join(BACKUPS, entry), { recursive: true });
  }
  const checks = await sql('postgres', `SELECT datname FROM pg_database WHERE datname LIKE 'hrms_check_%'`);
  const cutOff = `hrms_check_${nameFor(new Date(yesterday)).replace(/\D/g, '')}`;
  for (const name of checks) if (name < cutOff) await sql('postgres', `DROP DATABASE ${name} WITH (FORCE)`);
  const wanted = new Set<string>();
  for (const name of await listBackups()) {
    for (const key of (await readFile(join(BACKUPS, name, 'files.txt'), 'utf8')).split('\n')) wanted.add(key);
  }
  for (const key of await keysIn(POOL)) {
    const path = keyPath(POOL, key);
    if (!wanted.has(key) && (await stat(path)).mtimeMs < yesterday) await rm(path);
  }
}

/** The API's health check reads this, and an uptime check reads that. */
async function tellHealthCheck() {
  const newest = (await listBackups()).findLast((name) => !existsSync(join(BACKUPS, name, PROBLEM)));
  if (!newest) return;
  const at = new Date(timeOf(newest)).toISOString();
  await sql('hrms', `INSERT INTO heartbeat VALUES ('backup', '${at}') ON CONFLICT (name) DO UPDATE SET beat_at = EXCLUDED.beat_at`);
}

/** Checks every ten minutes, so a night when the server was off is made up for in the morning. */
async function loop() {
  for (;;) {
    let pause = HOUR / 6;
    try {
      const now = Date.now();
      const today = Math.floor(now / DAY) * DAY + AT_UTC;
      const due = now >= today ? today : today - DAY;
      const newest = (await listBackups()).at(-1);
      if (!newest || timeOf(newest) < due) await backUp();
      else await tellHealthCheck();
    } catch (err) {
      console.error(JSON.stringify({ level: 'error', job: 'backup', error: String(err) }));
      pause = HOUR;
    }
    await wait(pause);
  }
}

/** Puts a backup in place. The database that was there is renamed and not deleted. */
async function restore(wanted: string | undefined) {
  const names = await listBackups();
  const name = wanted === 'latest' ? names.at(-1) : names.find((each) => each === wanted);
  if (!name) throw new Error(`Choose "latest" or one of: ${names.join(', ') || 'there are no backups yet'}`);
  const busy = await sql('postgres', `SELECT count(*) FROM pg_stat_activity WHERE datname = 'hrms' AND usename = 'hrms_app'`);
  if (busy[0] !== '0') throw new Error('The app is still running. Stop it first');

  const found = await restoreInto('hrms_restored', join(BACKUPS, name, 'database.dump'), () => true);
  const present = new Set(await keysIn(FILES));
  const files = (await readFile(join(BACKUPS, name, 'files.txt'), 'utf8')).split('\n').filter((key) => key && !present.has(key));
  for (const key of files) if (existsSync(keyPath(POOL, key))) await copyKey(key, POOL, FILES);

  const before = `hrms_before_${nameFor(new Date()).replace(/\D/g, '')}`;
  await sql('postgres', 'GRANT CONNECT ON DATABASE hrms_restored TO PUBLIC');
  const [there] = await sql('postgres', `SELECT 1 FROM pg_database WHERE datname = 'hrms'`);
  if (there) await sql('postgres', `ALTER DATABASE hrms RENAME TO ${before}`);
  await sql('postgres', 'ALTER DATABASE hrms_restored RENAME TO hrms');
  say('Restored. Start the app again with: npm run docker', { name, ...found, filesPutBack: files.length, oldDatabase: there ? before : null });
}

const [mode, argument] = process.argv.slice(2);
if (mode === 'loop') await loop();
else if (mode === 'now') await backUp();
else if (mode === 'restore') await restore(argument);
else throw new Error('Say "loop", "now" or "restore"');
