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
  {
    // Microsoft Teams account provisioning (additive, non-breaking). Every user
    // starts 'pending'; the TeamsProvisioningService moves it to 'active' (with
    // the Azure AD object id) or 'failed' (with the last error). When the
    // integration is not configured (no TEAMS_* env) rows simply stay 'pending'
    // and the UI shows "Not configured" — existing tenants are unaffected.
    id: '0018_teams_provisioning',
    up: `
      ALTER TABLE users ADD COLUMN IF NOT EXISTS teams_status TEXT NOT NULL DEFAULT 'pending';
      ALTER TABLE users ADD COLUMN IF NOT EXISTS teams_aad_id TEXT;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS teams_error TEXT;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS teams_provisioned_at TIMESTAMPTZ;
      DO $$ BEGIN
        ALTER TABLE users ADD CONSTRAINT users_teams_status_chk
          CHECK (teams_status IN ('pending','active','failed'));
      EXCEPTION WHEN duplicate_object THEN NULL; END $$;`,
  },
  {
    // 0015 intends a PLAIN unique index on verification_token (Postgres treats
    // NULLs as distinct, so multiple NULLs stay allowed) to match the Prisma
    // schema's @unique — but databases provisioned before that fix still carry
    // the older PARTIAL form (… WHERE verification_token IS NOT NULL), which
    // CREATE INDEX IF NOT EXISTS never repairs and `prisma:drift` flags.
    // Recreate it in the plain form; no-op where it is already plain.
    id: '0019_verification_token_index_align',
    up: `
      DO $$ BEGIN
        IF EXISTS (
          SELECT 1 FROM pg_indexes
           WHERE schemaname = current_schema() AND tablename = 'users'
             AND indexname = 'users_verification_token_key'
             AND indexdef LIKE '%WHERE%'
        ) THEN
          DROP INDEX users_verification_token_key;
        END IF;
      END $$;
      CREATE UNIQUE INDEX IF NOT EXISTS users_verification_token_key
        ON users (verification_token);`,
  },
  {
    // Enhanced registration (the 3-step signup wizard). Everything here is
    // nullable with no default: the pre-wizard payload
    // ({email,password,tenantName,tenantCode}) must keep registering exactly as
    // before, and existing rows must not be back-filled with invented answers —
    // a NULL country means "never asked", which is the truth.
    //
    // Consent is stored as a TIMESTAMPTZ rather than a boolean: a bare `true`
    // cannot answer "when did they accept?", which is the only question anyone
    // actually asks about a consent record. NULL = not accepted.
    //
    // No role column here: registering creates an organization, so its creator
    // is always its Admin (users.role_id, assigned by the provisioner).
    id: '0020_registration_details',
    up: `
      ALTER TABLE users ADD COLUMN IF NOT EXISTS phone TEXT;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS terms_accepted_at TIMESTAMPTZ;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS privacy_accepted_at TIMESTAMPTZ;
      ALTER TABLE tenants ADD COLUMN IF NOT EXISTS org_type TEXT;
      ALTER TABLE tenants ADD COLUMN IF NOT EXISTS country TEXT;
      ALTER TABLE tenants ADD COLUMN IF NOT EXISTS language TEXT;
      ALTER TABLE tenants ADD COLUMN IF NOT EXISTS contact_person TEXT;
      DO $$ BEGIN
        ALTER TABLE tenants ADD CONSTRAINT tenants_org_type_chk
          CHECK (org_type IS NULL OR org_type IN ('university','faculty','school','training_center','other'));
      EXCEPTION WHEN duplicate_object THEN NULL; END $$;
      DO $$ BEGIN
        ALTER TABLE tenants ADD CONSTRAINT tenants_language_chk
          CHECK (language IS NULL OR language IN ('en','fr','ar'));
      EXCEPTION WHEN duplicate_object THEN NULL; END $$;
      DO $$ BEGIN
        ALTER TABLE tenants ADD CONSTRAINT tenants_country_chk
          CHECK (country IS NULL OR country ~ '^[A-Z]{2}$');
      EXCEPTION WHEN duplicate_object THEN NULL; END $$;`,
  },
  {
    // Org type: widen the allowed set (institute/college/language_school/
    // online_academy/research_center added to the original five) and back-fill.
    //
    // Idempotent: the constraint is dropped-then-readded, so re-running lands on
    // the same definition; the back-fill only touches NULL/empty rows, so it
    // never overwrites a type a tenant already has. Additive — no column or row
    // is removed, and every previously-valid value stays valid.
    id: '0021_org_type_options_backfill',
    up: `
      ALTER TABLE tenants DROP CONSTRAINT IF EXISTS tenants_org_type_chk;
      ALTER TABLE tenants ADD CONSTRAINT tenants_org_type_chk
        CHECK (org_type IS NULL OR org_type IN (
          'university','faculty','school','training_center',
          'institute','college','language_school','online_academy','research_center',
          'other'));
      UPDATE tenants SET org_type = 'university'
        WHERE org_type IS NULL OR org_type = '';`,
  },
  {
    // Super Admin backoffice (platform-owner control panel) — all additive.
    //
    // users.is_super_admin: the platform-owner flag. Set MANUALLY (DB or the
    //   bootstrap script), never via registration. Existing rows default false,
    //   so nobody gains access implicitly.
    // users.is_suspended/suspended_*: per-user suspension (Step 1 of the spec
    //   omitted these, but suspendUser/UserResponse.isSuspended require them).
    // tenants.is_suspended/suspended_*: per-tenant suspension. A suspended
    //   tenant's users are refused at login (see AuthController) — but since
    //   every existing tenant defaults to NOT suspended, behaviour is unchanged.
    // tenants.subscription_updated_{at,by}: provenance of the last tier change,
    //   written by the super-admin subscription RPC.
    // super_admin_audit: the CROSS-TENANT audit trail. The per-tenant `audit`
    //   plugin lives in t_<tenant> schemas and cannot record platform actions,
    //   so platform-owner actions are logged here in the control plane instead.
    //   detail is JSONB and MUST never carry secrets (no password values).
    id: '0022_super_admin_backoffice',
    up: `
      ALTER TABLE users ADD COLUMN IF NOT EXISTS is_super_admin BOOLEAN NOT NULL DEFAULT false;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS is_suspended BOOLEAN NOT NULL DEFAULT false;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS suspended_at TIMESTAMPTZ;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS suspended_reason TEXT;

      ALTER TABLE tenants ADD COLUMN IF NOT EXISTS is_suspended BOOLEAN NOT NULL DEFAULT false;
      ALTER TABLE tenants ADD COLUMN IF NOT EXISTS suspended_at TIMESTAMPTZ;
      ALTER TABLE tenants ADD COLUMN IF NOT EXISTS suspended_reason TEXT;
      ALTER TABLE tenants ADD COLUMN IF NOT EXISTS subscription_updated_at TIMESTAMPTZ;
      ALTER TABLE tenants ADD COLUMN IF NOT EXISTS subscription_updated_by UUID;

      CREATE TABLE IF NOT EXISTS super_admin_audit (
        id             BIGSERIAL PRIMARY KEY,
        actor_user_id  UUID,
        actor_email    TEXT,
        action         TEXT NOT NULL,
        target_type    TEXT,
        target_id      TEXT,
        tenant_id      TEXT,
        detail         JSONB,
        created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS super_admin_audit_created_idx
        ON super_admin_audit (created_at DESC);`,
  },
];
