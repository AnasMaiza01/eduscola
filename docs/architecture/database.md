# Database and migrations

> **Status:** current state, verified 2026-09-24 against the code **and** with
> read-only queries on the dev (`eduscola2`) and production
> (`eduscola2_prod`) databases. Part of the [architecture docs](overview.md).
> The short operator map is [`prisma/README.md`](../../prisma/README.md).
>
> This document describes the four migration mechanisms as they are. It does
> not propose unifying them.

## Layout

One PostgreSQL database per environment:

| Environment | Database | Written by |
|---|---|---|
| dev | `eduscola2` (the `DATABASE_URL` in the repo's `.env`) | the dev process (`eduscola2-backend`), the e2e suites, `deploy.sh` step 3 |
| prod | `eduscola2_prod` | the prod process (`eduscola2-prod`, env from the out-of-repo `/root/eduscola2-prod.config.cjs`) |

Inside each database:

| Schema | What | Tables |
|---|---|---|
| `control_plane` | platform metadata, shared by all tenants | 16 tables: `tenants`, `users`, `user_tenants`, `roles`, `entitlements`, `plugins`, `plugin_installations`, `migration_ledger`, `outbox`, `subscription_requests`, `super_admin_audit`, `leads`, `cms_documents`, `cms_revisions`, `cms_media`, `site_events` |
| `t_<tenantId>` (one per tenant) | that tenant's business data | `<namespace>__<table>`, each owned by the plugin whose manifest `data.namespace` is `<namespace>` |

Runtime SQL is raw, parameterised `pg` (`apps/core/src/database/`). No
runtime code reads through a Prisma client. Prisma clients are generated
into the gitignored `prisma/generated/` for tooling only.

## The four migration mechanisms

| # | Mechanism | Source files | Applies to | Executed by | When | Ledger |
|---|---|---|---|---|---|---|
| **1** | **Control-plane runtime migrations** | `apps/core/src/migrations/control-plane.migrations.ts`: 47 entries, `0001_tenants` … `0047_document_logo_toggle`, SQL strings | `control_plane` | `MigrationService.upControlPlane()` (umzug) via `MigrationRunner.runControlPlane()` | at **every boot** of `dev.ts` / `main.ts`; on demand with `npm run migrate` / `npm run migrate:control` | `control_plane.migration_ledger`, scope `__control__`, plugin `__core__` |
| **2** | **Plugin manifest migrations** | `plugins/<name>/src/index.ts` → `manifest.migrations` (`{id, up, down?}`), ~130 total | `t_<tenant>` | `MigrationService.up(tenantId, manifest)` via `PluginRuntime.enableForTenant()` | at **every boot** of `dev.ts` (all tenants × all loaded plugins), at tenant provisioning, and whenever a plugin is enabled | `control_plane.migration_ledger`, scope `<tenantId>`, plugin `<pluginId>` |
| **3** | **Prisma control migrations** | `prisma/control/migrations/`: 16 folders (`0_init` + 15) | `control_plane` | `prisma migrate deploy` via `npm run prisma:migrate:control` | when someone runs `npm run prisma:migrate` (`deploy.sh` step 3 does) | `control_plane._prisma_migrations` |
| **4** | **Prisma tenant migrations** | `prisma/tenant/migrations/`: 53 folders; template `prisma/tenant/schema.prisma` (79 models) | every **active** `t_<tenant>` | `scripts/prisma-migrate-tenants.sh` via `npm run prisma:migrate:tenants` | same as #3 | `t_<tenant>._prisma_migrations` (one per schema) |

### Mechanism 1: control-plane runtime migrations

- Each entry is `{ id, up }`. They are applied in order and recorded in
  `migration_ledger`. The runner creates `migration_ledger` itself if it's
  missing.
- Runs on a client with `search_path = "control_plane"`.
- Contains schema changes **and** data changes (e.g. role-permission
  backfills). Mechanism 3 only has twins of some schema changes, which is why
  3 has 16 entries and 1 has 47.

### Mechanism 2: plugin manifest migrations

- Owned by each plugin, in its own file. Details:
  [plugins.md](plugins.md#plugin-migrations).
- Applied in `Database.withTenantTx(tenant)`, with `search_path =
  "t_<tenant>", "control_plane"`. That's why the ledger insert (an
  unqualified `migration_ledger`) lands in the control plane.
- `validateManifest` only checks that each `up` string *contains*
  `<namespace>__`.
- **This is the mechanism that creates a new tenant's tables.**
  `ProvisioningService` runs `CREATE SCHEMA` and then `enableForTenant()` for
  every registered plugin.

### Mechanisms 3 and 4: Prisma

- Schemas: `prisma/control/schema.prisma` (16 models) and
  `prisma/tenant/schema.prisma` (79 models, the per-tenant template).
- Connection: `prisma/env.ts` reads `DATABASE_URL` from the process
  environment, **else from the repo's `.env`**. The tenant project is
  schema-unqualified; the target schema comes from `PRISMA_TENANT_SCHEMA`.
- The fan-out script lists `schema_name FROM control_plane.tenants WHERE
  status = 'active'`. For each schema that has tables but no
  `_prisma_migrations` (i.e. created by mechanism 2), it computes an
  **additive alignment** diff against the template, refuses if the diff
  contains a `DROP`, executes it, baselines `0_init` as applied, then runs
  `prisma migrate deploy`.
- The template must therefore describe exactly what mechanism 2 creates, and
  every post-baseline Prisma migration must be idempotent. CLAUDE.md
  ("Prisma tenant template ⇄ runtime alignment") records the rules that keep
  this working (FK `onUpdate: NoAction`, partial indexes not declared,
  guarded SQL).

## What actually happens in each environment

Verified with read-only queries on 2026-09-24.

| | dev `eduscola2` | prod `eduscola2_prod` |
|---|---|---|
| `control_plane._prisma_migrations` | exists | **does not exist** |
| tenant schemas with `_prisma_migrations` | 9 | **1** (`t_iteam_university`: 11 entries, last applied 2026-07-16) |
| runtime `migration_ledger` | populated | populated: ~129–130 rows per tenant, 6 active tenants |
| Prisma-only tables | `import__*` (45) and `test_ping__*` (8) across tenant schemas | no `import__*`; a single `t_iteam_university.test_ping__ping_log`, with no runtime ledger row (most likely left by the same July Prisma run) |

Why: `deploy.sh` step 3 runs `npm run prisma:migrate`, which connects through
`prisma/env.ts` to the `DATABASE_URL` in the repo's `.env`: the **dev**
database. Production is migrated only by mechanisms **1 and 2**, when
`deploy.sh` restarts `eduscola2-prod` and `dev.ts` boots.

**Current reality, in one sentence:** the production schema is produced by
the runtime migrations (control-plane list + plugin manifests). Prisma
(mechanisms 3–4) is kept aligned with it and applied to the dev database,
where it serves as the declarative description and the drift check
(`npm run prisma:drift`).

### Consequences worth knowing

- A change added **only** to Prisma (schema + migration folder) reaches dev
  and **never reaches production**.
- A change added **only** to a plugin manifest or to
  `control-plane.migrations.ts` reaches production on the next restart, and
  makes `prisma:drift` report a difference on dev until the Prisma twin is
  added.
- Tables declared only through the Prisma template (`import__*` and
  `test_ping__*`, from the two plugins no production entrypoint loads) exist
  in dev tenant schemas. In production, only the one `test_ping__ping_log`
  table in `t_iteam_university` exists. It has no runtime ledger row, so it was most likely created by the July Prisma run.
- The lone production Prisma ledger on `t_iteam_university` is a leftover
  from July. Nothing maintains it.

## Tenant provisioning (new tenant)

1. `CREATE SCHEMA IF NOT EXISTS "t_<id>"`, insert `control_plane.tenants`,
   seed default roles (`ProvisioningService`).
2. For every registered plugin: `grantEntitlement` → `enableForTenant` →
   mechanism 2 creates that plugin's tables → `plugin_installations` marks it
   enabled.
3. On failure: compensation (`DROP SCHEMA … CASCADE` + delete rows).

A new tenant has **no** `_prisma_migrations`. If `prisma:migrate:tenants`
later runs on it, it takes the alignment-and-baseline path described above.
Full detail: [tenancy.md](tenancy.md#tenant-provisioning).

## Upgrading existing tenants

- **Production:** restart the process. `dev.ts` re-runs mechanism 1, then
  mechanism 2 for every tenant × plugin, and applies only what the ledger
  doesn't have.
- **Dev:** the same at restart, **plus** `npm run prisma:migrate` (3 + 4)
  when run by hand or by `deploy.sh`.

## Where each concern lives

| Concern | Location |
|---|---|
| Control-plane schema, as executed | `apps/core/src/migrations/control-plane.migrations.ts` |
| Control-plane schema, as declared | `prisma/control/schema.prisma` |
| Tenant template, as declared | `prisma/tenant/schema.prisma` |
| Plugin-owned objects, as executed | each `plugins/<name>/src/index.ts` → `manifest.migrations` |
| Migration execution engine | `apps/core/src/migrations/{migration.service.ts, migration-runner.service.ts}` (umzug) |
| Migration ledger | `control_plane.migration_ledger(scope, plugin_id, migration_id, applied_at)` |
| Tenant creation and deletion | `apps/core/src/tenancy/provisioning.service.ts` |
| Prisma fan-out and alignment | `scripts/prisma-migrate-tenants.sh` |
| Schema-per-tenant routing | `apps/core/src/database/database.service.ts` (`schemaFor`, `search_path`) |

## Documented / future intent (not current reality)

- CLAUDE.md and the old `prisma/README.md` call Prisma "the schema source of
  truth". As shown above, that holds for the **dev** database and as a
  declarative reference. Production is built by mechanisms 1 and 2.
- The `down` SQL on plugin migrations exists for emergency rollback through
  `MigrationService`. No routine process calls it.
