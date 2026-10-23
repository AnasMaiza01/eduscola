# Tenancy

> **Status:** current state, verified 2026-09-24. Part of the
> [architecture docs](overview.md). Migration details: [database.md](database.md).

A **tenant** is one institution (school, university, training centre). Its id
is also its **code**, used in URLs, JWTs and the database schema name. It must
match `^[a-z][a-z0-9_]*$` (`TENANT_ID_RE`, `apps/core/src/database/database.service.ts`).

## Control plane vs tenant schemas

One PostgreSQL database, two kinds of schema:

| Schema | Name | Contents | Owner |
|---|---|---|---|
| Control plane | `control_plane` (env `CONTROL_PLANE_SCHEMA`, default in `packages/bus/src/config.service.ts`) | Platform-wide data: `tenants`, `users`, `user_tenants`, `roles`, `entitlements`, `plugins`, `plugin_installations`, `migration_ledger`, `outbox`, `subscription_requests`, `super_admin_audit`, `leads`, `cms_documents`, `cms_revisions`, `cms_media`, `site_events` | `apps/core` (control-plane repo + RPC) |
| Tenant | `t_<tenantId>` (one per tenant) | Business data, one `<namespace>__<table>` per plugin table (e.g. `t_acme.students__student`) | The plugin whose manifest namespace prefixes the table |

The control-plane table list above is what exists in both the dev and prod
databases today; it matches the 16 models in `prisma/control/schema.prisma`.

## Tenant resolution (gateway)

A request's tenant is decided in two different ways, depending on whether it
is authenticated.

### Authenticated requests: the JWT decides

- `SubdomainTenantResolver` (middleware, `apps/gateway/src/middleware/subdomain.tenant.resolver.ts`)
  stamps `req.tenantCode` from, in order:
  1. the `X-Tenant-Code` header, if present (the SPA sends it because it
     calls the API on the apex origin, where `Host` names no tenant);
  2. otherwise the `Host` header. With `PUBLIC_DOMAIN` set, a tenant host is
     **exactly one label** under it (`{slug}.<PUBLIC_DOMAIN>`). Without it, the
     first label of any 3+-label host or `x.localhost`. IPs, the apex and
     reserved labels (`www api app admin static assets cdn mail`) give no
     tenant. The slug is decoded to the code with `tenantCodeFromSlug`
     (`-` ↔ `_`).
- `ContextMiddleware` (`apps/gateway/src/context/context.middleware.ts`)
  verifies the bearer token. The request's tenant is **the token's
  `tenantId`**. `req.tenantCode` is used only as a **guard**: if it is set and
  differs from the token's tenant, the request gets a 403 ("Token does not
  belong to this tenant subdomain"), except on a few exempt paths
  (e.g. `/auth/memberships`, `/auth/switch-school`).
- Every bus request the controller then makes carries that `tenantId`.

### Public (anonymous) requests: the host decides

Routes marked `@Public()` that need a tenant (public branding, public
programmes, pre-enrolment, public blog…) call `resolvePublicTenant(req)`
(`apps/gateway/src/public/public-tenant.ts`): `req.tenantCode` → else env
`PUBLIC_TENANT_CODE` → else **400** "unable to resolve institution". No
environment sets `PUBLIC_TENANT_CODE` today, so on the apex these routes
answer 400 by design (the SPA skips them on the apex since commit `ecf6259`).

`TenantResolver` (`apps/gateway/src/tenancy/tenant-resolver.service.ts`) is
the injectable wrapper over the same `extractTenantCode` function, for code
that needs the answer outside the middleware.

### Which school a login lands in

`POST /auth/login` resolves the school from `tenantCode` in the body → the
subdomain → the account's home school (`users.tenant_id`), and refuses (403)
a school the account is not a member of (`user_tenants`). `POST
/auth/switch-school` mints a new token for another school after re-checking
membership. A JWT always names exactly one school. See [auth.md](auth.md).

## Tenant isolation (core)

Isolation is **by PostgreSQL `search_path`**, applied in
`apps/core/src/database/database.service.ts`:

