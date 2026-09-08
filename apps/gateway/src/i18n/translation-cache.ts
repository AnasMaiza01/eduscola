import { Logger } from '@nestjs/common';
import Redis from 'ioredis';
import { loadDotenv } from '@eduscola/bus';

// Loaded here, not only in main(): ES module imports are hoisted and evaluated
// before any statement in the importing file runs, so `new Redis(REDIS_URL)`
// below would otherwise read process.env BEFORE the entrypoint's own
// loadDotenv() had run — falling back to the unauthenticated default and
// failing NOAUTH against this password-protected instance. This is the same
// trap apps/core/src/lib/redis.ts documents; idempotent, so calling it again
// in main() is harmless.
loadDotenv(process.cwd());

/**
 * Shared cache for machine-translated UI strings.
 *
 * WHY THIS EXISTS. Translating a string costs a Mistral round trip whose
 * latency is proportional to the French it has to write — measured at ~0.33 s
 * per string (20 strings ≈ 7 s, 60 ≈ 20 s, 100 ≈ 34 s), against ~16 ms for a
 * cache hit. The cache is therefore not an optimisation, it IS the feature:
 * everything after the first translation of a string depends on it.
 *
 * It used to be a per-process `Map`, which made that first translation happen
 * far more often than "once": every `pm2 restart` and every `./deploy.sh`
 * emptied it, so the next person to open any page paid full price again for
 * every string on it. Redis makes the cache outlive deploys and be shared by
 * every user, every tenant and (once the gateway is scaled out) every gateway
 * process — the first person to visit a page pays, nobody else does.
 *
 * The gateway stays DATABASE-FREE: this is a cache of UI strings keyed by
 * their own text, never tenant or business data, so it holds nothing that
 * belongs in Postgres behind the bus. It is also entirely optional — see the
 * in-memory fallback below.
 */

/** `translation:{lang}:{source text}` — the source text is the key, so identical strings share one entry across tenants. */
const keyFor = (lang: string, text: string) => `translation:${lang}:${text}`;

/**
 * 7 days. UI copy changes when the app is redeployed, not on its own, and a
 * stale entry's worst case is a string translated against slightly older
 * wording — while too short a TTL puts the 20 s cold path back in front of
 * users. Redis evicts on its own, so nothing here needs a sweeper.
 */
const TTL_SECONDS = Math.max(60, Number(process.env.TRANSLATION_CACHE_TTL_SECONDS ?? 7 * 24 * 60 * 60) || 7 * 24 * 60 * 60);

const log = new Logger('TranslationCache');

/**
 * Last-resort store, used when Redis is not configured or not reachable.
 *
 * Keeping the previous per-process Map as the fallback means an unreachable
 * Redis degrades to exactly the behaviour this file replaced — slower, never
 * broken. A translation endpoint must not start failing because a cache is
 * down.
 */
const memory = new Map<string, string>();

let client: Redis | null = null;
/**
 * Redis is presumed usable until it actually fails. On failure we stop calling
 * it for a while rather than paying a connection timeout on every string: the
 * endpoint's whole purpose is to be fast, and a dead cache must not become
 * slower than no cache at all.
 */
let disabledUntil = 0;
const DISABLE_MS = 30_000;

function connection(): Redis | null {
  if (Date.now() < disabledUntil) return null;
  if (client) return client;
  const url = (process.env.REDIS_URL ?? '').trim();
  if (!url) return null; // not configured — memory fallback, no noise
  client = new Redis(url, {
    // This is a cache on a request path: fail fast and fall back rather than
    // waiting on a dead socket.
    maxRetriesPerRequest: 1,
    connectTimeout: 1_000,
    // The offline queue stays ON (ioredis' default) deliberately. Connecting is
    // asynchronous, so the first commands after boot are issued before the
    // socket is ready; with the queue off they are rejected outright and the
    // very translations that populate a cold cache are the ones that never get
    // written. maxRetriesPerRequest + connectTimeout still bound the wait when
    // Redis is genuinely down.
    enableOfflineQueue: true,
  });
  // ioredis emits 'error' on every reconnection attempt; without a listener
  // Node treats it as an unhandled error event and takes the gateway down.
  client.on('error', () => {
    if (Date.now() >= disabledUntil) {
      disabledUntil = Date.now() + DISABLE_MS;
      log.warn(`Redis unavailable — translation cache falling back to memory for ${DISABLE_MS / 1000}s`);
    }
  });
  return client;
}

/** Look up several strings at once; returns one entry per input, `null` where the cache has nothing. */
export async function getMany(lang: string, texts: string[]): Promise<(string | null)[]> {
  if (texts.length === 0) return [];
  const redis = connection();
  if (redis) {
    try {
      // One MGET rather than N round trips — the batch is what makes the
      // cached path (~16 ms) fast enough to be invisible.
      return await redis.mget(texts.map((t) => keyFor(lang, t)));
    } catch {
      disabledUntil = Date.now() + DISABLE_MS;
    }
  }
  return texts.map((t) => memory.get(keyFor(lang, t)) ?? null);
}

/** Store freshly translated strings. Best-effort: a cache write must never fail a request. */
export async function setMany(lang: string, entries: Array<{ source: string; translation: string }>): Promise<void> {
  if (entries.length === 0) return;
  const redis = connection();
  if (redis) {
    try {
      const pipeline = redis.pipeline();
      for (const { source, translation } of entries) {
        pipeline.set(keyFor(lang, source), translation, 'EX', TTL_SECONDS);
      }
      // `exec()` RESOLVES on a failed command — it reports per-command errors in
      // its result array rather than rejecting — so a write that never landed
      // looks identical to one that did unless the results are inspected. This
      // is what silently emptied the cache the first time round: every write
      // "succeeded" and every read then missed.
      const results = (await pipeline.exec()) ?? [];
      if (results.every(([err]) => !err)) return;
      disabledUntil = Date.now() + DISABLE_MS;
    } catch {
      disabledUntil = Date.now() + DISABLE_MS;
    }
  }
  for (const { source, translation } of entries) memory.set(keyFor(lang, source), translation);
}
