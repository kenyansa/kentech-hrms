import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineConfig } from 'vitest/config';

const envFile = new URL('../../.env', import.meta.url);
if (!process.env.TEST_DATABASE_URL && existsSync(envFile)) process.loadEnvFile(envFile);

function testUrl(name: string) {
  const url = process.env[name];
  if (!url) throw new Error(`${name} is missing. Run "npm run db:setup" first`);
  // Tests wipe their database, so refuse to run against anything else.
  if (!new URL(url).pathname.endsWith('_test')) throw new Error(`The database in ${name} must end in _test`);
  return url;
}

export default defineConfig({
  test: {
    env: {
      NODE_ENV: 'test',
      DATABASE_URL: testUrl('TEST_DATABASE_URL'),
      MIGRATE_DATABASE_URL: testUrl('TEST_MIGRATE_DATABASE_URL'),
      WEB_ORIGIN: 'http://localhost:5174',
      ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
      SMTP_HOST: '',
      FILES_DIR: join(tmpdir(), 'hrms-test-files'),
    },
    globalSetup: './test/global-setup.ts',
    // Password hashing is slow by design, more so on a busy machine.
    testTimeout: 20_000,
    hookTimeout: 60_000,
    // Every file shares one database.
    fileParallelism: false,
  },
});
