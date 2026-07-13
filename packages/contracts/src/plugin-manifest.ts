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
export const UiContributionSchema = z.object({
  routes: z
    .array(z.object({ path: z.string(), title: z.string() }))
    .default([]),
  navEntries: z
    .array(z.object({ label: z.string(), to: z.string(), icon: z.string().optional() }))
    .default([]),
  slots: z
    .array(z.object({ slot: z.string(), component: z.string() }))
    .default([]),
});
export type UiContribution = z.infer<typeof UiContributionSchema>;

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

  migrations: z.array(PluginMigrationSchema).default([]),
});

export type PluginManifest = z.infer<typeof PluginManifestSchema>;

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

  return errors.length ? { valid: false, errors } : { valid: true, manifest: m, errors: [] };
}
