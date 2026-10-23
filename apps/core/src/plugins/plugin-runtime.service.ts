import { Injectable } from '@nestjs/common';
import {
  PluginModule,
  PluginManifest,
  PluginRegistration,
  PluginEventHandler,
  PluginRequestHandler,
  PluginExecutionContext,
  PluginTransaction,
  ResponseEnvelope,
  EventEnvelope,
  validateManifest,
  eventSubscriptionSubject,
  ALL_YEARS,
} from '@eduscola/contracts';
import { v4 as uuid } from 'uuid';
import { EventBus, LoggerService, RequestContextService } from '@eduscola/bus';
import { ControlPlaneRepo } from '../control-plane/control-plane.repo';
import { MigrationRunner } from '../migrations/migration-runner.service';
import { Database } from '../database/database.service';
import { OutboxService } from '../events/outbox.service';
import { TenantDbService } from '../database/tenant-db.service';

/** Collects the handlers a plugin declares during register(). */
class RegistrationCollector implements PluginRegistration {
  events: { type: string; version: number; handler: PluginEventHandler }[] = [];
  requests: { operation: string; version: number; handler: PluginRequestHandler }[] = [];
  onEvent(type: string, version: number, handler: PluginEventHandler): void {
    this.events.push({ type, version, handler });
  }
  onRequest(operation: string, version: number, handler: PluginRequestHandler): void {
    this.requests.push({ operation, version, handler });
  }
}

export class PluginContractError extends Error {
  constructor(pluginId: string, public readonly errors: string[]) {
    super(`Plugin "${pluginId}" rejected by contract enforcement:\n - ${errors.join('\n - ')}`);
    this.name = 'PluginContractError';
  }
}

/**
 * The Plugin Runtime — "the operating system for plugins".
 *
 * register()          validates the manifest (CONTRACT ENFORCEMENT — invalid
 *                     plugins are rejected before they can act), records it in
 *                     the registry, and wires its handlers to the backbone with
 *                     per-tenant dispatch guards.
 * enableForTenant()   gates on entitlement + dependencies, runs the plugin's
 *                     migrations against that tenant's schema, and flips
 *                     enablement in the control plane.
 *
 * Handlers are wired ONCE with wildcard-tenant subscriptions; each dispatch
 * re-checks per-tenant enablement, so a plugin only ever runs for tenants that
 * have it enabled — even in a single shared process.
 */
@Injectable()
export class PluginRuntime {
  private readonly registered = new Map<string, PluginManifest>();
  private readonly log;

  constructor(
    private readonly repo: ControlPlaneRepo,
    private readonly migrations: MigrationRunner,
    private readonly bus: EventBus,
    private readonly database: Database,
    private readonly outbox: OutboxService,
    private readonly tenantDb: TenantDbService,
    private readonly context: RequestContextService,
    private readonly logger: LoggerService,
  ) {
    this.log = logger.forComponent('plugin-runtime');
  }

  async register(module: PluginModule): Promise<PluginManifest> {
    const result = validateManifest(module.manifest);
    if (!result.valid || !result.manifest) {
      throw new PluginContractError(module.manifest?.id ?? 'unknown', result.errors);
    }
    const manifest = result.manifest;

    await this.repo.upsertPlugin(manifest);
    this.registered.set(manifest.id, manifest);

    const reg = new RegistrationCollector();
    await module.register(reg);

    for (const { type, version, handler } of reg.events) {
      await this.wireEvent(manifest.id, type, version, handler);
    }
    for (const { operation, version, handler } of reg.requests) {
      await this.wireRequest(manifest.id, operation, version, handler);
    }

    this.log.info('plugin registered', {
      plugin: manifest.id,
      version: manifest.version,
      events: reg.events.length,
      rpc: reg.requests.length,
    });
    return manifest;
  }

  /** The manifests of every plugin registered in this runtime (registration order). */
  registeredPlugins(): PluginManifest[] {
    return [...this.registered.values()];
  }

  async enableForTenant(tenantId: string, pluginId: string): Promise<void> {
    const manifest = this.registered.get(pluginId);
    if (!manifest) throw new Error(`Plugin "${pluginId}" is not registered`);

    const tenant = await this.repo.getTenant(tenantId);
    if (!tenant) throw new Error(`Tenant "${tenantId}" does not exist`);

    if (!(await this.repo.hasEntitlement(tenantId, manifest.entitlement))) {
      throw new Error(
        `Tenant "${tenantId}" lacks entitlement "${manifest.entitlement}" required by "${pluginId}"`,
      );
    }
    for (const dep of manifest.dependencies) {
      if (!(await this.repo.isEnabled(tenantId, dep))) {
        throw new Error(`Plugin "${pluginId}" requires dependency "${dep}" enabled for "${tenantId}"`);
      }
    }

    const applied = await this.migrations.runPluginMigrations(tenantId, manifest);
    await this.repo.enablePlugin(tenantId, pluginId);
    this.log.info('plugin enabled for tenant', { plugin: pluginId, tenantId, migrationsApplied: applied });
  }

