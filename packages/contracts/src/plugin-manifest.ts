import { z } from 'zod';

/**
 * Plugin Manifest — the declarative contract a plugin MUST publish. The plugin
 * runtime validates this at registration; an invalid manifest is rejected
 * before the plugin can touch a tenant. This is the enforcement that keeps the
 * ecosystem coherent.
 */

const idPattern = /^[a-z][a-z0-9-]*$/;
const namespacePattern = /^[a-z][a-z0-9_]*$/;
const semverPattern = /^\d+\.\d+\.\d+$/;
const permissionPattern = /^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)+$/;

export const PluginCategorySchema = z.enum([
  'academic',
  'healthcare',
  'engineering',
  'business',
  'finance',
  'research',
  'integration',
  'communication',
  'ai',
  'other',
]);

const PluginCompatibilitySchema = z.object({
  minPlatformVersion: z.string().regex(semverPattern),
  maxPlatformVersion: z.string().regex(semverPattern).optional(),
});

export const PluginMarketplaceSchema = z.object({
  displayName: z.string().min(1).optional(),
  description: z.string().min(1).optional(),
  subscriptionFeature: z.string().min(1).optional(),
  category: PluginCategorySchema.optional(),
  /** Existing dashboard feature keys whose routes/navigation this plugin powers. */
  features: z.array(z.string().regex(/^[a-z][a-z0-9.-]*$/)).optional(),
  icon: z.string().min(1).optional(),
  publisher: z.string().min(1).optional(),
  official: z.boolean().optional(),
  documentationUrl: z.string().url().optional(),
  compatibility: PluginCompatibilitySchema.optional(),
  capabilities: z.array(z.string().min(1)).optional(),
  permissions: z.array(z.string().regex(permissionPattern)).optional(),
  /**
   * Prefix of `permissions` when it is not the plugin id (e.g. the `internships`
   * plugin declares `stages.*`). Must be a single kebab-case segment.
   */
  permissionNamespace: z.string().regex(idPattern).optional(),
  configurationSchema: z.record(z.unknown()).optional(),
  /** Built-in platform foundations cannot be uninstalled from a tenant. */
  required: z.boolean().optional(),
  /**
   * False when the plugin calls a service outside the installation (the AI
   * assistant). Omitted means the plugin runs on the local backend.
   */
  offlineCompatible: z.boolean().optional(),
});
export type PluginMarketplace = z.infer<typeof PluginMarketplaceSchema>;

/** A migration a plugin applies to each tenant schema it is enabled on. */
export const PluginMigrationSchema = z.object({
  /** Stable, ordered id. Ledger keys on (tenant, plugin, migrationId) for idempotency. */
  id: z.string().min(1),
  /** Forward SQL. Tables MUST be namespaced with the plugin's data.namespace prefix. */
  up: z.string().min(1),
  /**
   * Optional rollback SQL (emergency use via the umzug-backed MigrationService).
   * Additive: existing manifests without `down` stay valid; down() on a
   * migration that has none fails loudly instead of guessing.
   */
  down: z.string().min(1).optional(),
});
export type PluginMigration = z.infer<typeof PluginMigrationSchema>;

/** An event a plugin declares it publishes (documented + versioned contract). */
export const EventContractSchema = z.object({
  type: z.string().regex(/^[a-z0-9-]+\.[a-z0-9-]+\.[a-z0-9-]+$/),
  version: z.number().int().positive(),
});
export type EventContract = z.infer<typeof EventContractSchema>;

/** A request/reply operation a plugin declares it serves. */
export const RpcContractSchema = z.object({
  operation: z.string().min(1),
  version: z.number().int().positive(),
});
export type RpcContract = z.infer<typeof RpcContractSchema>;

/** UI contribution contract (declaration only — no page builder). */
/**
 * `can` on a contribution = the permission (one of the plugin's own) the viewer
 * must hold for the host to show it; the host filters, the plugin only declares.
 * `section` groups entries (legacy flat menu); role interfaces use `spaces`.
 */
