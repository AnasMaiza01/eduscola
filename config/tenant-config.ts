import { readFileSync } from 'fs';
import { join } from 'path';
import * as yaml from 'js-yaml';

/**
 * Tenant configuration (loaded by nestjs-config as the "tenant-config"
 * namespace). The VALUES live in YAML next to this file so ops can adjust
 * settings without touching code:
 *
 *   tenant-defaults.yml   → settings every new tenant starts from
 *   tenant-overrides.yml  → per-tenant-code overrides (deep-merged over defaults)
 *
 * Consumed through TenantSettingsService (apps/core/src/config), which merges
 * defaults + overrides for a tenant code. Applied at PROVISIONING time (the
 * resolved values are persisted onto the control-plane tenant row); editing
 * YAML later does not silently mutate existing tenants.
 */

export interface TenantSettings {
  /** IANA timezone stamped on the tenant row when the org is created. */
  timezone?: string;
  /** Default UI locale hint (informational; the SPA may use it later). */
  locale?: string;
  /**
   * Optional dedicated DB host for very large tenants (documentation of intent
   * for ops tooling — the platform itself keeps schema-per-tenant on the
   * shared cluster unless infrastructure is migrated).
   */
  dbHost?: string;
}

function loadYaml(file: string): Record<string, unknown> {
  try {
    return (yaml.load(readFileSync(join(__dirname, file), 'utf8')) as Record<string, unknown>) ?? {};
  } catch {
    return {}; // missing/invalid file → empty layer, defaults still apply
  }
}

export default {
  defaults: loadYaml('tenant-defaults.yml') as TenantSettings,
  overrides: loadYaml('tenant-overrides.yml') as Record<string, TenantSettings>,
};
