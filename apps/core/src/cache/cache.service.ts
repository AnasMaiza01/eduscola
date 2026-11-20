import { Injectable, OnModuleDestroy } from '@nestjs/common';
import NodeCache from 'node-cache';
import { LoggerService } from '@eduscola/bus';

/** Suggested TTLs (seconds) for the tenant metadata this cache was built for. */
export const CACHE_TTL = {
  /** subscription tier + limits + features — changes rarely, read constantly */
  subscription: 60,
  /** per-feature allow/deny verdicts (same source as subscription) */
  feature: 60,
  /** tenant row (name, timezone, branding, domain) */
  tenantConfig: 300,
  /**
   * "is plugin X enabled for this tenant" — asked by the plugin runtime before
   * EVERY bus request. Every status write in this process invalidates the
   * tenant; the short TTL bounds what a write from ANOTHER process can leave.
   */
  pluginEnabled: 15,
  /** a role's view/write grants (FeatureGuard, every non-Admin request); flushed by every role write */
  rolePermissions: 15,
} as const;

/**
 * Tenant metadata cache (node-cache): tier/limits/features and tenant config
 * are read on virtually every request (Feature guard, subscription checks,
 * branding) but change rarely — caching them removes a control-plane DB
 * round-trip from the hot path.
 *
 * Keys are namespaced `${tenantId}:${key}` so one tenant's entries can be
 * flushed atomically after a write (subscription change, branding update,
 * deprovision) without touching anyone else. This is a single-process cache by
 * design: every write that must invalidate goes through the same core service
 * that owns the cache, so invalidation is exact, not best-effort.
 *
 * NOT for: anything used to ENFORCE live usage limits (student/teacher/class
 * counts) — those must always be read fresh or a tenant could sail past its
 * cap for a TTL window.
 */
@Injectable()
export class TenantCacheService implements OnModuleDestroy {
  private readonly cache = new NodeCache({ useClones: false, checkperiod: 60 });
  /**
   * Bumped by every invalidation of a tenant. A read-through that started
   * BEFORE an invalidation must not store the value it read, or the write it
   * raced would be hidden for a whole TTL.
   */
  private readonly generation = new Map<string, number>();
  private readonly log;

  constructor(logger: LoggerService) {
    this.log = logger.forComponent('tenant-cache');
  }

  private k(tenantId: string, key: string): string {
    return `${tenantId}:${key}`;
  }

  /** Read-through: return the cached value, or run asyncFn, cache, and return. */
  async getOrSet<T>(tenantId: string, key: string, ttlSeconds: number, asyncFn: () => Promise<T>): Promise<T> {
    const cacheKey = this.k(tenantId, key);
    const hit = this.cache.get<T>(cacheKey);
    if (hit !== undefined) return hit;
    const gen = this.generation.get(tenantId) ?? 0;
    const value = await asyncFn();
    // undefined is node-cache's "miss" sentinel — never store it.
    if (value !== undefined && (this.generation.get(tenantId) ?? 0) === gen) this.cache.set(cacheKey, value, ttlSeconds);
    return value;
  }

  /** Drop one entry for a tenant. */
  invalidate(tenantId: string, key: string): void {
    this.generation.set(tenantId, (this.generation.get(tenantId) ?? 0) + 1);
    this.cache.del(this.k(tenantId, key));
  }

  /** Flush EVERY entry for a tenant (after subscription/config writes, deprovision). */
  invalidateAll(tenantId: string): void {
    this.generation.set(tenantId, (this.generation.get(tenantId) ?? 0) + 1);
    const prefix = `${tenantId}:`;
    const keys = this.cache.keys().filter((k) => k.startsWith(prefix));
    if (keys.length) this.cache.del(keys);
    this.log.info('tenant cache flushed', { tenantId, entries: keys.length });
  }

  /** hits/misses/keys — used by the e2e suite and ops diagnostics. */
  stats(): { hits: number; misses: number; keys: number; hitRatio: number } {
    const s = this.cache.getStats();
    const total = s.hits + s.misses;
    return { hits: s.hits, misses: s.misses, keys: this.cache.keys().length, hitRatio: total ? s.hits / total : 0 };
  }

  /** Test hook: reset contents and counters. */
  flushAll(): void {
    this.cache.flushAll();
    this.cache.flushStats();
  }

  onModuleDestroy(): void {
    this.cache.close(); // stops the checkperiod timer so processes can exit
  }
}
