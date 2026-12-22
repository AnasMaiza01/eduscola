import { Injectable } from '@nestjs/common';
import {
  PluginModule,
  PluginManifest,
  PluginMarketplacePlugin,
  PluginRegistration,
  PluginEventHandler,
  PluginRequestHandler,
  PluginExecutionContext,
  PluginTransaction,
  ResponseEnvelope,
  EventEnvelope,
  validateManifest,
  validatePluginConfiguration,
  eventSubscriptionSubject,
  ALL_YEARS,
  FEATURES_MAP,
} from '@eduscola/contracts';
import { v4 as uuid } from 'uuid';
import { EventBus, LoggerService, RequestContextService } from '@eduscola/bus';
import { ControlPlaneRepo } from '../control-plane/control-plane.repo';
import { MigrationRunner } from '../migrations/migration-runner.service';
import { Database } from '../database/database.service';
import { OutboxService } from '../events/outbox.service';
import { TenantDbService } from '../database/tenant-db.service';
import { AiService } from '../ai/ai.service';
// `feedback` is on every plan and for every school: the in-app "Report a problem" widget needs it.
const DEFAULT_TENANT_PLUGIN_IDS = new Set(['students', 'teachers', 'courses', 'classes', 'programs', 'modules', 'payments', 'feedback']);
const LEGACY_PLUGIN_CATEGORIES: Record<string, PluginMarketplacePlugin['category']> = {
  admissions: 'academic', attendance: 'academic', classes: 'academic', complaints: 'academic',
  courses: 'academic', deliberation: 'academic', documents: 'academic', exams: 'academic',
  grades: 'academic', materials: 'academic', modules: 'academic', parents: 'academic',
  planning: 'academic', programs: 'academic', scheduling: 'academic', students: 'academic',
  'teacher-sessions': 'academic', teachers: 'academic', transcripts: 'academic',
  analytics: 'research', 'iso-competency': 'research', 'ai-assistant': 'ai',
  blog: 'business', internships: 'business', cash: 'finance', payments: 'finance',
  'teacher-payments': 'finance', contact: 'communication', messages: 'communication',
  notifications: 'communication', import: 'integration', search: 'integration',
  audit: 'other', feedback: 'other', 'test-ping': 'other',
};
function compareSemver(a: string, b: string): number {
  const left = a.split('.').map(Number);
  const right = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    if (left[i] !== right[i]) return left[i] - right[i];
  }
  return 0;
}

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
    private readonly ai: AiService,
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
    if (this.registered.has(manifest.id)) {
      throw new PluginContractError(manifest.id, [`duplicate plugin id "${manifest.id}"`]);
    }
    if (manifest.marketplace?.official === false) {
      throw new PluginContractError(manifest.id, ['only trusted first-party plugins may be registered']);
    }
    if (
      manifest.marketplace?.subscriptionFeature &&
      !Object.values(FEATURES_MAP).some((features) => features.includes(manifest.marketplace!.subscriptionFeature!))
    ) {
      throw new PluginContractError(manifest.id, [`unknown subscription feature "${manifest.marketplace.subscriptionFeature}"`]);
    }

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

  /** Seed the starter ERP modules for a new school; all other plugins stay opt-in. */
  async provisionDefaultPluginsForTenant(tenantId: string): Promise<void> {
    this.validateRegistry();
    for (const manifest of this.registered.values()) {
      if (!manifest.marketplace?.required && !DEFAULT_TENANT_PLUGIN_IDS.has(manifest.id)) continue;
      await this.repo.grantEntitlement(tenantId, manifest.entitlement);
      await this.installForTenant(tenantId, manifest.id);
      await this.activateForTenant(tenantId, manifest.id);
    }
  }

  /** Validate dependencies after all deployment-local plugins have registered. */
  validateRegistry(): void {
    const manifests = this.registered;
    for (const manifest of manifests.values()) {
      for (const dependency of manifest.dependencies) {
        if (!manifests.has(dependency)) {
          throw new PluginContractError(manifest.id, [`unknown dependency "${dependency}"`]);
        }
      }
    }

    const visiting = new Set<string>();
    const visited = new Set<string>();
    const visit = (pluginId: string, chain: string[]) => {
      if (visiting.has(pluginId)) {
        throw new PluginContractError(pluginId, [`circular dependency: ${[...chain, pluginId].join(' -> ')}`]);
      }
      if (visited.has(pluginId)) return;
      visiting.add(pluginId);
      for (const dependency of manifests.get(pluginId)?.dependencies ?? []) visit(dependency, [...chain, pluginId]);
      visiting.delete(pluginId);
      visited.add(pluginId);
    };
    for (const pluginId of manifests.keys()) visit(pluginId, []);
  }

  /** Tenant-scoped marketplace view assembled from the real deployment registry and control-plane state. */
  async marketplaceForTenant(tenantId: string): Promise<PluginMarketplacePlugin[]> {
    this.validateRegistry();
    const installations = new Map((await this.repo.listPluginInstallations(tenantId)).map((row) => [row.plugin_id, row]));
    return Promise.all(this.registeredPlugins().map(async (manifest) => {
      const metadata = manifest.marketplace;
      const installation = installations.get(manifest.id);
      const installed = !!installation && ['installed', 'enabled', 'disabled'].includes(installation.status);
      const tierAllowed = await this.isEntitledForTier(tenantId, manifest);
      const dependencyRows = manifest.dependencies.map((id) => installations.get(id));
      const dependenciesSatisfied = dependencyRows.every((row) =>
        !!row && (row.status === 'installed' || row.status === 'enabled' || row.status === 'disabled'),
      );
      const compatible = this.isCompatible(manifest);
      const installationStatus = !installation
        ? 'available'
        : installation.status as PluginMarketplacePlugin['installationStatus'];
      return {
        id: manifest.id,
        name: manifest.name,
        displayName: metadata?.displayName ?? manifest.name,
        description: metadata?.description ?? `${manifest.name} functionality for EduScola institutions.`,
        category: metadata?.category ?? LEGACY_PLUGIN_CATEGORIES[manifest.id] ?? 'other',
        icon: metadata?.icon ?? null,
        version: manifest.version,
        publisher: metadata?.publisher ?? 'EduScola',
        official: metadata?.official ?? true,
        documentationUrl: metadata?.documentationUrl ?? null,
        compatibility: metadata?.compatibility ?? { minPlatformVersion: '0.1.0' },
        dependencies: manifest.dependencies,
        capabilities: metadata?.capabilities?.length ? metadata.capabilities : manifest.rpc.map((operation) => operation.operation),
        permissions: metadata?.permissions?.length ? metadata.permissions : [`${manifest.id}.view`, `${manifest.id}.manage`],
        configurationSchema: metadata?.configurationSchema ?? null,
        installationStatus,
        installedVersion: installed ? installation?.installed_version ?? manifest.version : null,
        hasConfiguration: installed && installation?.has_configuration === true,
        lifecycleError: installation?.last_error ?? null,
        entitled: tierAllowed,
        compatible,
        dependenciesSatisfied,
        updateAvailable: installed && !!installation?.installed_version && compareSemver(manifest.version, installation.installed_version) > 0,
        required: metadata?.required ?? false,
        offlineCompatible: metadata?.offlineCompatible !== false,
      };
    }));
  }

  async installForTenant(tenantId: string, pluginId: string): Promise<void> {
    await this.repo.withPluginLifecycleLock(tenantId, pluginId, async () => {
      const manifest = this.requireRegistered(pluginId);
      await this.assertTenant(tenantId);
      await this.assertMarketplaceEligible(tenantId, manifest);
      const existing = await this.repo.getPluginInstallation(tenantId, pluginId);
      if (existing && existing.status !== 'uninstalled' && existing.status !== 'failed') {
        throw new Error(`Plugin "${pluginId}" is already installed for tenant "${tenantId}"`);
      }
      await this.assertDependenciesInstalled(tenantId, manifest);
      try {
        // Installing a plugin ALWAYS applies its migrations: an installed plugin whose tables
        // are missing fails on first use. There used to be an opt-out (migrationsOnActivationOnly).
        await this.migrations.runPluginMigrations(tenantId, manifest);
        await this.repo.installPlugin(tenantId, pluginId, manifest.version);
      } catch (error) {
        await this.repo.recordPluginLifecycleFailure(tenantId, pluginId, (error as Error).message);
        throw error;
      }
    });
  }

  async enableForTenant(tenantId: string, pluginId: string): Promise<void> {
    await this.setEnabledForTenant(tenantId, pluginId, false);
  }

  /** Marketplace activation also enforces the current subscription tier. */
  async activateForTenant(tenantId: string, pluginId: string): Promise<void> {
    await this.setEnabledForTenant(tenantId, pluginId, true);
  }

  private async setEnabledForTenant(tenantId: string, pluginId: string, checkTier: boolean): Promise<void> {
    await this.repo.withPluginLifecycleLock(tenantId, pluginId, async () => {
      const manifest = this.requireRegistered(pluginId);
      await this.assertTenant(tenantId);
      if (checkTier) {
        await this.assertMarketplaceEligible(tenantId, manifest);
        const current = await this.repo.getPluginInstallation(tenantId, pluginId);
        if (!current || !['installed', 'enabled', 'disabled'].includes(current.status)) {
          throw new Error(`Plugin "${pluginId}" must be installed before it can be activated`);
        }
      } else if (!(await this.repo.hasEntitlement(tenantId, manifest.entitlement))) {
        throw new Error(`Tenant "${tenantId}" lacks entitlement "${manifest.entitlement}" required by "${pluginId}"`);
      }
      await this.assertDependenciesEnabled(tenantId, manifest);
      const installation = await this.repo.getPluginInstallation(tenantId, pluginId);
      if (!installation || installation.status === 'uninstalled' || installation.status === 'failed') {
        await this.migrations.runPluginMigrations(tenantId, manifest);
        await this.repo.installPlugin(tenantId, pluginId, manifest.version);
      } else {
        await this.migrations.runPluginMigrations(tenantId, manifest);
        await this.repo.updatePluginInstallationVersion(tenantId, pluginId, manifest.version);
      }
      await this.repo.enablePlugin(tenantId, pluginId);
      this.log.info('plugin enabled for tenant', { plugin: pluginId, tenantId });
    });
  }

  async disableForTenant(tenantId: string, pluginId: string): Promise<void> {
    await this.repo.withPluginLifecycleLock(tenantId, pluginId, async () => {
      const manifest = this.requireRegistered(pluginId);
      if (manifest.marketplace?.required) throw new Error(`Plugin "${pluginId}" is required by the platform and cannot be disabled`);
      const installation = await this.repo.getPluginInstallation(tenantId, pluginId);
      if (!installation || installation.status === 'uninstalled') throw new Error(`Plugin "${pluginId}" is not installed`);
      if (installation.status === 'disabled' || installation.status === 'installed') return;
      if (await this.repo.hasInstalledDependents(tenantId, pluginId)) {
        throw new Error(`Plugin "${pluginId}" is required by another installed plugin`);
      }
      await this.repo.setPluginInstallationStatus(tenantId, pluginId, 'disabled');
      this.log.info('plugin disabled for tenant', { plugin: pluginId, tenantId });
    });
  }

  async configureForTenant(tenantId: string, pluginId: string, configuration: unknown): Promise<void> {
    await this.repo.withPluginLifecycleLock(tenantId, pluginId, async () => {
      const manifest = this.requireRegistered(pluginId);
      await this.assertTenant(tenantId);
      if (!manifest.marketplace?.configurationSchema) {
        throw new Error(`Plugin "${pluginId}" does not declare a configuration schema`);
      }
      const errors = validatePluginConfiguration(manifest.marketplace?.configurationSchema, configuration);
      if (errors.length) throw new Error(errors.join('; '));
      if (!configuration || typeof configuration !== 'object' || Array.isArray(configuration)) {
        throw new Error('configuration must be a JSON object');
      }
      await this.repo.setPluginConfiguration(tenantId, pluginId, configuration as Record<string, unknown>);
    });
  }

  async updateForTenant(tenantId: string, pluginId: string): Promise<void> {
    await this.repo.withPluginLifecycleLock(tenantId, pluginId, async () => {
      const manifest = this.requireRegistered(pluginId);
      const installation = await this.repo.getPluginInstallation(tenantId, pluginId);
      if (!installation || !['installed', 'enabled', 'disabled'].includes(installation.status)) {
        throw new Error(`Plugin "${pluginId}" is not installed`);
      }
      if (installation.installed_version && compareSemver(manifest.version, installation.installed_version) < 0) {
        throw new Error(`Plugin "${pluginId}" cannot be downgraded from ${installation.installed_version} to ${manifest.version}`);
      }
      await this.assertMarketplaceEligible(tenantId, manifest);
      if (!this.isCompatible(manifest)) throw new Error(`Plugin "${pluginId}" is incompatible with this platform version`);
      try {
        await this.migrations.runPluginMigrations(tenantId, manifest);
        await this.repo.updatePluginInstallationVersion(tenantId, pluginId, manifest.version);
      } catch (error) {
        await this.repo.recordPluginLifecycleFailure(tenantId, pluginId, (error as Error).message);
        throw error;
      }
    });
  }

  async uninstallForTenant(tenantId: string, pluginId: string): Promise<void> {
    await this.repo.withPluginLifecycleLock(tenantId, pluginId, async () => {
      const manifest = this.requireRegistered(pluginId);
      if (manifest.marketplace?.required) throw new Error(`Plugin "${pluginId}" is required by the platform and cannot be uninstalled`);
      const installation = await this.repo.getPluginInstallation(tenantId, pluginId);
      if (!installation || installation.status === 'uninstalled') throw new Error(`Plugin "${pluginId}" is not installed`);
      if (installation.status === 'enabled') throw new Error(`Disable plugin "${pluginId}" before uninstalling it`);
      if (await this.repo.hasInstalledDependents(tenantId, pluginId)) {
        throw new Error(`Plugin "${pluginId}" is required by another installed plugin`);
      }
      await this.repo.setPluginInstallationStatus(tenantId, pluginId, 'uninstalled');
    });
  }

  /** Run newly deployed migrations only for plugins the tenant already has enabled. */
  async migrateEnabledForTenant(tenantId: string): Promise<void> {
    const installations = await this.repo.listPluginInstallations(tenantId);
    for (const installation of installations.filter((row) => row.status === 'enabled')) {
      const manifest = this.registered.get(installation.plugin_id);
      if (!manifest) {
        this.log.warn('Enabled plugin is not registered in this deployment; skipping startup migration', {
          tenantId,
          pluginId: installation.plugin_id,
        });
        continue;
      }
      if (installation.installed_version !== manifest.version) {
        await this.repo.setPluginInstallationStatus(tenantId, manifest.id, 'installed');
        continue;
      }
      await this.repo.withPluginLifecycleLock(tenantId, manifest.id, async () => {
        await this.migrations.runPluginMigrations(tenantId, manifest);
      });
    }
  }

  private requireRegistered(pluginId: string): PluginManifest {
    const manifest = this.registered.get(pluginId);
    if (!manifest) throw new Error(`Plugin "${pluginId}" is not available in this deployment`);
    return manifest;
  }

  private async assertTenant(tenantId: string): Promise<void> {
    if (!(await this.repo.getTenant(tenantId))) throw new Error(`Tenant "${tenantId}" does not exist`);
  }

  private async assertMarketplaceEligible(tenantId: string, manifest: PluginManifest): Promise<void> {
    if (!this.isCompatible(manifest)) throw new Error(`Plugin "${manifest.id}" is incompatible with this platform version`);
    if (!(await this.isEntitledForTier(tenantId, manifest))) {
      throw new Error(`Tenant "${tenantId}" subscription does not include "${manifest.marketplace?.subscriptionFeature ?? manifest.entitlement}"`);
    }
  }

  private async isEntitledForTier(tenantId: string, manifest: PluginManifest): Promise<boolean> {
    const feature = manifest.marketplace?.subscriptionFeature ?? manifest.entitlement;
    const isTierFeature = Object.values(FEATURES_MAP).some((features) => features.includes(feature));
    return !isTierFeature || this.repo.checkFeature(tenantId, feature);
  }

  private async assertDependenciesInstalled(tenantId: string, manifest: PluginManifest): Promise<void> {
    for (const dependency of manifest.dependencies) {
      const installation = await this.repo.getPluginInstallation(tenantId, dependency);
      if (!installation || !['installed', 'enabled', 'disabled'].includes(installation.status)) {
        throw new Error(`Plugin "${manifest.id}" requires "${dependency}" to be installed first`);
      }
    }
  }

  private async assertDependenciesEnabled(tenantId: string, manifest: PluginManifest): Promise<void> {
    for (const dependency of manifest.dependencies) {
      if (!(await this.repo.isEnabled(tenantId, dependency))) {
        throw new Error(`Plugin "${manifest.id}" requires dependency "${dependency}" enabled for "${tenantId}"`);
      }
    }
  }

  private isCompatible(manifest: PluginManifest): boolean {
    const current = process.env.EDUSCOLA_PLATFORM_VERSION ?? '0.1.0';
    const compatibility = manifest.marketplace?.compatibility;
    if (!compatibility) return true;
    return compareSemver(current, compatibility.minPlatformVersion) >= 0
      && (!compatibility.maxPlatformVersion || compareSemver(current, compatibility.maxPlatformVersion) <= 0);
  }

  // --- handler wiring ------------------------------------------------------

  private async buildContext(
    pluginId: string,
    tenantId: string,
    correlationId: string,
    causationId: string,
    academicYearId?: string,
  ): Promise<PluginExecutionContext> {
    const bus = this.bus;
    const database = this.database;
    const outbox = this.outbox;
    const db = this.tenantDb.forTenant(tenantId, academicYearId);
    const logger = this.logger.forComponent(`plugin:${pluginId}`);
    const manifest = this.requireRegistered(pluginId);
    const configuration = manifest.marketplace?.configurationSchema
      ? await this.repo.getPluginConfiguration(tenantId, pluginId)
      : {};
    return {
      tenantId,
      academicYearId,
      correlationId,
      causationId,
      configuration,
      logger,
      db,
      ai: this.ai.forTenant(tenantId),
      async tx<T>(fn: (t: PluginTransaction) => Promise<T>, opts?: { allYears?: boolean }): Promise<T> {
        const staged: { subject: string; envelope: EventEnvelope }[] = [];
        const txYear = opts?.allYears ? ALL_YEARS : academicYearId;
        const result = await database.withTenantTxFromContext(async (tenantTx) => {
          const t: PluginTransaction = {
            query: (sql, params = []) => tenantTx.query(sql, params),
            inYear: (yearId, inner) => tenantTx.inYear(yearId, inner),
            emit: (type, version, payload) => {
              staged.push(
                bus.buildEnvelope({ type, version, tenantId, source: pluginId, correlationId, causationId, academicYearId, payload }),
              );
            },
          };
          const out = await fn(t);
          for (const s of staged) await outbox.enqueue(tenantTx, s.subject, s.envelope);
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
      await this.context.run(
        {
          tenantId: env.tenantId,
          correlationId: env.correlationId,
          causationId: env.id,
          academicYearId: env.academicYearId,
        },
        async () => {
          const ctx = await this.buildContext(pluginId, env.tenantId, env.correlationId, env.id, env.academicYearId);
          await handler(env.payload, ctx);
        },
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
      try {
        const payload = await this.context.run(
          {
            tenantId: req.tenantId,
            correlationId: req.correlationId,
            causationId: req.id,
            academicYearId: req.academicYearId,
          },
          async () => {
            const ctx = await this.buildContext(pluginId, req.tenantId, req.correlationId, req.id, req.academicYearId);
            return handler(req.payload, ctx);
          },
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
