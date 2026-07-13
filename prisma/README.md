# Prisma — database schema & migrations

Prisma is the **schema source of truth** for everything that lives in Postgres.
There are two independent Prisma projects, because the platform is
schema-per-tenant:

| Project | Postgres schema | Contents |
|---|---|---|
| `prisma/control/` | `control_plane` | Platform metadata: tenants, plugins, installations, entitlements, users, roles, migration ledger, outbox |
| `prisma/tenant/` | every `t_<tenantId>` | The tenant **template**: all business-plugin tables (`<plugin>__<table>`) |

The tenant project is deliberately schema-unqualified: the target schema is
picked at deploy time through the `?schema=` connection-URL parameter
(`PRISMA_TENANT_SCHEMA`, see `env.ts`), so one migration history fans out to
every tenant. Connection URLs are derived from `DATABASE_URL` in `.env` by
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
4. Keep the runtime provisioner in sync (see below): add the equivalent
   idempotent migration to the owning plugin's manifest (tenant tables) or to
   `apps/core/src/migrations/control-plane.migrations.ts` (control plane).
5. `npm run prisma:generate` and commit the schema + migration together.

## Coexistence with the runtime provisioner

The platform still provisions **new** tenants at runtime from plugin-manifest
migrations (`MigrationRunner`), and the e2e suites routinely drop + re-create
the dev tenants (`t_acme`, `t_globex`) that way. Such schemas have tables but
no `_prisma_migrations` ledger, so `scripts/prisma-migrate-tenants.sh`
self-heals: any ledger-less tenant schema is **additively aligned** to the
template (`migrate diff` → `db execute`; it refuses if the diff would DROP
anything) and then baselined with `migrate resolve --applied 0_init` before
normal `migrate deploy` runs. Running `npm run prisma:migrate:tenants` after an
e2e run is therefore always safe and restores every tenant to the full template.

`0_init` is the baseline generated from the live database (verified with
`prisma migrate diff` — zero drift — and by provisioning a scratch schema and
diffing it against a real tenant).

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

Note: `prisma/generated/` is gitignored — run `npm run prisma:generate` after
cloning or after any schema change. The apps/plugins currently keep using the
`pg`-based `Database` service; the clients are generated for new code that
wants typed access. (Plugins must not import them directly — the boundaries
gate still restricts plugins to `@eduscola/contracts`.)
