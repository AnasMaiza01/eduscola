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
  {
    // Per-role feature permissions (additive, non-breaking). NULL = unrestricted
    // (the role may access every feature the tenant's tier unlocks) — so all
    // existing roles keep full access until an Admin narrows them. A JSON array
    // of feature keys restricts the role to exactly those features. The Admin
    // role is always treated as unrestricted regardless of this value.
    id: '0014_role_permissions',
    up: `ALTER TABLE roles ADD COLUMN IF NOT EXISTS permissions JSONB;`,
  },
  {
    // Email verification (additive, non-breaking). New accounts start unverified
    // and must click a 24h token link before they can sign in (enforcement is
    // opt-in via EMAIL_VERIFICATION_ENFORCED). CRITICAL for non-breakage: every
    // account that ALREADY EXISTS at migration time is backfilled to verified, so
    // no current login is ever interrupted — only accounts created afterwards go
    // through the flow. The token is a partial-unique index (multiple NULLs OK).
    id: '0015_email_verification',
    up: `
      ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified BOOLEAN NOT NULL DEFAULT false;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS verification_token TEXT;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS verification_token_expires_at TIMESTAMPTZ;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified_at TIMESTAMPTZ;
      -- Plain unique index (Postgres allows multiple NULLs), matching the
      -- Prisma-generated users_verification_token_key so the two never drift.
      CREATE UNIQUE INDEX IF NOT EXISTS users_verification_token_key
        ON users (verification_token);
      UPDATE users SET email_verified = true, email_verified_at = now() WHERE email_verified = false;`,
  },
  {
    // Advanced security (Phase 2), additive + non-breaking. All nullable/defaulted
    // so existing rows are valid immediately and nobody is forced into MFA until
    // an operator opts in (MFA_ENFORCED) and the per-user grace period elapses.
    //   mfa_secret          — TOTP secret, ENCRYPTED at rest (see field-cipher).
    //   mfa_enabled         — whether TOTP is active for this account.
    //   mfa_recovery_codes  — 10 one-time codes, each Argon2id-hashed.
    //   trusted_devices     — [{ id, label, fp, lastSeen }] known device list.
    //   sessions_valid_after— tokens issued before this instant are rejected
    //                         (one-shot "log out everywhere" on password/MFA change).
    id: '0016_advanced_security',
    up: `
      ALTER TABLE users ADD COLUMN IF NOT EXISTS mfa_secret TEXT;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS mfa_enabled BOOLEAN NOT NULL DEFAULT false;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS mfa_recovery_codes TEXT[];
      ALTER TABLE users ADD COLUMN IF NOT EXISTS trusted_devices JSONB NOT NULL DEFAULT '[]'::jsonb;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS sessions_valid_after TIMESTAMPTZ;`,
  },
  {
    // SSO identity links (Phase 3), additive + non-breaking. A user may link a
    // Google and/or Microsoft account; each external id is globally unique so it
    // maps to exactly one account. NULL until the user links that provider.
    id: '0017_sso_identity',
    up: `
      ALTER TABLE users ADD COLUMN IF NOT EXISTS google_id TEXT;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS microsoft_id TEXT;
      CREATE UNIQUE INDEX IF NOT EXISTS users_google_id_key ON users (google_id);
      CREATE UNIQUE INDEX IF NOT EXISTS users_microsoft_id_key ON users (microsoft_id);`,
  },
];
