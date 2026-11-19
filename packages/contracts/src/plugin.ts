import type { PluginManifest } from './plugin-manifest';
import type { ResponseEnvelope } from './event-envelope';
import type { PluginAi } from './ai';

/**
 * Runtime plugin surface. A plugin depends ONLY on these contract types (never
 * on core internals, never on another plugin). The core provides the concrete
 * implementations at enable time. This is what makes a plugin a future
 * microservice: swap the implementations, keep the interface.
 */

export interface PluginLogger {
  debug(msg: string, meta?: Record<string, unknown>): void;
  info(msg: string, meta?: Record<string, unknown>): void;
  warn(msg: string, meta?: Record<string, unknown>): void;
  error(msg: string, meta?: Record<string, unknown>): void;
}

/** Tenant-routed query surface. Every call runs inside the caller's tenant schema. */
export interface TenantQuery {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;

  /**
   * The same tenant, pinned to a specific academic year's schema instead of the
   * request's. For the few genuinely cross-year operations (re-enrolment,
   * year-over-year statistics, "all years" exports).
   */
  forYear(yearId: string): TenantQuery;

  /**
   * The same tenant, reading EVERY academic year at once: queries run against the base
   * schema, whose per-year tables are the parents of each year's table (table inheritance),
   * so an unqualified `SELECT ... FROM students__student` returns all years' rows. For
   * year-over-year statistics, re-enrolment history and "all years" exports. READ-ONLY by
   * convention: an INSERT here lands in the parent table, outside every year.
   */
  allYears(): TenantQuery;
}

/**
 * A single tenant transaction handed to `ctx.tx()`. All `query()` calls run on
 * one connection inside one transaction; `emit()` stages an event that is
 * written to the outbox IN THAT SAME transaction. So if the transaction commits,
 * the event is guaranteed durable and delivered at least once.
 */
export interface PluginTransaction {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;

  /**
   * Run `fn` with this transaction's queries routed to ANOTHER academic year's schema, then
   * back. For the rare write that must touch two years atomically (re-enrolment archives the
   * previous year's row while inserting the new year's). The transaction stays one.
   */
  inYear<R>(yearId: string, fn: () => Promise<R>): Promise<R>;
  emit(type: string, version: number, payload: Record<string, unknown>): void;
}

/**
 * Per-message execution context handed to every plugin handler. It carries the
 * resolved tenant, the correlation id (already threaded for tracing), a
 * tenant-scoped DB handle, and tenant/correlation-bound emit helpers.
 */
export interface PluginExecutionContext {
  readonly tenantId: string;
  /** Academic year of the message being handled; undefined = the tenant's active year. */
  readonly academicYearId?: string;
  readonly correlationId: string;
  readonly causationId: string;
  /** This plugin's decrypted tenant configuration; never another plugin's values. */
  readonly configuration: Readonly<Record<string, unknown>>;
  readonly logger: PluginLogger;
  readonly db: TenantQuery;
  /**
   * Language-model access, bound to this tenant: metered, capped and served by
   * whichever provider the platform runs. Throws `AiError` only. A plugin never
   * imports a vendor SDK.
   */
  readonly ai: PluginAi;

  /** Emit an event. tenantId, source, correlationId, causationId are auto-filled. */
  publish(type: string, version: number, payload: Record<string, unknown>): Promise<void>;

  /** Synchronous request to another plugin's RPC operation (tenant-bound). */
  request(
    targetPlugin: string,
    operation: string,
    version: number,
    payload: Record<string, unknown>,
  ): Promise<ResponseEnvelope>;

  /**
   * Run writes + event emits atomically in one tenant transaction. Events staged
   * via `t.emit()` are written to the outbox in the same commit and relayed
   * after it (at-least-once). Use this instead of query()+publish() whenever a
   * state change must reliably announce an event.
   */
  tx<T>(fn: (t: PluginTransaction) => Promise<T>, opts?: { allYears?: boolean }): Promise<T>;
}

export type PluginEventHandler = (
  payload: Record<string, unknown>,
  ctx: PluginExecutionContext,
) => Promise<void>;

export type PluginRequestHandler = (
  payload: Record<string, unknown>,
  ctx: PluginExecutionContext,
) => Promise<Record<string, unknown>>;

/** Collected during register(); the runtime wires these to the backbone. */
export interface PluginRegistration {
  /**
   * Subscribe to an event by logical type ("<plugin>.<aggregate>.<event>") and
   * major version. The runtime maps this to a wildcard-tenant wire subject — the
   * plugin never sees the subject scheme.
   */
  onEvent(type: string, version: number, handler: PluginEventHandler): void;
  onRequest(operation: string, version: number, handler: PluginRequestHandler): void;
}

/** What a plugin package default-exports. */
export interface PluginModule {
  readonly manifest: PluginManifest;
  register(reg: PluginRegistration): void | Promise<void>;
}
