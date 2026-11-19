# Plugin Marketplace

The Marketplace is a tenant-scoped management surface over the existing local
plugin runtime. It does not load packages, download JavaScript, or make the
gateway depend on plugin code.

## Architecture and data ownership

- The authoritative catalog is the set of `PluginModule`s registered by the
  server entrypoint. Registration validates each manifest and writes its
  canonical JSON to `control_plane.plugins`.
- `PluginRuntime` combines that catalog with the caller tenant's
  `plugin_installations` rows. The gateway exposes it through authenticated
  tenant RPCs; it never queries PostgreSQL.
- Installation/version/status/configuration and lifecycle audit records are
  control-plane metadata. Plugin business tables and migration ledgers remain
  in the tenant schema. Disabling or uninstalling a plugin does not drop its
  tables or migration history.
- Existing tenants retain their installation states. Startup runs pending
  migrations only for enabled plugins whose installed version matches the
  registered version. A version mismatch moves the plugin to `installed`
  (inactive) until an Admin explicitly runs Update and reactivates it.
- New tenants receive the starter foundation (`students`, `teachers`,
  `courses`, `classes`, `programs`, `modules`, `payments`), subject to their
  tier. Other registered plugins remain available but uninstalled. This is a
  default for a new organization, not tenant-name-specific behavior.

## Manifest and registry

`PluginManifestSchema` in `packages/contracts/src/plugin-manifest.ts` extends
the existing manifest; it is not a second plugin contract. `marketplace`
metadata is optional for old manifests and includes:

```ts
marketplace: {
  displayName?: string;
  description?: string;
  category?: 'academic' | 'healthcare' | 'engineering' | 'business' |
    'finance' | 'research' | 'integration' | 'communication' | 'ai' | 'other';
  features?: string[];
  icon?: string;
  subscriptionFeature?: string;
  publisher?: string;
  official?: boolean;
  documentationUrl?: string;
  compatibility?: { minPlatformVersion: string; maxPlatformVersion?: string };
  capabilities?: string[];
  permissions?: string[];
  configurationSchema?: Record<string, unknown>;
  required?: boolean;
}
```

Dependencies continue to use the established top-level `dependencies` field.
IDs, semantic versions, permission namespaces, configuration schema shape,
compatibility ranges, duplicate dependencies, unknown dependencies and cycles
are validated. Only locally registered first-party modules are publishable.
Legacy official plugins receive catalog category/name fallbacks; the catalog
never invents entries for modules that are not registered.

`subscriptionFeature` maps a plugin's legacy `entitlement` to a feature from
`FEATURES_MAP` when the identifiers differ (for example `payments` to
`student-payments`). A known feature is checked against the tenant's current
tier. An entitlement key that is not part of `FEATURES_MAP` is not treated as
a new billing entitlement; adding pricing remains a subscription-contract
change. Plugin `features` map active installation state to existing dashboard
feature keys so the shell and route gates can hide disabled modules.

## API and authorization

The tenant Admin surface is `GET /administration/marketplace` and
`POST /administration/marketplace/:pluginId/{install,activate,deactivate,update,uninstall}`,
plus `PUT /administration/marketplace/:pluginId/configuration`. Every route
requires authentication and the tenant's `Admin` role. The tenant ID comes
from the verified request context; it is never accepted from a body or query.
Lifecycle RPCs use that same tenant ID for control-plane rows and migration
target selection.

The existing `FeatureGuard` remains the role/tier authorization system.
Plugin handlers still execute only when the runtime sees `status='enabled'`;
this makes a disabled plugin fail closed even for direct API calls or stale
browser navigation. Existing role grants are not widened on install. The
marketplace does not add a separate RBAC model: plugin-declared permission
metadata is catalog information, while effective API authorization continues
to use the gateway's existing feature keys and guards.

The `subscription` response now includes the plugin-backed feature keys and
the subset enabled for that tenant. The web app intersects those with tier and
role grants when rendering navigation and guarding routes. Lifecycle changes
refresh that state.

## Lifecycle

| Operation | Behavior |
|---|---|
| Discover | Reads the registered catalog and this tenant's installation state. |
| Install | Checks platform compatibility, subscription eligibility and installed dependencies, then ALWAYS runs the plugin's tenant migrations (no plugin can defer them to activation) and records the version. Duplicate installation is rejected. |
| Activate | Requires an installed plugin, rechecks compatibility/tier/dependency activation, runs pending migrations, and marks the row enabled. |
| Deactivate | Marks the row disabled; plugin data is retained. Refuses when another installed plugin depends on it. |
| Configure | Validates against the manifest schema and stores the tenant-specific JSON using the existing `encryptField` mechanism (encrypted when `ENCRYPTION_AT_REST` is enabled). Only the owning plugin's execution context receives its decrypted settings; marketplace reads return a configuration-present flag, never values. |
| Update | Requires an installed plugin, checks compatibility and rejects downgrades, runs pending migrations (whether or not the plugin is active), and records the deployed version. The plugin stays inactive after an update when it was inactive. |
| Uninstall | Requires the plugin to be disabled and have no installed dependents. It marks the installation `uninstalled`; it never drops business data. |

Lifecycle changes are serialized by a tenant/plugin PostgreSQL advisory lock.
Failures are surfaced to the caller, retained on the installation row where
applicable, and written to `plugin_lifecycle_operations` with actor and
tenant attribution. The migration ledger remains the idempotency boundary.
Migrations are local, trusted SQL from the deployed manifest; there is no
remote migration or executable-upload path.

## Adding an official plugin

1. Create a local `plugins/<id>` package following
   [plugins.md](plugins.md), with a stable kebab-case ID and namespaced data.
2. Add marketplace metadata to its existing manifest. Declare top-level
   dependencies, an accurate `subscriptionFeature` where needed, capabilities,
   permissions, compatibility and a configuration schema if it accepts
   settings. Never put secrets in catalog metadata.
3. Use only its tenant-scoped `ctx.db` and `ctx.request`/`ctx.publish` contracts.
   Read the plugin's own settings from `ctx.configuration`; do not ask the
   browser to retrieve stored secret values.
4. Add it to the trusted local plugin list in the server entrypoints. It becomes
   discoverable after registration; it is not installed for existing tenants
   automatically.
5. Add additive tenant migrations and register the plugin in tests. Verify
   install/activate/deactivate/update/uninstall, dependencies, and two-tenant
   configuration isolation with `npm run e2e:registration`, then run build,
   boundaries, and the relevant plugin suite.

## Current boundary

`PluginManifest.ui` remains declarative and the dashboard does not execute
plugin-provided components. The marketplace activates backend modules and
gates existing dashboard features; adding new frontend routes/components still
requires a trusted local web-app change. Third-party publishing, billing,
version history, screenshots, and a dynamic permission editor are not
implemented.