const canSchema = z.string().regex(permissionPattern).optional();
export const UiContributionSchema = z.object({
  routes: z
    .array(z.object({ path: z.string(), title: z.string(), can: canSchema }))
    .default([]),
  navEntries: z
    .array(z.object({ label: z.string(), to: z.string(), icon: z.string().optional(), can: canSchema, section: z.string().optional() }))
    .default([]),
  /** Landing page per capacity, first match wins (most specific first). */
  home: z.array(z.object({ to: z.string(), can: canSchema })).default([]),
  widgets: z
    .array(z.object({ id: z.string(), title: z.string(), can: canSchema }))
    .default([]),
  slots: z
    .array(z.object({ slot: z.string(), component: z.string() }))
    .default([]),
  /**
   * Role spaces: each is its OWN interface (home, menu, routes, screens), opened
   * by holding ANY of `can`. The host shows a viewer only the spaces they hold —
   * filtered server-side, together with each space's menu — and a viewer with
   * several spaces switches between them; menus are never merged across spaces.
   * Order = landing priority. `relation` names a relation the host must also
   * confirm for the viewer (e.g. `jury`: they actually sit on a jury), so a
   * space limited to the viewer's own files is not offered empty.
   */
  spaces: z
    .array(z.object({
      id: z.string().regex(/^[a-z][a-z0-9-]*$/),
      label: z.string(),
      icon: z.string().optional(),
      can: z.array(z.string().regex(permissionPattern)).min(1),
      relation: z.string().optional(),
      /** The space's menu, first visible entry = its home. An entry without `can` follows the space's. */
      menu: z.array(z.object({
        id: z.string().regex(/^[a-z][a-z0-9-]*$/),
        label: z.string(),
        icon: z.string().optional(),
        can: z.array(z.string().regex(permissionPattern)).optional(),
      })).min(1),
    }))
    .default([]),
});
export type UiContribution = z.infer<typeof UiContributionSchema>;
export type UiSpace = UiContribution['spaces'][number];

export const PluginManifestSchema = z.object({
  id: z.string().regex(idPattern, 'id must be kebab-case starting with a letter'),
  name: z.string().min(1),
  version: z.string().regex(semverPattern, 'version must be semver (x.y.z)'),

  /** Contract-level dependencies (other plugin ids this one needs enabled). */
  dependencies: z.array(z.string().regex(idPattern)).default([]),

  /** Owned data namespace. Enforced as the table prefix inside the tenant schema. */
  data: z.object({
    namespace: z.string().regex(namespacePattern, 'namespace must be snake_case'),
  }),

  publishes: z.array(EventContractSchema).default([]),
  subscribes: z.array(z.string().min(1)).default([]), // subject patterns
  rpc: z.array(RpcContractSchema).default([]),
  ui: UiContributionSchema.optional(),

  /** Entitlement key a tenant must hold to enable this plugin. */
  entitlement: z.string().min(1),

  /** Tenant marketplace metadata; omitted by legacy manifests and safely defaulted. */
  marketplace: PluginMarketplaceSchema.optional(),

  migrations: z.array(PluginMigrationSchema).default([]),
});

export type PluginManifest = z.infer<typeof PluginManifestSchema>;

export type PluginInstallationStatus = 'available' | 'installed' | 'enabled' | 'disabled' | 'failed' | 'uninstalled';

/** Safe tenant-facing marketplace DTO; never includes migration SQL or raw table rows. */
export interface PluginMarketplacePlugin {
  id: string;
  name: string;
  displayName: string;
  description: string;
  category: z.infer<typeof PluginCategorySchema>;
  icon: string | null;
  version: string;
  publisher: string;
  official: boolean;
  documentationUrl: string | null;
  compatibility: z.infer<typeof PluginCompatibilitySchema>;
  dependencies: string[];
  capabilities: string[];
  permissions: string[];
  configurationSchema: Record<string, unknown> | null;
  installationStatus: PluginInstallationStatus;
  installedVersion: string | null;
  hasConfiguration: boolean;
  lifecycleError: string | null;
  entitled: boolean;
  compatible: boolean;
  dependenciesSatisfied: boolean;
  updateAvailable: boolean;
  required: boolean;
  /** False when the plugin needs Internet. Omitted on older clients is treated as true. */
  offlineCompatible: boolean;
}

