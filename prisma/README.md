# Prisma — database schema & migrations

> **Start with the map below.** The full explanation (with the evidence from
> the dev and prod databases) is in
> [`docs/architecture/database.md`](../docs/architecture/database.md).

## Database map

One PostgreSQL database per environment (dev `eduscola2`, prod
`eduscola2_prod`), each with:

| Schema | Holds | Declared in | Created and upgraded **at runtime** by |
|---|---|---|---|
| `control_plane` | platform metadata: tenants, users, `user_tenants`, roles, entitlements, plugins, `plugin_installations`, `migration_ledger`, outbox, subscription requests, super-admin audit, leads, CMS, site events | `prisma/control/schema.prisma` (17 models) | `apps/core/src/migrations/control-plane.migrations.ts` (50 entries) |
| `t_<tenantId>` (one per tenant) | business data, `<namespace>__<table>` per plugin | `prisma/tenant/schema.prisma` (the **template**, 79 models) | each plugin's `manifest.migrations` in `plugins/<name>/src/index.ts` |

### The four migration mechanisms and who runs them

| # | Mechanism | Executed by | Triggered | Ledger |
|---|---|---|---|---|
| 1 | control-plane runtime list (`control-plane.migrations.ts`) | core `MigrationService.upControlPlane()` | `npm run migrate` and the e2e suites only — NOT a boot of `apps/server/src/dev.ts` since 4104ba5 (2026-11-09), and NOT `deploy.sh`: it never reaches prod, so every entry needs a `prisma/control` twin | `control_plane.migration_ledger`, scope `__control__` |
| 2 | plugin manifest migrations | core `PluginRuntime.enableForTenant()` → `MigrationService.up()` | every boot (all tenants × all loaded plugins); tenant provisioning | `control_plane.migration_ledger`, scope `<tenantId>` |
| 3 | `prisma/control/migrations` (17) | `prisma migrate deploy` | `npm run prisma:migrate` (called by `deploy.sh`) | `control_plane._prisma_migrations` |
| 4 | `prisma/tenant/migrations` (53) | `scripts/prisma-migrate-tenants.sh` | same as 3 | `t_<tenant>._prisma_migrations` |

**Which database each one reaches today:**

- **Mechanisms 1 and 2** run inside the application process, so they migrate
  whichever database that process points at: **dev and prod**.
- **Mechanisms 3 and 4** use `DATABASE_URL` from the environment, else from
  the repo's `.env` (`prisma/env.ts`). That's the **dev** database, including
  when `deploy.sh` runs them. **Production is not migrated by Prisma.** It
  has no `control_plane._prisma_migrations`, and a single stale tenant ledger
  from July.

So a schema change must be written **both** as a runtime migration (1 or 2,
which is what reaches production) **and** in Prisma (3 or 4, which keeps
`prisma:drift` and the tenant template honest).

### Year schemas (schema per academic year)

A tenant can additionally be split into one schema per academic year, `t_<tenant>_y<yearId>`
(`docs/architecture/year-schemas.md`). The template and the plugin migrations are **unchanged**:
the base schema stays the template and holds every table; `YearSchemaService` derives each year
schema from it at runtime (per-year tables as `INHERITS` children, indexes and keys copied) and
re-syncs them after the plugin migrations on every boot. Nothing in Prisma targets a year schema,
and `tenant_year_schemas` (control plane, 0050) is the authority for which exist.

### Provisioning a new tenant

`ProvisioningService` (`apps/core/src/tenancy/provisioning.service.ts`):
`CREATE SCHEMA "t_<id>"` → insert the `tenants` row → seed roles → for every
registered plugin, grant its entitlement and `enableForTenant()` (mechanism 2
creates its tables). No Prisma involved. A new tenant has no
`_prisma_migrations` until the fan-out script aligns it (see *Coexistence*
below).

## The two Prisma projects

