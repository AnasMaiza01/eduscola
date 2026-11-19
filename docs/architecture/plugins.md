# Plugins

> **Status:** current state, verified 2026-09-24 against `plugins/`,
> `packages/contracts/src/plugin*.ts`, `apps/core/src/plugins/` and
> `apps/server/src/`. Part of the [architecture docs](overview.md).

Business functionality is split into **plugins**: one npm workspace package
per business module (`plugins/<name>`, package `@eduscola/plugin-<name>`).
The platform (`apps/core`) knows nothing about any specific plugin. It only
knows the plugin contract.

## Package shape

Every plugin has exactly three tracked files:

```
plugins/<name>/
├── package.json     "main": "src/index.ts", depends on @eduscola/contracts only
├── tsconfig.json
└── src/index.ts     manifest + migrations + SQL + handlers, all in one file (56–1 839 lines)
```

Every plugin's only import is `@eduscola/contracts`. `ai-assistant` used to
import a vendor SDK; it now asks the platform's AI service through `ctx.ai`.

## The contract

Defined in `packages/contracts/src/plugin.ts` and `plugin-manifest.ts`.
A plugin default-exports a `PluginModule`:

```ts
interface PluginModule {
  readonly manifest: PluginManifest;
  register(reg: PluginRegistration): void | Promise<void>;
  // reg.onRequest(operation, version, handler)  — RPC handler
  // reg.onEvent(type, version, handler)         — event subscriber
}
```

### Manifest (`PluginManifestSchema`, zod)

| Field | Rule |
|---|---|
| `id` | kebab-case (`^[a-z][a-z0-9-]*$`) |
| `name`, `version` | version is `x.y.z` |
| `dependencies` | other plugin ids (default `[]`) |
| `data.namespace` | snake_case. The prefix of every table the plugin owns (`<namespace>__<table>`) |
| `publishes` | `{type: "<plugin>.<aggregate>.<event>", version}` |
| `subscribes` | subject patterns |
| `rpc` | `{operation, version}` it serves |
| `ui` | optional declaration only (routes/nav/slots); the SPAs don't read it |
| `entitlement` | key a tenant must hold for `enableForTenant` to succeed |
| `migrations` | `[{ id, up, down? }]` |

`validateManifest()` adds two cross-field checks:

- every `publishes[].type` must start with the plugin's own `id`;
- every migration's `up` SQL must **contain** the string `<namespace>__`.

A failing manifest throws `PluginContractError` at registration, before the
plugin can run.

### Execution context (`PluginExecutionContext`)

Built per message by the runtime (`buildContext` in
`apps/core/src/plugins/plugin-runtime.service.ts`):

| Member | What it is |
|---|---|
| `tenantId`, `correlationId`, `causationId` | from the incoming envelope |
| `logger` | component logger `plugin:<id>` (plugins must not use `console`) |
| `db.query(sql, params)` | tenant-scoped query, `search_path = t_<tenant>` |
| `tx(fn)` | one tenant transaction. `t.emit()` stages events into the **outbox** in the same commit; they're relayed after commit (at-least-once) |
| `publish(type, version, payload)` | emit an event now (not transactional) |
| `request(target, operation, version, payload)` | RPC to another plugin over the bus, bound to the same tenant |

## Isolation

What keeps plugins independent today:

| Mechanism | Enforced by |
|---|---|
| No import of another plugin or of `apps/core` | dependency-cruiser (`no-plugin-to-plugin`, `no-plugin-to-core`). See [boundaries.md](boundaries.md) |
| Communication only through the bus (`ctx.request` / `ctx.publish`) | the above rules, since there's no other way to reach another plugin |
| Own tables only, prefixed by namespace | `validateManifest` substring check on migration SQL. Runtime SQL is not checked |
| Runs only for tenants that enabled it | the runtime checks `plugin_installations` on **every** RPC/event dispatch (`isEnabled`). A disabled plugin answers `PLUGIN_DISABLED` |
| Tenant-bound DB access | `search_path` (see [tenancy.md](tenancy.md)) |

Not enforced: `ctx.request` doesn't check the target against the caller's
manifest `dependencies`. **No plugin declares any `dependencies` today** (all
35 are `[]`), and cross-plugin calls are made freely. Convention requires them
to be best-effort (a failed reply degrades to a default rather than
throwing).

## Registration and loading (current mechanism)

There is **no auto-discovery**. Plugins are imported by hand in the process
entrypoints and passed to `PluginRuntime.register()` in a loop.

| File | Plugin list | Used by |
|---|---|---|
| `apps/server/src/dev.ts` | 33 hand-written imports (`LOADED_PLUGINS`) | **what actually runs**: pm2 `eduscola2-prod` and `eduscola2-backend` (`npm run dev:server`) |
| `apps/server/src/main.ts` | the same 33 imports, duplicated | `npm run core` (standalone core process, not used by any running environment) |
| `apps/server/src/plugins.registry.ts` | exports `LOADED_PLUGINS = [testPing]` | `apps/server/src/e2e.ts`: the platform smoke harness behind `npm run e2e` and `npm run e2e:nats` (the only script that exercises the NATS transport) |

The two 33-entry lists are identical today, but nothing keeps them in sync.

`PluginRuntime.register(module)` validates the manifest, upserts it into
`control_plane.plugins`, calls `module.register()` to collect handlers, and
wires each handler **once** on the bus with a wildcard tenant. Per-tenant
enablement is re-checked at dispatch.