export interface ManifestValidationResult {
  valid: boolean;
  manifest?: PluginManifest;
  errors: string[];
}

/** Validate a raw manifest object against the schema + cross-field invariants. */
export function validateManifest(raw: unknown): ManifestValidationResult {
  const parsed = PluginManifestSchema.safeParse(raw);
  if (!parsed.success) {
    return { valid: false, errors: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`) };
  }
  const m = parsed.data;
  const errors: string[] = [];

  // Every published/subscribed/rpc "plugin" token must be this plugin for publishes,
  // and migrations must namespace their tables. These are the invariants that keep
  // ownership boundaries real rather than aspirational.
  for (const ev of m.publishes) {
    const owner = ev.type.split('.')[0];
    if (owner !== m.id) {
      errors.push(`publishes.${ev.type}: a plugin may only publish events under its own id ("${m.id}.*")`);
    }
  }
  for (const mig of m.migrations) {
    if (!mig.up.includes(`${m.data.namespace}__`)) {
      errors.push(`migrations.${mig.id}: migration SQL must create objects namespaced with "${m.data.namespace}__"`);
    }
  }
  if (new Set(m.dependencies).size !== m.dependencies.length) {
    errors.push('dependencies: duplicate plugin ids are not allowed');
  }
  if (m.dependencies.includes(m.id)) {
    errors.push(`dependencies: plugin "${m.id}" cannot depend on itself`);
  }
  if (new Set(m.marketplace?.features ?? []).size !== (m.marketplace?.features ?? []).length) {
    errors.push('marketplace.features: duplicate feature keys are not allowed');
  }
  if (new Set(m.marketplace?.permissions ?? []).size !== (m.marketplace?.permissions ?? []).length) {
    errors.push('marketplace.permissions: duplicate permission keys are not allowed');
  }
  const permissionNs = m.marketplace?.permissionNamespace ?? m.id;
  const declared = new Set(m.marketplace?.permissions ?? []);
  for (const permission of declared) {
    if (!permission.startsWith(`${permissionNs}.`)) {
      errors.push(`marketplace.permissions.${permission}: permission must be namespaced to "${permissionNs}"`);
    }
  }
  const uiCans = [
    ...(m.ui?.routes ?? []), ...(m.ui?.navEntries ?? []), ...(m.ui?.home ?? []), ...(m.ui?.widgets ?? []),
    ...(m.ui?.spaces ?? []).flatMap((sp) => [...sp.can, ...sp.menu.flatMap((e) => e.can ?? [])]).map((can) => ({ can })),
  ].map((c) => c.can).filter((c): c is string => !!c);
  const spaceIds = (m.ui?.spaces ?? []).map((sp) => sp.id);
  if (new Set(spaceIds).size !== spaceIds.length) errors.push('ui.spaces: duplicate space ids are not allowed');
  for (const sp of m.ui?.spaces ?? []) {
    const ids = sp.menu.map((e) => e.id);
    if (new Set(ids).size !== ids.length) errors.push(`ui.spaces.${sp.id}: duplicate menu ids are not allowed`);
  }
  for (const can of uiCans) {
    if (!declared.has(can)) errors.push(`ui: "can" ${can} is not one of marketplace.permissions`);
  }
  const configSchema = m.marketplace?.configurationSchema;
  if (configSchema) {
    const rawProperties = configSchema.properties;
    const properties = rawProperties && typeof rawProperties === 'object' && !Array.isArray(rawProperties)
      ? rawProperties as Record<string, unknown>
      : {};
    if (rawProperties !== undefined && (!rawProperties || typeof rawProperties !== 'object' || Array.isArray(rawProperties))) {
      errors.push('marketplace.configurationSchema.properties must be an object');
    }
    if (configSchema.required !== undefined && (
      !Array.isArray(configSchema.required) || configSchema.required.some((key) => typeof key !== 'string')
    )) {
      errors.push('marketplace.configurationSchema.required must be an array of property names');
    } else if (Array.isArray(configSchema.required)) {
      errors.push(...configSchema.required
        .filter((key): key is string => typeof key === 'string' && !(key in properties))
        .map((key) => `marketplace.configurationSchema.required.${key} is not defined in properties`));
    }
    if (configSchema.additionalProperties !== undefined && typeof configSchema.additionalProperties !== 'boolean') {
      errors.push('marketplace.configurationSchema.additionalProperties must be a boolean');
    }
    for (const [key, definition] of Object.entries(properties)) {
      if (!definition || typeof definition !== 'object' || Array.isArray(definition)) {
        errors.push(`marketplace.configurationSchema.properties.${key} must be an object`);
        continue;
      }
      const property = definition as Record<string, unknown>;
      if (property.type !== undefined && !['string', 'number', 'integer', 'boolean', 'array', 'object', 'null'].includes(String(property.type))) {
        errors.push(`marketplace.configurationSchema.properties.${key}.type is unsupported`);
      }
      if (property.enum !== undefined && !Array.isArray(property.enum)) {
        errors.push(`marketplace.configurationSchema.properties.${key}.enum must be an array`);
      }
    }
  }
  const compatibility = m.marketplace?.compatibility;
  if (
    compatibility?.maxPlatformVersion &&
    compareVersions(compatibility.minPlatformVersion, compatibility.maxPlatformVersion) > 0
  ) {
    errors.push('marketplace.compatibility: minimum platform version cannot exceed maximum platform version');
  }

  return errors.length ? { valid: false, errors } : { valid: true, manifest: m, errors: [] };
}

function compareVersions(a: string, b: string): number {
  const left = a.split('.').map(Number);
  const right = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    if (left[i] !== right[i]) return left[i] - right[i];
  }
  return 0;
}

/** Validate JSON configuration against the manifest's supported JSON Schema subset. */
export function validatePluginConfiguration(schema: Record<string, unknown> | undefined, value: unknown): string[] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return ['configuration must be a JSON object'];
  if (!schema) return [];

  const config = value as Record<string, unknown>;
  const properties = schema.properties && typeof schema.properties === 'object' && !Array.isArray(schema.properties)
    ? schema.properties as Record<string, Record<string, unknown>>
    : {};
  const required = Array.isArray(schema.required) ? schema.required.filter((key): key is string => typeof key === 'string') : [];
  const errors = required.filter((key) => !(key in config)).map((key) => `${key} is required`);

  if (schema.additionalProperties === false) {
    errors.push(...Object.keys(config).filter((key) => !(key in properties)).map((key) => `${key} is not allowed`));
  }

  for (const [key, entry] of Object.entries(config)) {
    const definition = properties[key];
    if (!definition) continue;
    const type = definition.type;
    const matches =
      type === undefined ||
      (type === 'string' && typeof entry === 'string') ||
      (type === 'number' && typeof entry === 'number' && Number.isFinite(entry)) ||
      (type === 'integer' && typeof entry === 'number' && Number.isInteger(entry)) ||
      (type === 'boolean' && typeof entry === 'boolean') ||
      (type === 'array' && Array.isArray(entry)) ||
      (type === 'object' && !!entry && typeof entry === 'object' && !Array.isArray(entry)) ||
      (type === 'null' && entry === null);
    if (!matches) errors.push(`${key} must be ${String(type)}`);
    if (Array.isArray(definition.enum) && !definition.enum.some((candidate) => Object.is(candidate, entry))) {
      errors.push(`${key} must be one of the configured values`);
    }
  }
  return errors;
}
