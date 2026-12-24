import { db } from './lib/db.ts';
import { beat } from './lib/heartbeat.ts';
import { safeError } from './lib/errors.ts';
import { runDailyJobs } from './worker/daily.ts';
import { sendDueEmails } from './worker/emails.ts';
import { runExports } from './modules/reports/exports.ts';
import { runSchedules } from './modules/reports/schedules.ts';

// Background work, in its own process so that a large report never slows the app down. Several can
// run at once: emails and exports are taken by one worker each, and daily jobs can repeat.

const SECOND = 1000;
let stopping = false;
const loops: Promise<void>[] = [];
const sleepers = new Set<() => void>();

const pause = (ms: number) =>
  new Promise<void>((resolve) => {
    if (stopping) return resolve();
    const wake = () => {
      clearTimeout(timer);
      sleepers.delete(wake);
      resolve();
    };
    const timer = setTimeout(wake, ms);
    sleepers.add(wake);
  });

/** Runs the work again and again, with a rest after each time. A failure is logged and tried again. */
async function keep(name: string, rest: number, work: () => Promise<unknown>) {
  let failures = 0;
  while (!stopping) {
    try {
      await work();
      failures = 0;
      await beat(name);
    } catch (err) {
      failures++;
      console.error(JSON.stringify({ level: 'error', job: name, error: safeError(err) }));
    }
    // Waits longer while the database is away, up to a minute.
    await pause(Math.min(rest * 2 ** failures, Math.max(rest, 60 * SECOND)));
  }
}

loops.push(
  keep('emails', 2 * SECOND, sendDueEmails),
  keep('reports', 3 * SECOND, async () => {
    await runSchedules();
    await runExports();
  }),
  keep('daily', 60 * SECOND, async () => {
    // Each failure is already in the log. This one keeps the health check from saying all is well.
    if ((await runDailyJobs()) > 0) throw new Error('A daily job failed');
  }),
);
console.log('Worker started');

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    // Finishes what it is doing, and starts nothing new.
    stopping = true;
    for (const wake of [...sleepers]) wake();
    void Promise.all(loops).then(async () => {
      await db.$disconnect();
      process.exit(0);
    });
  });
}
