/**
 * Control-plane schema. This is the shared metadata database that governs the
 * whole platform: which tenants exist, which plugins are registered, who has
 * enabled/is-entitled-to what, the migration ledger, and the transactional
 * outbox. Business data never lives here — only platform metadata.
 *
 * Each entry is applied idempotently and recorded in migration_ledger under the
 * "__control__" scope.
 */
export interface ControlMigration {
  id: string;
  up: string;
}

export const CONTROL_PLANE_MIGRATIONS: ControlMigration[] = [
  {
    id: '0001_tenants',
    up: `
      CREATE TABLE IF NOT EXISTS tenants (
        id          TEXT PRIMARY KEY,
        name        TEXT NOT NULL,
        schema_name TEXT NOT NULL,
        status      TEXT NOT NULL DEFAULT 'active',
        created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
      );`,
  },
  {
    id: '0002_plugins',
    up: `
      CREATE TABLE IF NOT EXISTS plugins (
        id            TEXT PRIMARY KEY,
        name          TEXT NOT NULL,
        version       TEXT NOT NULL,
        manifest      JSONB NOT NULL,
        registered_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );`,
  },
  {
    id: '0003_plugin_installations',
    up: `
      CREATE TABLE IF NOT EXISTS plugin_installations (
        tenant_id  TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        plugin_id  TEXT NOT NULL REFERENCES plugins(id) ON DELETE CASCADE,
        status     TEXT NOT NULL DEFAULT 'enabled',
        enabled_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        PRIMARY KEY (tenant_id, plugin_id)
      );`,
  },
  {
    id: '0004_entitlements',
    up: `
      CREATE TABLE IF NOT EXISTS entitlements (
        tenant_id   TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        entitlement TEXT NOT NULL,
        PRIMARY KEY (tenant_id, entitlement)
      );`,
  },
  {
    id: '0005_migration_ledger',
    up: `
      CREATE TABLE IF NOT EXISTS migration_ledger (
        scope        TEXT NOT NULL,   -- tenant id, or '__control__'
        plugin_id    TEXT NOT NULL,   -- plugin id, or '__core__'
        migration_id TEXT NOT NULL,
        applied_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
        PRIMARY KEY (scope, plugin_id, migration_id)
      );`,
  },
  {
    id: '0006_outbox',
    up: `
      CREATE TABLE IF NOT EXISTS outbox (
        id         UUID PRIMARY KEY,
        subject    TEXT NOT NULL,
        envelope   JSONB NOT NULL,
        status     TEXT NOT NULL DEFAULT 'pending',
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        relayed_at TIMESTAMPTZ
      );
      CREATE INDEX IF NOT EXISTS outbox_pending_idx ON outbox (created_at) WHERE status = 'pending';`,
  },
  {
    // Global identity layer (Phase 3). Users are NOT tenant-scoped here — this is
    // the control-plane account store. `id` is app-supplied (uuid), matching the
    // outbox convention, so no DB extension (gen_random_uuid) is required.
    id: '0007_users',
    up: `
      CREATE TABLE IF NOT EXISTS users (
        id            UUID PRIMARY KEY,
        email         TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
      );`,
  },
  {
    // A user belongs to exactly one tenant (school). This is what lets a login
    // resolve WHICH tenant's schema the request routes to — ContextMiddleware
    // still reads tenantId from the token, so the Students flow is unchanged.
    // Nullable for now so the additive migration is safe on existing rows;
    // registration/seed always sets it.
    id: '0008_users_tenant_id',
    up: `
      ALTER TABLE users
        ADD COLUMN IF NOT EXISTS tenant_id TEXT REFERENCES tenants(id) ON DELETE CASCADE;`,
  },
  {
    // RBAC (Phase — roles). Roles are control-plane + tenant-scoped: they govern
    // users, which are global control-plane rows bound to a tenant. `name` is
    // unique per tenant; is_default marks the four seeded system roles. Dropping a
    // tenant cascades its roles away (FK ON DELETE CASCADE).
    id: '0009_roles',
    up: `
      CREATE TABLE IF NOT EXISTS roles (
        id          UUID PRIMARY KEY,
        tenant_id   TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        name        TEXT NOT NULL,
        description TEXT,
        is_default  BOOLEAN NOT NULL DEFAULT false,
        created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
        UNIQUE (tenant_id, name)
      );`,
  },
  {
    // Link a user to at most one role. Nullable so the additive migration is safe
    // on existing rows; deleting a role simply un-assigns its users (SET NULL).
    id: '0010_users_role_id',
    up: `
      ALTER TABLE users
        ADD COLUMN IF NOT EXISTS role_id UUID REFERENCES roles(id) ON DELETE SET NULL;`,
  },
  {
    // Self-service registration profile fields (additive, non-breaking): an
    // optional display name on the user and an org timezone on the tenant.
    id: '0011_registration_profile',
    up: `
      ALTER TABLE users ADD COLUMN IF NOT EXISTS full_name TEXT;
      ALTER TABLE tenants ADD COLUMN IF NOT EXISTS timezone TEXT NOT NULL DEFAULT 'UTC';`,
  },
  {
    // Per-tenant white-label branding (additive, non-breaking): the org's logo and
    // favicon, stored as base64 `data:` URIs directly on the tenant row. Kept in
    // the control plane so the gateway stays database-free and no blob store is
    // needed — the strings are just relayed over the bus. NULL = use the default.
    id: '0012_tenant_branding',
    up: `
      ALTER TABLE tenants ADD COLUMN IF NOT EXISTS logo_url    TEXT;
      ALTER TABLE tenants ADD COLUMN IF NOT EXISTS favicon_url TEXT;`,
  },
  {
    // Subscription tier + usage limits (additive, non-breaking). Existing tenants
    // default to the 'starter' tier and its limits. NULL limit = unlimited
    // (enterprise). Tier is CHECK-constrained to the three known tiers.
    id: '0013_subscription',
    up: `
      ALTER TABLE tenants ADD COLUMN IF NOT EXISTS subscription_tier TEXT NOT NULL DEFAULT 'starter';
      ALTER TABLE tenants ADD COLUMN IF NOT EXISTS max_students INTEGER DEFAULT 200;
      ALTER TABLE tenants ADD COLUMN IF NOT EXISTS max_teachers INTEGER DEFAULT 20;
      ALTER TABLE tenants ADD COLUMN IF NOT EXISTS max_classes  INTEGER DEFAULT 50;
      ALTER TABLE tenants ADD COLUMN IF NOT EXISTS subscription_expires_at TIMESTAMPTZ;
      DO $$ BEGIN
        ALTER TABLE tenants ADD CONSTRAINT tenants_subscription_tier_chk
          CHECK (subscription_tier IN ('starter','professional','enterprise'));
      EXCEPTION WHEN duplicate_object THEN NULL; END $$;`,
  },
];
