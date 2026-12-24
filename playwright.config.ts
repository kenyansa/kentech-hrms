import { existsSync } from 'node:fs';
import { defineConfig, devices } from '@playwright/test';

const envFile = new URL('.env', import.meta.url);
if (!process.env.TEST_DATABASE_URL && existsSync(envFile)) process.loadEnvFile(envFile);

// Its own ports and the test database, so it can run beside "npm run dev". Do not run it at the
// same time as "npm test", which empties that database.
const PORT = '4110';
const WEB_PORT = '5184';
const WEB_ORIGIN = `http://localhost:${WEB_PORT}`;
/** Long enough to build the app while the computer is busy. */
const timeout = 120_000;
const env = {
  NODE_ENV: 'development',
  DATABASE_URL: process.env.TEST_DATABASE_URL ?? '',
  ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
  SMTP_HOST: '',
  PORT,
  WEB_PORT,
  WEB_ORIGIN,
};

// Here as well as in the servers, so tests can add a sample company to the same database.
Object.assign(process.env, env);

export default defineConfig({
  testDir: 'e2e',
  timeout: 60_000,
  forbidOnly: Boolean(process.env.CI),
  reporter: 'list',
  use: { baseURL: WEB_ORIGIN, actionTimeout: 10_000, trace: 'retain-on-failure' },
  projects: [
    { name: 'computer', use: { ...devices['Desktop Chrome'] } },
    { name: 'phone', use: { ...devices['Pixel 7'] } },
  ],
  webServer: [
    { command: 'npm run start -w @hrms/api', url: `http://localhost:${PORT}/api/health`, timeout, env },
    { command: 'npm run start:worker -w @hrms/api', wait: { stdout: /Worker started/ }, timeout, env },
    // The built app, as people get it. It also loads far faster than hundreds of source files.
    { command: 'npm run build -w @hrms/web && npm run preview -w @hrms/web', url: WEB_ORIGIN, timeout, env },
  ],
});
