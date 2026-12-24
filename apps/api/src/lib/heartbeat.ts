import { db } from './db.ts';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** How long each kind of background work may be quiet before something is wrong. */
const LIMITS = { emails: 10 * MINUTE, reports: 20 * MINUTE, daily: 2 * HOUR };
const EMAIL_LIMIT = HOUR;
/** Backups are daily, and take a while. */
const BACKUP_LIMIT = 26 * HOUR;

const beats = new Map<string, number>();

/** Notes that work went well. Once a minute is enough. */
export async function beat(name: string) {
  const now = Date.now();
  if (now - (beats.get(name) ?? 0) < MINUTE) return;
  const beatAt = new Date(now);
  await db.heartbeat.upsert({ where: { name }, create: { name, beatAt }, update: { beatAt } });
  beats.set(name, now);
}

/** What has stopped, for the health check. */
export async function lateWork(now = Date.now()) {
  const last = new Map((await db.heartbeat.findMany()).map((row) => [row.name, now - row.beatAt.getTime()]));
  const late = Object.entries(LIMITS).flatMap(([name, limit]) => ((last.get(name) ?? Infinity) > limit ? [name] : []));
  // Only where backups are set up, which development does not need.
  if ((last.get('backup') ?? 0) > BACKUP_LIMIT) late.push('backup');
  const [oldest] = await db.$queryRaw<{ at: Date | null }[]>`SELECT oldest_waiting_email() AS at`;
  if (oldest?.at && now - oldest.at.getTime() > EMAIL_LIMIT) late.push('email delivery');
  return late;
}