| Project | Postgres schema | Contents |
|---|---|---|
| `prisma/control/` | `control_plane` | Platform metadata (see the map above) |
| `prisma/tenant/` | every `t_<tenantId>` | The tenant **template**: all business-plugin tables (`<plugin>__<table>`) |

The tenant project is deliberately schema-unqualified: the target schema is
picked at deploy time through the `?schema=` connection-URL parameter
(`PRISMA_TENANT_SCHEMA`, see `env.ts`), so one migration history fans out to
every tenant. Connection URLs are derived from `DATABASE_URL` by
`prisma/*/prisma.config.ts` (Prisma 7 style — no `url` in `schema.prisma`).

## Commands

```sh
npm run prisma:generate         # regenerate both clients into prisma/generated/ (gitignored)
npm run prisma:migrate          # deploy control-plane + fan out to every active tenant
npm run prisma:migrate:control  # control plane only
npm run prisma:migrate:tenants  # tenants only (scripts/prisma-migrate-tenants.sh [tenant …])
npm run prisma:drift            # non-zero exit if live DB differs from the datamodels
```

## Making a schema change

1. Edit `prisma/control/schema.prisma` or `prisma/tenant/schema.prisma`.
2. Generate the migration SQL from the history diff, e.g. for the tenant side:

   ```sh
   mkdir -p prisma/tenant/migrations/$(date +%Y%m%d%H%M%S)_my_change
   npx prisma migrate diff --config prisma/tenant/prisma.config.ts \
     --from-migrations prisma/tenant/migrations \
     --to-schema prisma/tenant/schema.prisma \
     --script -o prisma/tenant/migrations/<that folder>/migration.sql
   ```

3. Review the SQL, then `npm run prisma:migrate`.
4. Add the equivalent idempotent migration to the runtime path. **This is
   the step that reaches production:** the owning plugin's manifest (tenant
   tables) or `apps/core/src/migrations/control-plane.migrations.ts`
   (control plane). Never change the id of an existing entry; the ledger keys
   on it.
5. `npm run prisma:generate` and commit the schema + migration together.

## Coexistence with the runtime provisioner

The platform provisions **new** tenants at runtime from plugin-manifest
migrations (`MigrationRunner`), and the e2e suites routinely drop + re-create
the dev tenants (`t_acme`, `t_globex`) that way. Such schemas have tables but
no `_prisma_migrations` ledger, so `scripts/prisma-migrate-tenants.sh`
self-heals: any ledger-less **active** tenant schema is **additively aligned**
to the template (`migrate diff` → `db execute`), then baselined with
`migrate resolve --applied 0_init` before normal `migrate deploy` runs.
Alignment defers known removals and nullability changes to their explicit
migrations; any other `DROP` still stops the deploy. This preserves legacy
tables/columns until the migration that owns their removal runs.

Because of that alignment step, the template must describe exactly what the
runtime migrations create, and every post-baseline Prisma migration must be
idempotent. See CLAUDE.md, "Prisma tenant template ⇄ runtime alignment".

`0_init` is the baseline generated from the live database (verified with
`prisma migrate diff` — zero drift — and by provisioning a scratch schema and
diffing it against a real tenant).

Known template-only tables: `import__*` and `test_ping__*` belong to plugins
that no production entrypoint loads, so only the Prisma fan-out creates them
(on dev).

## Using the generated clients

Prisma 7 clients need a driver adapter (`@prisma/adapter-pg`, already a
dependency). Route to a schema the same way the CLI does:

```ts
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../prisma/generated/tenant/client';

const db = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }, { schema: 't_acme' }),
});
const students = await db.studentsStudent.findMany();
```

`prisma/generated/` is gitignored, so run `npm run prisma:generate` after
cloning or after any schema change. The apps and plugins use the `pg`-based
`Database` service at runtime; no runtime code imports these clients.
Plugins must not import them. That's a **convention**: no
dependency-cruiser rule forbids it today (see
[`docs/architecture/boundaries.md`](../docs/architecture/boundaries.md)).
