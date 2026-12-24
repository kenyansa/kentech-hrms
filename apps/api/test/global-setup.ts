import { execFileSync } from 'node:child_process';
import type { TestProject } from 'vitest/node';

/** Brings the test database up to date. */
export default function setup(project: TestProject) {
  const { MIGRATE_DATABASE_URL } = project.config.env;
  execFileSync('npx', ['prisma', 'migrate', 'deploy'], {
    env: { ...process.env, MIGRATE_DATABASE_URL },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
}