  async disableForTenant(tenantId: string, pluginId: string): Promise<void> {
    await this.repo.disablePlugin(tenantId, pluginId);
    this.log.info('plugin disabled for tenant', { plugin: pluginId, tenantId });
  }

  // --- handler wiring ------------------------------------------------------

  private buildContext(
    pluginId: string,
    tenantId: string,
    correlationId: string,
    causationId: string,
    academicYearId?: string,
  ): PluginExecutionContext {
    const bus = this.bus;
    const database = this.database;
    const outbox = this.outbox;
    const db = this.tenantDb.forTenant(tenantId, academicYearId);
    const logger = this.logger.forComponent(`plugin:${pluginId}`);
    return {
      tenantId,
      academicYearId,
      correlationId,
      causationId,
      logger,
      db,
      async tx<T>(fn: (t: PluginTransaction) => Promise<T>, opts?: { allYears?: boolean }): Promise<T> {
        const staged: { subject: string; envelope: EventEnvelope }[] = [];
        const txYear = opts?.allYears ? ALL_YEARS : academicYearId;
        const result = await database.withTenantTx(tenantId, async (client) => {
          const t: PluginTransaction = {
            query: (sql, params = []) => client.query(sql, params).then((r) => r.rows),
            inYear: async (yearId, inner) => {
              await client.query(`SET LOCAL search_path TO ${await database.txSearchPath(tenantId, yearId)}`);
              try {
                return await inner();
              } finally {
                await client.query(`SET LOCAL search_path TO ${await database.txSearchPath(tenantId, txYear)}`);
              }
            },
            emit: (type, version, payload) => {
              staged.push(
                bus.buildEnvelope({ type, version, tenantId, source: pluginId, correlationId, causationId, academicYearId, payload }),
              );
            },
          };
          const out = await fn(t);
          for (const s of staged) await outbox.enqueue(client, s.subject, s.envelope);
          return out;
        }, txYear);
        // Best-effort immediate relay; the boot + interval relay is the crash backstop.
        await outbox.relayPending().catch(() => undefined);
        return result;
      },
      async publish(type, version, payload) {
        await bus.publish({
          type,
          version,
          tenantId,
          source: pluginId,
          correlationId,
          causationId,
          academicYearId,
          payload,
        });
      },
      async request(targetPlugin, operation, version, payload) {
        return bus.request({
          targetPlugin,
          operation,
          version,
          tenantId,
          source: pluginId,
          correlationId,
          academicYearId,
          payload,
        });
      },
    };
  }

  private async wireEvent(
    pluginId: string,
    type: string,
    version: number,
    handler: PluginEventHandler,
  ): Promise<void> {
    const subject = eventSubscriptionSubject(type, version);
    await this.bus.subscribe(subject, async (env) => {
      if (!(await this.repo.isEnabled(env.tenantId, pluginId))) return; // per-tenant guard
      const ctx = this.buildContext(pluginId, env.tenantId, env.correlationId, env.id, env.academicYearId);
      await this.context.run(
        {
          tenantId: env.tenantId,
          correlationId: env.correlationId,
          causationId: env.id,
          academicYearId: env.academicYearId,
        },
        () => handler(env.payload, ctx),
      );
    });
  }

  private async wireRequest(
    pluginId: string,
    operation: string,
    version: number,
    handler: PluginRequestHandler,
  ): Promise<void> {
    await this.bus.respond(pluginId, operation, version, async (req): Promise<ResponseEnvelope> => {
      if (!(await this.repo.isEnabled(req.tenantId, pluginId))) {
        return {
          id: uuid(),
          correlationId: req.correlationId,
          ok: false,
          error: { code: 'PLUGIN_DISABLED', message: `${pluginId} not enabled for ${req.tenantId}` },
        };
      }
      const ctx = this.buildContext(pluginId, req.tenantId, req.correlationId, req.id, req.academicYearId);
      try {
        const payload = await this.context.run(
          {
            tenantId: req.tenantId,
            correlationId: req.correlationId,
            causationId: req.id,
            academicYearId: req.academicYearId,
          },
          () => handler(req.payload, ctx),
        );
        return { id: uuid(), correlationId: req.correlationId, ok: true, payload };
      } catch (err) {
        return {
          id: uuid(),
          correlationId: req.correlationId,
          ok: false,
          error: { code: 'HANDLER_ERROR', message: (err as Error).message },
        };
      }
    });
  }
}
