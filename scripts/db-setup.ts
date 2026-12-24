// Creates .env if it is missing, then the database users and databases it names. Safe to run again.
// Asks for your sudo password, because only the postgres user can do this. PG_ADMIN replaces that
// command, for example: PG_ADMIN="psql -h localhost -U postgres"
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const envFile = new URL('../.env', import.meta.url);

if (!existsSync(envFile)) {
  const text = readFileSync(new URL('../.env.example', import.meta.url), 'utf8')
    .replaceAll('CHANGE_ME_APP', randomBytes(16).toString('hex'))
    .replaceAll('CHANGE_ME_OWNER', randomBytes(16).toString('hex'))
    .replaceAll('CHANGE_ME_KEY', randomBytes(32).toString('base64'))
    .replace(/^# "npm run db:setup" copies.*\n\n/, '');
  writeFileSync(envFile, text, { mode: 0o600, flag: 'wx' });
  console.log('Created .env with new passwords and a new encryption key.');
}

// Read from the file itself, so variables set in the shell cannot change what gets created.
const env = readFileSync(envFile, 'utf8');

function passwordOf(name: string, user: string) {
  const value = new RegExp(`^${name}=(.*)$`, 'm').exec(env)?.[1]?.trim();
  const url = value ? new URL(value) : undefined;
  if (url?.username !== user || !/^[A-Za-z0-9]+$/.test(url.password)) {
    throw new Error(`${name} in .env must use the user ${user} and a password of letters and digits`);
  }
  return url.password;
}

const role = (name: string, password: string) => `
SELECT 'CREATE ROLE ${name}' WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = '${name}') \\gexec
ALTER ROLE ${name} LOGIN NOSUPERUSER NOBYPASSRLS PASSWORD '${password}';`;

const database = (name: string) => `
SELECT 'CREATE DATABASE ${name} OWNER hrms_owner' WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = '${name}') \\gexec`;

const sql = [
  role('hrms_owner', passwordOf('MIGRATE_DATABASE_URL', 'hrms_owner')),
  role('hrms_app', passwordOf('DATABASE_URL', 'hrms_app')),
  database('hrms'),
  database('hrms_test'),
].join('\n');

const admin = (process.env.PG_ADMIN ?? 'sudo -u postgres psql -d postgres').split(' ');
// Sent on standard input, so the passwords never show in the process list.
const { status, error } = spawnSync(admin[0]!, [...admin.slice(1), '-v', 'ON_ERROR_STOP=1', '-q'], {
  input: sql,
  stdio: ['pipe', 'inherit', 'inherit'],
  cwd: '/',
});
if (error) throw error;
if (status !== 0) process.exit(status ?? 1);
console.log('Databases hrms and hrms_test are ready. Next: npm run db:migrate');