| Access path | `search_path` |
|---|---|
| `Database.controlQuery()` | `"control_plane"` |
| `Database.tenantQuery(tenantId)` (what a plugin's `ctx.db` uses, via `TenantDbService.forTenant`) | `"t_<tenant>"` |
| `Database.withTenantTx(tenantId)` (what `ctx.tx()` uses; also used by the migration runner) | `"t_<tenant>", "control_plane"` |

What this does and does not guarantee:

- An **unqualified** table name in plugin SQL resolves to the tenant's own
  schema. That's the isolation mechanism.
- All tenants share **one database role** and one connection pool (optionally
  one pool per tenant with `TENANT_POOLING=true`, which is off by default).
  There's no per-tenant role, no row-level security, and nothing at the
  database level stopping a schema-qualified reference to another tenant's
  schema or to `control_plane`. That rule is held by convention and code
  review.
- Inside `ctx.tx()`, control-plane tables are also reachable unqualified
  (second entry on the path). The migration runner relies on this to write
  `migration_ledger` inside the tenant transaction.
- The plugin runtime additionally refuses to dispatch an RPC or event to a
  plugin that isn't **enabled** for the request's tenant
  (`plugin_installations`, checked on every dispatch).

On top of schema isolation, the gateway applies **row-level scoping** for
Teacher/Student/Parent users. See [auth.md](auth.md).

Core also offers `@InjectTenantConnection()` / `TenantConnectionFactory.forTenant(id)`
(`apps/core/src/tenancy/`) for core services that need a tenant-scoped handle.
They route to the same `search_path` primitive.

## Tenant provisioning

`ProvisioningService` (`apps/core/src/tenancy/provisioning.service.ts`) has
three entry points. They all end with the same pattern: for every
**registered** plugin, grant its entitlement and `enableForTenant()` it, which
runs that plugin's migrations into the new schema.

| Entry point | Called from | Steps |
|---|---|---|
| `provisionTenant(id, name)` | `dev.ts` boot (creates `acme` if absent), tests | `CREATE SCHEMA IF NOT EXISTS "t_<id>"` → insert `tenants` row → seed default roles. Plugins are then enabled by the boot loop |
| `createTenantWithAdmin(…)` | public registration and super-admin tenant creation (via core RPC) | uniqueness check → schema + tenant row (timezone from `TenantSettingsService.timezoneFor(code)` unless given; registration details) → enable every registered plugin → create **or enrol** the admin account → on any failure, compensate by dropping the schema and rows |
| `createSchoolForUser(…)` | `POST /auth/schools` (a signed-in user creates another school) | same provisioning as above, admin = the calling account (by id from the JWT) |

Notes:

- A schema can't be created inside a rollback-able transaction together with
  the rows, so failure handling is **compensation** (`deprovisionTenant`:
  `DROP SCHEMA … CASCADE` + delete rows), not a transaction rollback.
- `config/tenant-defaults.yml` + `config/tenant-overrides.yml` are loaded by
  `TenantSettingsService`. The only value provisioning reads from them today
  is the **timezone**.
- **Existing** tenants are upgraded at every boot of `dev.ts`, which loops over
  all tenants and re-runs `enableForTenant()` for every plugin. That's how new
  plugin migrations reach production. See [database.md](database.md).

## Tenant lifecycle states

Columns on `control_plane.tenants`: `status` (default `active`),
`is_suspended` (+ reason/date), `deleted_at` (soft delete), `subscription_tier`.

- **Suspended:** members can't sign in; platform owners still can.
- **Soft-deleted:** blocked by the global `DeletedTenantGuard`. After a
  15-day undo window, `purgeExpiredTenants()` (run at boot and every 24 h)
  drops the schema and deletes the row irreversibly.
- `scripts/prisma-migrate-tenants.sh` only targets tenants with
  `status = 'active'`.

## Tenant metadata cache

`TenantCacheService` (`apps/core/src/cache/cache.service.ts`, in-process
`node-cache`) fronts tenant/subscription/feature lookups. It is per process,
so with the single-process deployment there is one cache per environment.

## Documented / future intent (not current reality)

- `@nestjs/tenancy` is referenced in old notes; it doesn't exist on npm. The
  in-repo `apps/gateway/src/tenancy` and `apps/core/src/tenancy` modules are
  what exists.
- Subdomains `{slug}.<PUBLIC_DOMAIN>` are live for the production domain; the
  certificate is kept current by an out-of-repo hourly cron that calls
  `scripts/sync-tenant-certs.sh`.