`PluginRuntime.enableForTenant(tenantId, pluginId)` checks the plugin is
registered, the tenant exists, the tenant holds the plugin's entitlement,
and every declared dependency is enabled. It then runs the plugin's
migrations for that tenant and marks it `enabled` in
`plugin_installations`.

At boot, the server registers the trusted local plugin set and preserves each
tenant's stored installation status. Pending migrations run for plugins already
enabled at the same installed version. A deployed version mismatch leaves the
plugin inactive for an Admin-reviewed Marketplace update. New tenants receive
the starter foundation only; other registered plugins are opt-in. See
[plugin-marketplace.md](plugin-marketplace.md) for the lifecycle, subscription
mapping, configuration and audit behavior.

The legacy `enableForTenant()` path remains for existing tests and internal
compatibility. Marketplace installation uses the current subscription tier
when the manifest maps its entitlement to a `FEATURES_MAP` key; it does not
create a second billing source of truth.

## Plugin migrations

- Declared inline in each plugin's `manifest.migrations` as `{ id, up, down? }`
  SQL strings, ~130 in total across the 35 plugins (counts in the table below).
  Many declare a `down`.
- Applied by `MigrationService.up(tenantId, manifest)`
  (`apps/core/src/migrations/migration.service.ts`, umzug), called through
  `MigrationRunner.runPluginMigrations` from the plugin lifecycle. Pending
  migrations run inside `Database.withTenantTx`, with `search_path =
  "t_<tenant>", "control_plane"`.
- Recorded in `control_plane.migration_ledger` with key
  `(scope = <tenantId>, plugin_id, migration_id)`. **A migration id must never
  change.** A changed id is treated as a new migration and runs again.
- They must be idempotent (`CREATE TABLE IF NOT EXISTS`, guarded `ALTER`s)
  because tenants can also be touched by the Prisma fan-out. See
  [database.md](database.md).

## Current plugins

`entitlement` equals the plugin id except where shown. `migr` counts manifest
migrations, `rpc`/`evt` count `onRequest`/`onEvent` registrations in
`src/index.ts`.

| Plugin | Loaded at runtime | migr | rpc | evt | Notes |
|---|---|---|---|---|---|
| admissions | yes | 2 | 8 | 1 | |
| ai-assistant | yes | 0 | 1 | 0 | read-only; asks the model through `ctx.ai` (core picks the provider) |
| analytics | yes | 0 | 3 | 0 | read-only aggregation over the bus |
| attendance | yes | 3 | 9 | 1 | |
| audit | yes | 1 | 7 | 0 | written to by the gateway `AuditInterceptor` |
| blog | yes | 1 | 7 | 1 | |
| cash | yes | 1 | 19 | 1 | |
| classes | yes | 8 | 19 | 1 | |
| complaints | yes | 1 | 4 | 0 | |
| contact | yes | 1 | 5 | 1 | |
| courses | yes | 8 | 7 | 1 | |
| deliberation | yes | 2 | 7 | 0 | |
| documents | yes | 7 | 22 | 0 | |
| exams | yes | 4 | 14 | 1 | |
| feedback | yes | 1 | 7 | 0 | |
| grades | yes | 4 | 12 | 1 | |
| internships | yes | 9 | 35 | 0 | |
| iso-competency | yes | 1 | 25 | 1 | |
| materials | yes | 3 | 6 | 0 | entitlement `course-materials` |
| messages | yes | 2 | 11 | 0 | |
| modules | yes | 6 | 7 | 1 | |
| notifications | yes | 1 | 7 | 5 | |
| parents | yes | 1 | 10 | 1 | |
| payments | yes | 14 | 29 | 1 | |
| planning | yes | 1 | 10 | 0 | |
| programs | yes | 7 | 6 | 1 | |
| scheduling | yes | 9 | 28 | 1 | |
| search | yes | 0 | 1 | 0 | read-only |
| students | yes | 16 | 25 | 1 | |
| teacher-payments | yes | 7 | 18 | 1 | |
| teacher-sessions | yes | 4 | 12 | 0 | |
| teachers | yes | 3 | 8 | 1 | |
| transcripts | yes | 1 | 4 | 1 | |
| **import** | **no** | 1 | 0 | 0 | see below |
| **test-ping** | **only in `e2e.ts`** | 1 | 1 | 1 | see below |

### Exceptions and dead plugins

- **`import`:** not imported by `dev.ts`, `main.ts` or any registry, and
  referenced by nothing else. Its own header says it holds "database
  structure ONLY" for a staged import pipeline that was never built; the real
  import feature is `apps/gateway/src/import/import.controller.ts` (stateless).
  Its 5 tables are declared in the **Prisma tenant template**, so the Prisma
  fan-out creates them on the dev database. They don't exist in production,
  which is never migrated by Prisma (see [database.md](database.md)).
- **`test-ping`:** a test fixture plugin, registered only by the
  `apps/server/src/e2e.ts` harness through `plugins.registry.ts`. Its table
  is also declared in the Prisma tenant template.

## Documented / future intent (not current reality)

- The `.dependency-cruiser.cjs` header describes plugins depending on "the
  core SDK boundary (`@eduscola/core`)". No such SDK exists for plugins, and
  the rules forbid importing core.
- Manifest `ui` contributions are declared by the schema but not consumed. The
  SPAs define their routes and navigation by hand (`apps/web/src/App.tsx`,
  `utils/moduleLabels.ts`).
