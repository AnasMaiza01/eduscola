import Redis from 'ioredis';
import { loadDotenv } from '@eduscola/bus';

// Load here, not just in each entrypoint's main(): ES module imports are
// hoisted and evaluated before any statement in the importing file runs, so
// `new Redis(process.env.REDIS_URL)` below would otherwise read process.env
// BEFORE a worker's own `loadDotenv()` call in main() had a chance to run —
// silently falling back to the unauthenticated default and failing NOAUTH
// against this password-protected instance. Idempotent (only fills unset
// keys), so calling it again in main() is harmless.
loadDotenv(process.cwd());

/**
 * Redis connection for caching, BullMQ and session storage.
 *
 * DEDICATED instance, not the box's default one: this host already runs
 * another (unrelated) app's Redis unauthenticated on :6379, with its own
 * BullMQ queues already in flight (`bull:email:*`, `bull:provisioning:*`,
 * …) — sharing it would either collide queue names with that app or require
 * touching its auth config while it's live. EduScola gets its own instance
 * on :6380 instead (systemd `redis-server@eduscola2`, localhost-only,
 * password-protected) — see CLAUDE.md "Background jobs (Redis/BullMQ)".
 *
 * REDIS_URL has NO default with a password baked in — only a bare
 * `redis://localhost:6380` fallback for a from-scratch dev box that hasn't
 * set a password yet; production always sets REDIS_URL explicitly.
 */
export const redis = new Redis(process.env.REDIS_URL ?? 'redis://localhost:6380', {
  // Required by BullMQ's blocking commands; ioredis defaults to null already,
  // stated explicitly here so it can't silently change under an upgrade.
  maxRetriesPerRequest: null,
});

/** True once REDIS_URL is actually reachable — checked once at boot, not per-call. */
export async function redisReachable(): Promise<boolean> {
  try {
    await redis.ping();
    return true;
  } catch {
    return false;
  }
}
