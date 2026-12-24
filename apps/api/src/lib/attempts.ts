import { db } from './db.ts';
import { ApiError } from './errors.ts';
import { hashToken } from './tokens.ts';

const WINDOW_MINUTES = 15;

interface Limit {
  /** Keeps each limit's count apart. */
  name: string;
  /** Who is counted: an address, an email or a user. */
  who: string;
  max: number;
}

// Hashed, so the table holds no addresses or emails.
const keyOf = ({ name, who }: Limit) => hashToken(`${name}:${who}`);

/**
 * Counts one attempt against each limit, and refuses once any is used up. Counting happens before
 * the check, so attempts sent at the same moment cannot slip through. Returns a function that takes
 * the attempt back, for limits that count failures only.
 */
export async function countAttempt(...limits: Limit[]) {
  let allowed = true;
  for (const limit of limits) {
    const [row] = await db.$queryRaw<{ hits: number }[]>`
      INSERT INTO rate_limit AS r (key, hits, reset_at) VALUES (${keyOf(limit)}, 1, now() + make_interval(mins => ${WINDOW_MINUTES}::int))
      ON CONFLICT (key) DO UPDATE SET
        hits = CASE WHEN r.reset_at <= now() THEN 1 ELSE r.hits + 1 END,
        reset_at = CASE WHEN r.reset_at <= now() THEN excluded.reset_at ELSE r.reset_at END
      RETURNING hits`;
    if (row!.hits > limit.max) allowed = false;
  }
  if (!allowed) throw new ApiError(429, 'too_many_attempts');
  return async function takeBack() {
    await db.rateLimit.updateMany({
      where: { key: { in: limits.map(keyOf) }, hits: { gt: 0 } },
      data: { hits: { decrement: 1 } },
    });
  };
}
