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
  {
    // Default roles: add 'Parent' + split role permissions into view/write.
    //
    // 1. Legacy `permissions` was a flat JSON array of feature keys (a single
    //    access level). Migrate every array-shaped value to { view, write } with
    //    the same list on both sides (grant kept exactly as-is: what you could
    //    reach, you can now both see and edit).
    // 2. Seed a 'Parent' system role for every existing tenant. `Manager` is left
    //    untouched. `id` uses md5(...)::uuid so no DB extension is required (same
    //    reasoning as the outbox ids). Idempotent via the (tenant_id, name) key.
    // 3. Apply sensible view/write presets to the Teacher / Student system roles
    //    that are still unrestricted (permissions IS NULL) — never clobber a role
    //    an Admin has already customised. These lists MIRROR
    //    DEFAULT_ROLE_PERMISSIONS in @eduscola/contracts — keep the two in sync.
    // Admin & Manager stay NULL (unrestricted).
    id: '0023_default_role_permissions',
    up: `
      UPDATE roles
         SET permissions = jsonb_build_object('view', permissions, 'write', permissions)
       WHERE jsonb_typeof(permissions) = 'array';

      INSERT INTO roles (id, tenant_id, name, is_default, permissions)
      SELECT md5(t.id || ':Parent:role')::uuid, t.id, 'Parent', true,
             '{"view":["parent-portal","students","grades","attendance","transcripts"],
               "write":["parent-portal"]}'::jsonb
        FROM tenants t
      ON CONFLICT (tenant_id, name) DO NOTHING;

      UPDATE roles SET permissions =
        '{"view":["students","teachers","classes","courses","programs","modules",
                  "grades","exams","attendance","transcripts","timetabling","teacher-portal"],
          "write":["grades","exams","attendance"]}'::jsonb
       WHERE name = 'Teacher' AND is_default = true AND permissions IS NULL;

      UPDATE roles SET permissions =
        '{"view":["student-portal","courses","grades","attendance","transcripts","timetabling"],
          "write":["student-portal"]}'::jsonb
       WHERE name = 'Student' AND is_default = true AND permissions IS NULL;`,
  },
  {
    // Portal tabs became individually grantable features (portal.<portal>.<tab>).
    // Preserve EXISTING effective access: before this change, holding the portal
    // key implied every one of its tabs — so grant the tab keys to exactly those
    // roles that already hold the portal key (custom roles included). Roles with
    // `permissions IS NULL` are unrestricted and need nothing. Idempotent via the
    // NOT-already-granted guard; duplicates would be harmless (normalize dedupes).
    id: '0024_portal_tab_permissions',
    up: `
      UPDATE roles SET permissions = jsonb_set(permissions, '{view}', (permissions->'view') ||
        '["portal.teacher.classes","portal.teacher.schedule","portal.teacher.students","portal.teacher.exams",
          "portal.teacher.grades","portal.teacher.attendance","portal.teacher.honoraires",
          "portal.teacher.internships","portal.teacher.sessions"]'::jsonb)
       WHERE jsonb_typeof(permissions->'view') = 'array'
         AND permissions->'view' @> '["teacher-portal"]'
         AND NOT (permissions->'view' @> '["portal.teacher.classes"]');

      UPDATE roles SET permissions = jsonb_set(permissions, '{write}', (permissions->'write') ||
        '["portal.teacher.sessions"]'::jsonb)
       WHERE jsonb_typeof(permissions->'write') = 'array'
         AND permissions->'write' @> '["teacher-portal"]'
         AND NOT (permissions->'write' @> '["portal.teacher.sessions"]');

      UPDATE roles SET permissions = jsonb_set(permissions, '{view}', (permissions->'view') ||
        '["portal.student.classes","portal.student.schedule","portal.student.grades","portal.student.attendance",
          "portal.student.payments","portal.student.exams","portal.student.internships",
          "portal.student.documents","portal.student.competencies"]'::jsonb)
       WHERE jsonb_typeof(permissions->'view') = 'array'
         AND permissions->'view' @> '["student-portal"]'
         AND NOT (permissions->'view' @> '["portal.student.classes"]');

      UPDATE roles SET permissions = jsonb_set(permissions, '{write}', (permissions->'write') ||
        '["portal.student.documents"]'::jsonb)
       WHERE jsonb_typeof(permissions->'write') = 'array'
         AND permissions->'write' @> '["student-portal"]'
         AND NOT (permissions->'write' @> '["portal.student.documents"]');

      UPDATE roles SET permissions = jsonb_set(permissions, '{view}', (permissions->'view') ||
        '["portal.parent.grades","portal.parent.attendance","portal.parent.payments","portal.parent.documents"]'::jsonb)
       WHERE jsonb_typeof(permissions->'view') = 'array'
         AND permissions->'view' @> '["parent-portal"]'
         AND NOT (permissions->'view' @> '["portal.parent.grades"]');

      UPDATE roles SET permissions = jsonb_set(permissions, '{write}', (permissions->'write') ||
        '["portal.parent.documents"]'::jsonb)
       WHERE jsonb_typeof(permissions->'write') = 'array'
         AND permissions->'write' @> '["parent-portal"]'
         AND NOT (permissions->'write' @> '["portal.parent.documents"]');`,
  },
  {
    // Students and parents may now open the payments module to see their OWN /
    // their children's fees — ScopeService filters the rows, this only unlocks
    // the module. Applied to the default Student/Parent roles that still hold
    // their portal key (i.e. haven't been re-purposed by the tenant).
    id: '0025_student_parent_payments_view',
    up: `
      UPDATE roles SET permissions = jsonb_set(permissions, '{view}', (permissions->'view') || '["student-payments"]'::jsonb)
       WHERE is_default = true
         AND name IN ('Student', 'Parent')
         AND jsonb_typeof(permissions->'view') = 'array'
         AND NOT (permissions->'view' @> '["student-payments"]');`,
  },
  {
    /**
     * Unified navigation groundwork. Today Student/Teacher/Parent reach most of
     * their data through the PORTAL controllers, which call plugins directly
     * over the bus and therefore never touch each module's own @Feature gate.
     * The moment those roles are pointed at the shared module routes instead,
     * FeatureGuard applies — and 403s them out of data they can see right now.
     *
     * This grants VIEW only. Row-level narrowing is unchanged and still done by
     * ScopeService (a student sees their own classes, a parent their children's);
     * these keys unlock the module, they do not widen what it returns.
     *
     * Scope of the change is deliberately narrow:
     *   - `is_default = true` — a tenant that customised a role keeps its choices.
     *   - `jsonb_typeof(...) = 'array'` — a NULL permissions row is unrestricted
     *     (Admin/Manager) and must not be converted into a restricted one.
     *   - `NOT (... @> ...)` — idempotent, safe to re-run.
     *
     * Teacher needs nothing: it already holds students/courses/classes/grades/
     * attendance/exams/timetabling. `documents` is absent here because
     * DocumentsController carries NO @Feature at all, and `messages` because
     * MessagesController does not either — granting keys the guard never reads
     * would be cargo cult.
     *
     * DELIBERATELY NOT GRANTED — each needs a code change first, and granting
     * the key alone would produce a nav entry leading to a blank page, which is
     * worse than an honest 403:
     *
     *   `classes`, `exams` — ScopeService.ownsClass requires class AUTHORITY
     *     (hasClassAuthority: teachers and unscoped roles only), so /classes and
     *     /exams filter to an EMPTY list for a Student/Parent no matter what
     *     they are granted. Making these work means teaching ScopeService to
     *     narrow these lists by class MEMBERSHIP the way filterTimetable already
     *     does — a change to a commented security boundary, with an e2e
     *     assertion pinning the current behaviour ("Student GET /classes → 403"
     *     in scoping.e2e.ts). Not a permissions problem.
     *
     *   `iso` — the Competencies module and the ISO management module
     *     (requirements/audits) share one @Feature('iso'), so granting it to
     *     reach Competencies would also open ISO administration to students.
     *     Needs its own feature key first. Note there is no standalone
     *     'competencies' key today: the string in PORTAL_TABS is a tab name.
     */
    id: '0026_unified_module_view_permissions',
    /**
     * ONE STATEMENT PER KEY, each guarded on that key alone. A combined
     * '["a","b"]' guard is wrong here: `@>` is all-or-nothing, so a role that
     * already holds "a" but not "b" fails the check and gets BOTH appended —
     * and jsonb `||` does not de-duplicate. Seeded defaults genuinely differ
     * between tenants (some Student roles already carry "exams", some do not),
     * so that case is the norm rather than a corner.
     */
    up: `
      -- Parent --------------------------------------------------------------
      -- Courses: safe for a scoped caller. ScopeService populates courseIds for
      -- students/parents from their enrolled classes, and filterByCourse keys off
      -- it — a course row carries no other student's data (see the CallerScope
      -- comment, which calls this out explicitly against classes).
      UPDATE roles SET permissions = jsonb_set(permissions, '{view}', (permissions->'view') || '["courses"]'::jsonb)
       WHERE is_default = true AND name = 'Parent'
         AND jsonb_typeof(permissions->'view') = 'array'
         AND NOT (permissions->'view' @> '["courses"]');

      -- Timetable: filterTimetable narrows by class MEMBERSHIP (isEnrolledClass),
      -- not class authority, so a parent genuinely gets their children's slots.
      UPDATE roles SET permissions = jsonb_set(permissions, '{view}', (permissions->'view') || '["timetabling"]'::jsonb)
       WHERE is_default = true AND name = 'Parent'
         AND jsonb_typeof(permissions->'view') = 'array'
         AND NOT (permissions->'view' @> '["timetabling"]');`,
  },
  {
    /**
     * The keys that 0026 deliberately withheld, now that the code behind them
     * works:
     *
     *   classes / exams — ScopeService.filterByEnrolledClass narrows these
     *     LISTS by class membership instead of class authority, so a student or
     *     parent now gets their own rows rather than an empty array. Single-row
     *     reads (/classes/:id, /exams/:id) and exam SEATING remain
     *     authority-only, so no classmate data is reachable.
     *
     *   competency — the Competencies routes moved off @Feature('iso') onto the
     *     pre-existing (and previously unenforced) `competency` key, so granting
     *     it no longer implies ISO administration. Same enterprise tier, so no
     *     tenant's entitlements change.
     *
     * VIEW only, and one statement per key for the reason given on 0026:
     * `@>` is all-or-nothing and jsonb `||` does not de-duplicate, so a combined
     * guard would double-append for any role already holding one of the keys.
     */
    id: '0027_membership_modules_and_competency',
    up: `
      -- Student ---------------------------------------------------------------
      UPDATE roles SET permissions = jsonb_set(permissions, '{view}', (permissions->'view') || '["classes"]'::jsonb)
       WHERE is_default = true AND name = 'Student'
         AND jsonb_typeof(permissions->'view') = 'array'
         AND NOT (permissions->'view' @> '["classes"]');

      UPDATE roles SET permissions = jsonb_set(permissions, '{view}', (permissions->'view') || '["exams"]'::jsonb)
       WHERE is_default = true AND name = 'Student'
         AND jsonb_typeof(permissions->'view') = 'array'
         AND NOT (permissions->'view' @> '["exams"]');

      -- Parent ----------------------------------------------------------------
      UPDATE roles SET permissions = jsonb_set(permissions, '{view}', (permissions->'view') || '["classes"]'::jsonb)
       WHERE is_default = true AND name = 'Parent'
         AND jsonb_typeof(permissions->'view') = 'array'
         AND NOT (permissions->'view' @> '["classes"]');

      UPDATE roles SET permissions = jsonb_set(permissions, '{view}', (permissions->'view') || '["exams"]'::jsonb)
       WHERE is_default = true AND name = 'Parent'
         AND jsonb_typeof(permissions->'view') = 'array'
         AND NOT (permissions->'view' @> '["exams"]');

      -- competency: Teacher, Student and Parent alike ------------------------
      UPDATE roles SET permissions = jsonb_set(permissions, '{view}', (permissions->'view') || '["competency"]'::jsonb)
       WHERE is_default = true AND name IN ('Teacher', 'Student', 'Parent')
         AND jsonb_typeof(permissions->'view') = 'array'
         AND NOT (permissions->'view' @> '["competency"]');

      -- A teacher ASSESSES; students and parents only look. assertMayWrite in
      -- the controller enforces this too, but the permission should say so.
      UPDATE roles SET permissions = jsonb_set(permissions, '{write}', (permissions->'write') || '["competency"]'::jsonb)
       WHERE is_default = true AND name = 'Teacher'
         AND jsonb_typeof(permissions->'write') = 'array'
         AND NOT (permissions->'write' @> '["competency"]');`,
  },
  {
    // Admin email activation (ADMIN_EMAIL_VERIFICATION_ENFORCED). Admins may be
    // required to activate their email before signing in. Backfill EVERY existing
    // Admin to verified so flipping that switch on never locks out an admin who
    // predates the feature. One-time + idempotent (touches only rows still marked
    // unverified). Non-admins are untouched.
    id: '0028_admin_email_verified_backfill',
    up: `
      UPDATE users
         SET email_verified = true,
             email_verified_at = COALESCE(email_verified_at, now())
       WHERE email_verified = false
         AND role_id IN (SELECT id FROM roles WHERE name = 'Admin');`,
  },
  {
    // Per-tenant sign-in branding. `logo_url` + `favicon_url` already existed
    // (dashboard white-labelling); this adds the palette and the sign-in
    // background so {tenant}.<domain>/login can look like the institution's own
    // product rather than EduScola's.
    //
    // The colour defaults are EXACTLY the values the app already renders with
    // (tailwind indigo-600 / cyan-500), so backfilling every existing tenant
    // with them is a no-op visually — nobody's site changes appearance until an
    // Admin picks a colour. Idempotent: IF NOT EXISTS + a COALESCE backfill.
    id: '0029_tenant_login_branding',
    up: `
      ALTER TABLE tenants ADD COLUMN IF NOT EXISTS primary_color    TEXT NOT NULL DEFAULT '#4F46E5';
      ALTER TABLE tenants ADD COLUMN IF NOT EXISTS secondary_color  TEXT NOT NULL DEFAULT '#06B6D4';
      ALTER TABLE tenants ADD COLUMN IF NOT EXISTS login_background TEXT;
      UPDATE tenants SET primary_color   = COALESCE(primary_color,   '#4F46E5'),
                         secondary_color = COALESCE(secondary_color, '#06B6D4');`,
  },
  {
    // Predefined tenant THEMES (Phase 24). One nullable column holds the selected
    // theme id (see contracts/theme.ts); NULL = the default theme, i.e. the
    // tenant's own branding colours. Additive + idempotent — every existing
    // tenant stays on NULL and looks byte-identical. The tier gate and the
    // id→colours resolution live in code, not the DB, so adding a theme later
    // needs no migration.
    id: '0030_tenant_theme',
    up: `ALTER TABLE tenants ADD COLUMN IF NOT EXISTS theme TEXT;`,
  },
  {
    /**
     * Commercial leads from the PLATFORM's own marketing site (contact form +
     * demo request). Control plane, not a tenant schema: a prospect writing to
     * Neivos is not yet anybody's tenant, which is precisely why the old
     * tenant-scoped path answered 400 and lost every lead.
     *
     * `details` JSONB carries the demo-qualification answers (student count,
     * sites, current system, modules, migration, timeframe) so the table does
     * not grow a dozen columns that are null on every contact-form row.
     *
     * `name` and `phone` are PII and are written through encryptField() by the
     * repo, exactly like users.full_name — so they are TEXT here, wide enough
     * for the `enc:v1:` envelope. `email` stays plaintext for the same reason
     * users.email does: it is the lookup and delivery key.
     *
     * No FK to tenants/users: a lead is by definition unaffiliated.
     */
    id: '0031_leads',
    up: `
      CREATE TABLE IF NOT EXISTS leads (
        id            BIGSERIAL PRIMARY KEY,
        kind          TEXT        NOT NULL DEFAULT 'contact',
        name          TEXT        NOT NULL,
        email         TEXT        NOT NULL,
        phone         TEXT,
        organization  TEXT,
        job_title     TEXT,
        country       TEXT,
        message       TEXT,
        details       JSONB       NOT NULL DEFAULT '{}'::jsonb,
        utm_source    TEXT,
        utm_medium    TEXT,
        utm_campaign  TEXT,
        utm_term      TEXT,
        utm_content   TEXT,
        page_url      TEXT,
        status        TEXT        NOT NULL DEFAULT 'new',
        notes         TEXT,
        consent_at    TIMESTAMPTZ,
        created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS leads_created_idx ON leads (created_at DESC);
      CREATE INDEX IF NOT EXISTS leads_status_idx  ON leads (status);`,
  },
  {
    /**
     * Self-service password reset (cahier des charges §8 "Mot de passe oublié").
     *
     * SEPARATE columns from `verification_token`, deliberately. Reusing that one
     * would make an account-activation link and a password-reset link the same
     * credential: anyone holding a stale verification email could set a new
     * password, and redeeming a reset would silently mark an unverified address
     * verified. Two different powers, two different tokens.
     *
     * The token is stored as a SHA-256 hash, not in the clear — like a password.
     * A reset token IS a temporary credential: whoever reads it owns the
     * account until it expires. Hashing means a leaked database snapshot (or a
     * stray log of this column) does not hand over live account takeovers, and
     * it costs nothing because the lookup is an exact match, not a search.
     *
     * `reset_token_expires_at` bounds the window; the row is cleared on use, so
     * a token is strictly single-use.
     */
    id: '0032_password_reset',
    up: `
      ALTER TABLE users ADD COLUMN IF NOT EXISTS reset_token            TEXT;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS reset_token_expires_at TIMESTAMPTZ;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS reset_requested_at     TIMESTAMPTZ;
      CREATE UNIQUE INDEX IF NOT EXISTS users_reset_token_key ON users (reset_token);`,
  },
  {
    /**
     * Editorial administration of the platform's own site (§10) + the seven
     * platform administration profiles (§9).
     *
     * ONE `cms_document` TABLE WITH A `kind`, not six tables: every content type
     * §10 lists needs the identical machinery (draft/publish, revisions, locales,
     * SEO, attribution), and six copies of it is six places to forget one.
     *
     * Identity is (kind, slug, locale) — §12 requires each language to have its
     * own content AND its own SEO metadata, so the French and Arabic versions of
     * a page are separate rows with separate publication states.
     *
     * `cms_revision` is append-only: one row per save, which IS the «historique
     * des modifications». It stores the full payload rather than a diff, because
     * restoring a version has to be possible without replaying every change.
     *
     * `admin_profile` on users closes the other half: §9 describes seven
     * administration profiles where the platform had one boolean. NULL means
     * "unrestricted", so every existing super admin is unaffected until a
     * profile is assigned — additive by construction.
     */
    id: '0033_cms_and_admin_profiles',
    up: `
      CREATE TABLE IF NOT EXISTS cms_documents (
        id           BIGSERIAL PRIMARY KEY,
        kind         TEXT        NOT NULL,
        slug         TEXT        NOT NULL,
        locale       TEXT        NOT NULL DEFAULT 'fr',
        title        TEXT        NOT NULL,
        data         JSONB       NOT NULL DEFAULT '{}'::jsonb,
        seo          JSONB       NOT NULL DEFAULT '{}'::jsonb,
        status       TEXT        NOT NULL DEFAULT 'draft',
        position     INTEGER     NOT NULL DEFAULT 0,
        version      INTEGER     NOT NULL DEFAULT 1,
        published_at TIMESTAMPTZ,
        updated_by   TEXT,
        created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE UNIQUE INDEX IF NOT EXISTS cms_documents_identity_idx ON cms_documents (kind, slug, locale);
      CREATE INDEX IF NOT EXISTS cms_documents_kind_idx ON cms_documents (kind, locale, status);

      CREATE TABLE IF NOT EXISTS cms_revisions (
        id           BIGSERIAL PRIMARY KEY,
        document_id  BIGINT      NOT NULL REFERENCES cms_documents(id) ON DELETE CASCADE,
        version      INTEGER     NOT NULL,
        title        TEXT        NOT NULL,
        data         JSONB       NOT NULL DEFAULT '{}'::jsonb,
        seo          JSONB       NOT NULL DEFAULT '{}'::jsonb,
        status       TEXT        NOT NULL,
        note         TEXT,
        author_email TEXT,
        created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS cms_revisions_doc_idx ON cms_revisions (document_id, version DESC);

      CREATE TABLE IF NOT EXISTS cms_media (
        id          BIGSERIAL PRIMARY KEY,
        filename    TEXT        NOT NULL,
        mime_type   TEXT        NOT NULL,
        data_uri    TEXT        NOT NULL,
        alt         TEXT        NOT NULL,
        size_bytes  INTEGER     NOT NULL DEFAULT 0,
        uploaded_by TEXT,
        created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS cms_media_created_idx ON cms_media (created_at DESC);

      ALTER TABLE users ADD COLUMN IF NOT EXISTS admin_profile TEXT;`,
  },
  {
    /**
     * Site analytics (§16). First-party, so the consent promise the cookie
     * banner makes is enforceable — see packages/contracts/src/analytics-site.ts
     * for why this is not Plausible or Matomo.
     *
     * NO IP ADDRESS COLUMN, deliberately. A visit is identified by a random id
     * held in sessionStorage for the length of that visit, which is enough to
     * count visitors and follow a funnel and is not enough to follow a person.
     * Country comes from the browser locale, not from geolocating an address.
     */
    id: '0034_site_events',
    up: `
      CREATE TABLE IF NOT EXISTS site_events (
        id           BIGSERIAL PRIMARY KEY,
        event        TEXT        NOT NULL,
        path         TEXT,
        referrer     TEXT,
        utm_source   TEXT,
        utm_medium   TEXT,
        utm_campaign TEXT,
        language     TEXT,
        country      TEXT,
        visit_id     TEXT,
        meta         JSONB       NOT NULL DEFAULT '{}'::jsonb,
        created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS site_events_created_idx ON site_events (created_at DESC);
      CREATE INDEX IF NOT EXISTS site_events_event_idx   ON site_events (event, created_at DESC);
      CREATE INDEX IF NOT EXISTS site_events_visit_idx   ON site_events (visit_id);`,
  },
  {
    /**
     * Tenant soft-delete (backoffice "Delete organization") with a 15-day undo
     * window. All three columns are nullable with no default, so existing rows
     * are untouched and the tenant is only "deleted" once an operator marks it.
     *
     *   deleted_at        — when the tenant was soft-deleted (NULL = live).
     *   delete_expires_at — deleted_at + 15 days; after this instant the daily
     *                       purge job drops the tenant's schema and its row
     *                       irreversibly (see ProvisioningService).
     *   deleted_by        — the acting super admin (users.id), so the purge's
     *                       audit entry can say WHO deleted the organization.
     *
     * Index on delete_expires_at so the cron's "who is due for purging?" scan is
     * an index seek rather than a seq scan. Plain b-tree (NULLs sort last, which
     * is exactly what a daily partial-index-less scan wants).
     */
    id: '0035_tenant_soft_delete',
    up: `
      ALTER TABLE tenants ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;
      ALTER TABLE tenants ADD COLUMN IF NOT EXISTS delete_expires_at TIMESTAMPTZ;
      ALTER TABLE tenants ADD COLUMN IF NOT EXISTS deleted_by UUID;
      CREATE INDEX IF NOT EXISTS tenants_delete_expires_idx ON tenants (delete_expires_at);`,
  },
  {
    /**
     * School memberships: one account may belong to SEVERAL tenants.
     *
     * Until now identity was global (users.email is UNIQUE) but membership was
     * singular (users.tenant_id), so the same human could not own a second
     * school or be enrolled in one — provisioning refused the email outright.
     * This table makes membership a set while leaving identity single, which is
     * what keeps SSO (users.google_id/microsoft_id are UNIQUE), Teams/AAD
     * provisioning, password reset and email verification working unchanged:
     * they all key off ONE account per person.
     *
     * users.tenant_id + users.role_id are KEPT as the account's HOME school —
     * the one an apex login lands on, and the value every pre-existing reader
     * still sees. The backfill below makes the home school a membership too, so
     * a tenant's member list is exactly `user_tenants` for every tenant that
     * existed before this migration as well as after it.
     *
     * role_id is per (user, tenant) because roles are already per-tenant: the
     * same person can be Admin of one school and Teacher at another. ON DELETE
     * SET NULL mirrors users.role_id_fkey — deleting a role leaves the person a
     * member with no role rather than removing them from the school.
     */
    id: '0036_user_tenants',
    up: `
      CREATE TABLE IF NOT EXISTS user_tenants (
        user_id    UUID        NOT NULL REFERENCES users(id)   ON DELETE CASCADE,
        tenant_id  TEXT        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        role_id    UUID                 REFERENCES roles(id)   ON DELETE SET NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        PRIMARY KEY (user_id, tenant_id)
      );
      -- "who belongs to this school?" is the hot read (the Users page).
      CREATE INDEX IF NOT EXISTS user_tenants_tenant_idx ON user_tenants (tenant_id);

      -- Backfill: every existing account becomes a member of its own tenant,
      -- carrying the role it already had. Idempotent, so re-running is a no-op.
      INSERT INTO user_tenants (user_id, tenant_id, role_id)
      SELECT u.id, u.tenant_id, u.role_id
        FROM users u
       WHERE u.tenant_id IS NOT NULL
      ON CONFLICT (user_id, tenant_id) DO NOTHING;`,
  },
  {
    /**
     * The Academics page (Program -> Semesters -> Units -> Modules) needs BOTH
     * `programs` and `modules` to render the study-plan hierarchy; without them
     * FeatureGuard 403s the page's GET /programs call and it falls back to a
     * flat "My Courses" list — exactly the old view the page was built to
     * replace. Teacher already holds both (0023); Student/Parent never did,
     * which was an oversight, not a deliberate withholding like 0026's list.
     *
     * Safe to grant unscoped, same reasoning as 'courses' in 0026: neither
     * ProgramsController nor ModulesController's list endpoints filter by
     * caller at all (every role sees the same catalogue), so this is a read of
     * shared curriculum metadata (names, codes, semester/unit, hours, ECTS) —
     * no student-specific or cross-family data is exposed.
     *
     * Same guard shape as 0025/0026: `is_default = true` (a customised role
     * keeps its own choices), array-shaped `view` only (NULL = unrestricted
     * already), one statement per key so `@>`'s all-or-nothing check can't
     * skip a role that holds one key but not the other.
     */
    id: '0037_academics_curriculum_view',
    up: `
      UPDATE roles SET permissions = jsonb_set(permissions, '{view}', (permissions->'view') || '["programs"]'::jsonb)
       WHERE is_default = true AND name IN ('Student', 'Parent')
         AND jsonb_typeof(permissions->'view') = 'array'
         AND NOT (permissions->'view' @> '["programs"]');

      UPDATE roles SET permissions = jsonb_set(permissions, '{view}', (permissions->'view') || '["modules"]'::jsonb)
       WHERE is_default = true AND name IN ('Student', 'Parent')
         AND jsonb_typeof(permissions->'view') = 'array'
         AND NOT (permissions->'view' @> '["modules"]');`,
  },
  {
    /**
     * Pédagogiques (Phase 30) — Réclamations. Backfills the new 'complaints'
     * feature key onto existing tenants' DEFAULT Teacher/Student roles (same
     * guard shape as 0037: is_default only, array-shaped view/write, one
     * statement per key+list so a role already holding one entry isn't skipped).
     */
    id: '0038_complaints_permissions',
    up: `
      UPDATE roles SET permissions = jsonb_set(permissions, '{view}', (permissions->'view') || '["complaints"]'::jsonb)
       WHERE is_default = true AND name IN ('Teacher', 'Student')
         AND jsonb_typeof(permissions->'view') = 'array'
         AND NOT (permissions->'view' @> '["complaints"]');

      UPDATE roles SET permissions = jsonb_set(permissions, '{write}', (permissions->'write') || '["complaints"]'::jsonb)
       WHERE is_default = true AND name IN ('Teacher', 'Student')
         AND jsonb_typeof(permissions->'write') = 'array'
         AND NOT (permissions->'write' @> '["complaints"]');`,
  },
  {
    /**
     * Manager was an unrestricted (Admin-equivalent) role by default. It is now
     * a scoped operational role: full CRUD on students/teachers/parents/
     * admissions/internships/payments/cash, read-only on the curriculum
     * (classes/programs/modules/courses), no access to grades/exams/attendance/
     * transcripts/deliberation or any system-administration surface. MIRRORS
     * DEFAULT_ROLE_PERMISSIONS.Manager in @eduscola/contracts — keep in sync.
     *
     * Same guard shape as 0023: `permissions IS NULL` only — a tenant Admin who
     * already customised their Manager role's permissions is untouched.
     */
    id: '0039_manager_default_permissions',
    up: `
      UPDATE roles SET permissions =
        '{"view":["students","teachers","parent-portal","admissions","internships",
                  "student-payments","teacher-payments","cash",
                  "classes","programs","modules","courses"],
          "write":["students","teachers","parent-portal","admissions","internships",
                   "student-payments","teacher-payments","cash"]}'::jsonb
       WHERE name = 'Manager' AND is_default = true AND permissions IS NULL;`,
  },
  {
    // Additive grant, not a preset overwrite (0023's WHERE permissions IS NULL
    // pattern doesn't fit here — Student's permissions are already a real
    // object, not null). jsonb `||` appends 'students' to whatever view/write
    // arrays a tenant's default Student role already has, so a tenant that
    // customised it keeps every other grant/removal intact.
    id: '0040_student_self_service_requests',
    up: `
      UPDATE roles SET permissions = jsonb_set(
        jsonb_set(permissions, '{view}', (permissions->'view') || '["students"]'::jsonb, true),
        '{write}', (permissions->'write') || '["students"]'::jsonb, true)
       WHERE name = 'Student' AND is_default = true AND permissions IS NOT NULL
         AND NOT (permissions->'view' ? 'students');`,
  },
  {
    // `documents` and `internships` are ENTERPRISE keys in FEATURES_MAP but the
    // gateway never enforced them — /documents and /internships carried only
    // AuthGuard, so a starter tenant could use both modules through the API.
    // FeatureGuard now guards them, which adds the ROLE axis to routes that
    // previously had none: a role with non-null permissions is denied unless the
    // key is granted. This backfills exactly the roles that could already reach
    // those routes in the product, so the gate adds the TIER check without
    // taking access away from anyone:
    //   • Manager — the staff student record (Admin+Manager) lists and files a
    //     student's document requests.
    //   • Student / Parent — self-service document requests; they already hold
    //     the portal.<portal>.documents tab key for the same workflow.
    // `internships` needs no backfill: Manager already holds it and every other
    // default role was already blocked from the module by the SPA's own gate.
    // Mirrors DEFAULT_ROLE_PERMISSIONS in packages/contracts/src/role.ts — keep
    // the two in sync. Customised roles keep every other grant (jsonb `||`
    // appends), and unrestricted (`permissions IS NULL`) roles are untouched.
    id: '0041_documents_feature_permissions',
    up: `
      UPDATE roles SET permissions = jsonb_set(
        jsonb_set(permissions, '{view}', (permissions->'view') || '["documents"]'::jsonb, true),
        '{write}', (permissions->'write') || '["documents"]'::jsonb, true)
       WHERE name IN ('Manager', 'Student', 'Parent') AND is_default = true AND permissions IS NOT NULL
         AND NOT (permissions->'view' ? 'documents');
`,
  },
  {
    // Second half of the 0041 backfill, as its own id because 0041 had already
    // been applied by then — an applied migration is never edited, its statements
    // would simply never run again.
    //
    // Student gains `internships` as VIEW ONLY: printing their own convention,
    // attestation and insurance request (GET /internships/:id/documents/:kind)
    // is an existing flow that ScopeService already narrows to their own record,
    // and it started 403ing the moment the module was feature-gated. NOT `write`
    // — creating or evaluating a stage is staff work and those routes carry no
    // @Roles of their own. Mirrors DEFAULT_ROLE_PERMISSIONS in contracts/role.ts.
    id: '0042_student_internship_paperwork',
    up: `
      UPDATE roles SET permissions = jsonb_set(permissions, '{view}', (permissions->'view') || '["internships"]'::jsonb, true)
       WHERE name = 'Student' AND is_default = true AND permissions IS NOT NULL
         AND NOT (permissions->'view' ? 'internships');`,
  },
  {
    /**
     * Subscription change requests — a school asks the platform owner to move
     * tiers, instead of moving itself.
     *
     * Creating a school never needed the owner's permission and still doesn't;
     * paying for a different plan does. See packages/contracts/src/subscription-request.ts.
     *
     * `current_tier` is a SNAPSHOT taken when the request was filed, not a
     * foreign key to the live tenant row: reviewing a month-old request should
     * show what the school was on when they asked, so an owner can see that they
     * have since been moved and the request is stale.
     *
     * `requested_by` / `reviewed_by` are plain uuid columns with NO foreign key
     * to `users`. A request is a record of a decision, and deleting the person
     * who filed it must not delete the decision — the same reason
     * super_admin_audit holds a bare actor id.
     *
     * The partial unique index is the real constraint here: ONE open request per
     * school. Without it a tenant could queue five requests and a super admin
     * approving two of them would apply whichever landed last, silently.
     */
    id: '0043_subscription_requests',
    up: `
      CREATE TABLE IF NOT EXISTS subscription_requests (
        id             UUID        PRIMARY KEY,
        tenant_id      TEXT        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        current_tier   TEXT        NOT NULL,
        requested_tier TEXT        NOT NULL,
        status         TEXT        NOT NULL DEFAULT 'pending',
        message        TEXT,
        requested_by   UUID,
        requested_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
        reviewed_by    UUID,
        reviewed_at    TIMESTAMPTZ,
        review_note    TEXT
      );
      CREATE INDEX IF NOT EXISTS subscription_requests_tenant_idx ON subscription_requests (tenant_id, requested_at DESC);
      CREATE INDEX IF NOT EXISTS subscription_requests_status_idx ON subscription_requests (status, requested_at DESC);
      CREATE UNIQUE INDEX IF NOT EXISTS subscription_requests_one_open_idx
        ON subscription_requests (tenant_id) WHERE status = 'pending';`,
  },
  {
    /**
     * The `lms` (Moodle) plugin was removed. Its tenant tables are dropped by
     * prisma/tenant/migrations/20260829000000_drop_lms_tables; these are the
     * three CONTROL-PLANE traces it left behind, which the plugin runtime would
     * otherwise keep reporting as an installed-but-unregistered plugin.
     *
     * The ledger rows matter most: if a plugin with id 'lms' ever existed again,
     * a stale ledger would make the runtime SKIP its migrations and leave the
     * tenant without the tables. Deleting them is safe precisely because the
     * tables they record are being dropped in the same deploy.
     */
    id: '0044_drop_lms_plugin',
    up: `
      DELETE FROM migration_ledger      WHERE plugin_id  = 'lms';
      DELETE FROM plugin_installations  WHERE plugin_id  = 'lms';
      DELETE FROM entitlements          WHERE entitlement = 'lms';`,
  },
  {
    /**
     * E-Learning became a module of its own (course files, no Moodle), reachable
     * by every role EXCEPT Parent. This half:
     *
     *  - Manager GAINS `course-materials` as VIEW only. Manager already reads the
     *    curriculum (classes/programs/modules/courses) for billing and planning;
     *    publishing a course document is the teacher's call, so no `write`.
     *  - Parent LOSES it. This is a REVOCATION, which is rare here — every other
     *    permission migration only grants. It is deliberate: the module is for
     *    the people who study and teach the course.
     *
     * Teacher and Student are handled by 0046 — see the note there for why they
     * are not in this migration.
     *
     * Both statements are scoped to `is_default = true`, so a tenant that built a
     * custom role around course files keeps whatever it configured, and to
     * `permissions IS NOT NULL`, so unrestricted roles stay unrestricted. Each
     * carries a NOT-already-present guard, which makes the migration a no-op on a
     * tenant already in the target state.
     *
     * jsonb_agg over an empty set returns NULL, hence the COALESCE — without it
     * a Parent role whose view list contained nothing else would be written as
     * `{"view": null}`, which normalizeRolePermissions would read as no view at
     * all rather than as an empty list.
     */
    id: '0045_elearning_module_access',
    up: `
      UPDATE roles SET permissions = jsonb_set(
               permissions, '{view}', (permissions->'view') || '["course-materials"]'::jsonb, true)
       WHERE name = 'Manager' AND is_default = true AND permissions IS NOT NULL
         AND NOT (permissions->'view' ? 'course-materials');

      UPDATE roles SET permissions = jsonb_set(
               jsonb_set(permissions, '{view}',
                 COALESCE((SELECT jsonb_agg(v) FROM jsonb_array_elements(permissions->'view') v
                            WHERE v <> '"course-materials"'::jsonb), '[]'::jsonb), true),
               '{write}',
                 COALESCE((SELECT jsonb_agg(w) FROM jsonb_array_elements(permissions->'write') w
                            WHERE w <> '"course-materials"'::jsonb), '[]'::jsonb), true)
       WHERE name = 'Parent' AND is_default = true AND permissions IS NOT NULL
         AND ((permissions->'view' ? 'course-materials') OR (permissions->'write' ? 'course-materials'));`,
  },
  {
    /**
     * The other half of 0045, as its own id because 0045 had already been
     * applied when this gap was found — an applied migration is never edited,
     * its statements would simply never run again. Same reason 0042 exists
     * beside 0041.
     *
     * Teacher GAINS view + write, Student GAINS view on `course-materials`.
     * Both are already in DEFAULT_ROLE_PERMISSIONS, so only tenants seeded
     * BEFORE that key existed are missing them — but that set included
     * `iteam_university`, the largest real school, where the new E-Learning
     * module would have been visible to Admin and invisible to every teacher
     * and student. A contract default describes what a NEW tenant gets; it is
     * never a statement about the rows already in the database, and the
     * difference is exactly this migration.
     */
    id: '0046_elearning_teacher_student_access',
    up: `
      UPDATE roles SET permissions = jsonb_set(
               jsonb_set(permissions, '{view}', (permissions->'view') || '["course-materials"]'::jsonb, true),
               '{write}', (permissions->'write') || '["course-materials"]'::jsonb, true)
       WHERE name = 'Teacher' AND is_default = true AND permissions IS NOT NULL
         AND NOT (permissions->'view' ? 'course-materials');

      UPDATE roles SET permissions = jsonb_set(
               permissions, '{view}', (permissions->'view') || '["course-materials"]'::jsonb, true)
       WHERE name = 'Student' AND is_default = true AND permissions IS NOT NULL
         AND NOT (permissions->'view' ? 'course-materials');`,
  },
  {
    /**
     * Whether a tenant's generated documents (both the built-in PDFKit layout
     * and, at render time, a school's own uploaded .docx/.pdf template) carry
     * the tenant's logo. Additive, NOT NULL DEFAULT true: a tenant with a logo
     * already uploaded starts showing it everywhere documents are generated,
     * which is the actual bug this column exists to let an Admin undo — a
     * school whose own template already has a baked-in letterhead, or one
     * that simply doesn't want a logo on official paperwork, turns it off
     * from Branding without touching the logo asset itself.
     */
    id: '0047_document_logo_toggle',
    up: `ALTER TABLE tenants ADD COLUMN IF NOT EXISTS show_logo_on_documents BOOLEAN NOT NULL DEFAULT true;`,
  },
  {
    /**
     * The Statistics module: Manager gains VIEW on `statistics` (no write —
     * the module has none). Mirrors DEFAULT_ROLE_PERMISSIONS.Manager in
     * @eduscola/contracts — keep in sync.
     *
     * Same additive shape as 0045: only the DEFAULT Manager role, only when its
     * permissions are a real object (NULL = unrestricted, nothing to add), and
     * only when the key is not already there — so a re-run, or a tenant whose
     * Admin already granted it, is a no-op, and an Admin who customised the
     * role keeps every other grant. Custom roles and Teacher/Student/Parent are
     * untouched: they get the module only if an Admin grants it, and the
     * gateway still refuses them (@Roles Admin/Manager) in this first version.
     *
     * The tier still decides: a Starter tenant's Manager now holds the key but
     * FeatureGuard refuses it until the plan includes `statistics`.
     */
    id: '0048_statistics_manager_view',
    up: `
      UPDATE roles SET permissions = jsonb_set(
               permissions, '{view}', COALESCE(permissions->'view', '[]'::jsonb) || '["statistics"]'::jsonb, true)
       WHERE name = 'Manager' AND is_default = true AND permissions IS NOT NULL
         AND NOT (COALESCE(permissions->'view', '[]'::jsonb) ? 'statistics');`,
  },
  {
    /**
     * How the school orders (and writes) student names in grade lists (feedback #551): 'last' =
     * by last name, written "Nom Prénom" — the default, the usual order of a French class list;
     * 'first' = by first name, written as entered. An Admin picks it in Settings.
     */
    id: '0049_student_name_order',
    up: `ALTER TABLE tenants ADD COLUMN IF NOT EXISTS student_name_order TEXT NOT NULL DEFAULT 'last';`,
  },
  {
    /**
     * Schema per academic year (docs/architecture/year-schemas.md). One row per
     * (tenant, year) naming the Postgres schema that holds that year's PER-YEAR
     * tables; the shared tables stay in `t_<tenant>`. This table is the authority
     * for which year schemas exist, and a tenant with no rows keeps every table
     * in its single schema - so adding it changes nothing until a split is run.
     */
    id: '0050_tenant_year_schemas',
    up: `
      CREATE TABLE IF NOT EXISTS tenant_year_schemas (
        tenant_id        TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        academic_year_id TEXT NOT NULL,
        schema_name      TEXT NOT NULL,
        status           TEXT NOT NULL DEFAULT 'active',
        created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
        PRIMARY KEY (tenant_id, academic_year_id)
      );`,
  },
  {
    /**
     * Tenant marketplace lifecycle metadata. Existing installations are preserved
     * as installed at their current catalog version; deactivation never removes
     * data or migration-ledger rows.
     */
    id: '0051_plugin_marketplace_lifecycle',
    up: `
      ALTER TABLE plugin_installations ADD COLUMN IF NOT EXISTS installed_version TEXT;
      ALTER TABLE plugin_installations ADD COLUMN IF NOT EXISTS installed_at TIMESTAMPTZ;
      ALTER TABLE plugin_installations ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ;
      ALTER TABLE plugin_installations ADD COLUMN IF NOT EXISTS configuration TEXT;
      ALTER TABLE plugin_installations ADD COLUMN IF NOT EXISTS last_error TEXT;
      UPDATE plugin_installations i
        SET installed_version = COALESCE(i.installed_version, p.version),
            installed_at = COALESCE(i.installed_at, i.enabled_at, now()),
            updated_at = COALESCE(i.updated_at, i.enabled_at, now())
        FROM plugins p
        WHERE p.id = i.plugin_id
          AND (i.installed_version IS NULL OR i.installed_at IS NULL OR i.updated_at IS NULL);
      CREATE INDEX IF NOT EXISTS plugin_installations_tenant_status_idx
        ON plugin_installations (tenant_id, status);`,
  },
  {
    id: '0052_plugin_lifecycle_audit',
    up: `
      CREATE TABLE IF NOT EXISTS plugin_lifecycle_operations (
        id UUID PRIMARY KEY,
        tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        plugin_id TEXT NOT NULL REFERENCES plugins(id) ON DELETE CASCADE,
        operation TEXT NOT NULL,
        status TEXT NOT NULL,
        actor_user_id TEXT,
        actor_email TEXT,
        detail TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS plugin_lifecycle_operations_tenant_created_idx
        ON plugin_lifecycle_operations (tenant_id, created_at DESC);`,
  },
  {
    /**
     * Internships: the student's and the supervisor's own actions need `write`.
     *
     * Until now Student held `internships` for VIEW only and Teacher not at all for
     * write, yet the module's self-service routes are all POST/PUT/PATCH: logging a
     * logbook week, uploading the signed convention or the report, correcting a
     * request (student); reviewing a logbook entry, recording an evaluation or a
     * supervision note (teacher). FeatureGuard refused every one of them with
     * "read-only access" before the handler ran, so those screens never worked.
     *
     * The grant is safe because the gateway no longer relies on the permission to
     * decide who may do what: every mutating route in InternshipsController names
     * its callers (staff / the owning student / the assigned teacher) and checks
     * ownership. The permission only lets a request reach those checks.
     * Mirrors DEFAULT_ROLE_PERMISSIONS in contracts/role.ts; default roles only,
     * and idempotent.
     */
    id: '0053_internships_self_service_write',
    up: `
      UPDATE roles SET permissions = jsonb_set(
               permissions, '{write}', COALESCE(permissions->'write', '[]'::jsonb) || '["internships"]'::jsonb, true)
       WHERE name IN ('Student', 'Teacher') AND is_default = true AND permissions IS NOT NULL
         AND NOT (COALESCE(permissions->'write', '[]'::jsonb) ? 'internships');
      -- A teacher also needs to SEE the module to supervise a stage.
      UPDATE roles SET permissions = jsonb_set(
               permissions, '{view}', COALESCE(permissions->'view', '[]'::jsonb) || '["internships"]'::jsonb, true)
       WHERE name = 'Teacher' AND is_default = true AND permissions IS NOT NULL
         AND NOT (COALESCE(permissions->'view', '[]'::jsonb) ? 'internships');`,
  },
  {
    /**
     * Installable app (PWA): the home-screen icons generated from a school's logo.
     *
     * Kept OUT of the tenants row on purpose: that row is cached and re-marshalled
     * over the bus on nearly every request, and five PNGs would ride along each
     * time. `source_version` is the fingerprint (logo + colour + initials +
     * generator version) the set was drawn for; a different current fingerprint
     * means "regenerate", so no write path has to remember to refresh icons.
     * Mirrored by prisma/control (TenantAppIcon) — keep the two idempotent.
     */
    id: '0054_tenant_app_icons',
    up: `
      CREATE TABLE IF NOT EXISTS tenant_app_icons (
        tenant_id      TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        kind           TEXT NOT NULL,
        png            BYTEA NOT NULL,
        source_version TEXT NOT NULL,
        generated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
        PRIMARY KEY (tenant_id, kind)
      );`,
  },
  {
    /**
     * AI metering. One row per call to a language model (tokens, estimated cost,
     * which feature, which school, which user) and an optional per-school monthly
     * cap override. METADATA ONLY: no prompt and no answer is ever stored here.
     *
     * `tenant_id` is deliberately not a foreign key: usage is spend history and
     * must survive the school that incurred it being purged. NULL = the platform
     * itself (the backoffice assistant). Costs are micro-dollars (1e-6 USD).
     * (0054 is taken by the tenant app icons on feature/pwa.)
     */
    id: '0055_ai_usage',
    up: `
      CREATE TABLE IF NOT EXISTS ai_usage (
        id                 BIGSERIAL PRIMARY KEY,
        tenant_id          TEXT,
        user_id            TEXT,
        feature            TEXT NOT NULL,
        provider           TEXT NOT NULL,
        model              TEXT NOT NULL,
        input_tokens       INTEGER NOT NULL DEFAULT 0,
        output_tokens      INTEGER NOT NULL DEFAULT 0,
        cache_read_tokens  INTEGER NOT NULL DEFAULT 0,
        cache_write_tokens INTEGER NOT NULL DEFAULT 0,
        cost_micro_usd     BIGINT NOT NULL DEFAULT 0,
        status             TEXT NOT NULL,
        latency_ms         INTEGER NOT NULL DEFAULT 0,
        created_at         TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS ai_usage_tenant_created_idx ON ai_usage (tenant_id, created_at);
      CREATE TABLE IF NOT EXISTS ai_tenant_limits (
        tenant_id                    TEXT PRIMARY KEY,
        monthly_cap_micro_usd        BIGINT,
        import_monthly_cap_micro_usd BIGINT,
        updated_at                   TIMESTAMPTZ NOT NULL DEFAULT now()
      );`,
  },
  {
    /**
     * Green brand identity. The platform's default palette moved from indigo/cyan
     * (#4F46E5 / #06B6D4) to the green of the EduScola logo (#078359 / #14B8A6):
     * DEFAULT_PRIMARY_COLOR / DEFAULT_SECONDARY_COLOR in contracts/branding.ts.
     *
     * The colours are NOT NULL with a column default, so a school that never chose
     * a colour HOLDS the old default as a value. Repoint the column defaults and
     * those rows; a school with any other colour chose it and is left alone. The
     * two columns move independently, as they are set independently.
     */
    id: '0056_green_default_palette',
    up: `
      ALTER TABLE tenants ALTER COLUMN primary_color   SET DEFAULT '#078359';
      ALTER TABLE tenants ALTER COLUMN secondary_color SET DEFAULT '#14B8A6';
      UPDATE tenants SET primary_color   = '#078359' WHERE upper(primary_color)   = '#4F46E5';
      UPDATE tenants SET secondary_color = '#14B8A6' WHERE upper(secondary_color) = '#06B6D4';`,
  },
  {
    /**
     * Web push (installable app): one row per browser that asked for
     * notifications. Scoped to a school AND a member, both cascading, so removing
     * either removes the device. `endpoint` is unique — see savePushSubscription
     * for why a second sign-in on the same browser takes the row over.
     * Mirrored by prisma/control (PushSubscription) — keep the two idempotent.
     */
    id: '0057_push_subscriptions',
    up: `
      CREATE TABLE IF NOT EXISTS push_subscriptions (
        id              BIGSERIAL PRIMARY KEY,
        tenant_id       TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        endpoint        TEXT NOT NULL UNIQUE,
        p256dh          TEXT NOT NULL,
        auth            TEXT NOT NULL,
        label           TEXT NOT NULL DEFAULT '',
        failures        INTEGER NOT NULL DEFAULT 0,
        created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
        last_success_at TIMESTAMPTZ
      );
      CREATE INDEX IF NOT EXISTS push_subscriptions_owner_idx ON push_subscriptions (tenant_id, user_id);`,
  },
  {
    /**
     * Finishes 0041 (feedback #635, "how can students request documents?").
     * 0041 granted `documents` view AND write but was guarded on the VIEW list
     * only (`NOT (permissions->'view' ? 'documents')`), so a default role that
     * already viewed documents was skipped whole and never got WRITE. For a
     * Student that hides "New request" (the button follows canWrite, feedback
     * #601) and POST /documents/requests answers 403; a Parent cannot request
     * for a child either.
     *
     * Adds `documents` to WRITE only where the role already VIEWS it — a school
     * that removed the module from a role keeps it removed. Default roles only,
     * as 0041; mirrors DEFAULT_ROLE_PERMISSIONS in contracts/role.ts (Manager,
     * Student and Parent all write `documents`). Idempotent.
     */
    id: '0058_documents_write_for_viewers',
    up: `
      UPDATE roles SET permissions = jsonb_set(
               permissions, '{write}', COALESCE(permissions->'write', '[]'::jsonb) || '["documents"]'::jsonb, true)
       WHERE name IN ('Manager', 'Student', 'Parent') AND is_default = true AND permissions IS NOT NULL
         AND (permissions->'view') ? 'documents'
         AND NOT COALESCE(permissions->'write', '[]'::jsonb) ? 'documents';`,
  },
  {
    /**
     * Blue brand identity (new_design, 2026-11-27): the platform default palette
     * moves from the green/teal of 0056 (#078359 / #14B8A6) to the blue of the new
     * logo (#0A66E0) and its cyan accent (#06B6D4).
     *
     * Same shape as 0056: the columns are NOT NULL with a default, so a school
     * that never chose a colour HOLDS the old default as a value. Repoint the
     * defaults and those rows; a school holding any other colour chose it and is
     * left alone. Idempotent; twin: prisma/control 20261127160000_blue_default_palette.
     */
    id: '0059_blue_default_palette',
    up: `
      ALTER TABLE tenants ALTER COLUMN primary_color   SET DEFAULT '#0A66E0';
      ALTER TABLE tenants ALTER COLUMN secondary_color SET DEFAULT '#06B6D4';
      UPDATE tenants SET primary_color   = '#0A66E0' WHERE upper(primary_color)   = '#078359';
      UPDATE tenants SET secondary_color = '#06B6D4' WHERE upper(secondary_color) = '#14B8A6';`,
  },
  {
    /**
     * Internships rebuilt from zero (2026-11-30, owner's decision). The new module has no
     * company-supervisor ACCOUNTS (the supervisor gets a single-purpose e-mail link), so the
     * fixed 'Company supervisor' role goes, with its memberships and the accounts that had no
     * other membership (prod: 3 test accounts at iteam_university, removal approved by the owner).
     * Idempotent; twin: prisma/control 20261130180000_internships_rebuilt.
     */
    id: '0060_internships_rebuilt',
    up: `
      -- An account whose only memberships are the company-supervisor role goes; a person who also
      -- belongs to a school in another role keeps their account and loses only that membership.
      DELETE FROM users u
       WHERE NOT COALESCE(u.is_super_admin, false)
         AND EXISTS (SELECT 1 FROM user_tenants ut JOIN roles r ON r.id = ut.role_id
                      WHERE ut.user_id = u.id AND r.name = 'Company supervisor')
         AND NOT EXISTS (SELECT 1 FROM user_tenants ut LEFT JOIN roles r ON r.id = ut.role_id
                          WHERE ut.user_id = u.id AND r.name IS DISTINCT FROM 'Company supervisor');
      DELETE FROM user_tenants WHERE role_id IN (SELECT id FROM roles WHERE name = 'Company supervisor');
      DELETE FROM roles WHERE name = 'Company supervisor';
      -- The old module's plugin migrations (0001…0025) no longer exist in its manifest.
      DELETE FROM migration_ledger WHERE plugin_id = 'internships' AND left(migration_id, 3) <> 'v3_';`,
  },
  {
    /**
     * Account photo and cover (feedback #737). Data URIs, kept off USER_COLUMNS so a
     * user list never pulls them. Idempotent; twin: prisma/control 20261211120000_user_appearance.
     */
    id: '0061_user_appearance',
    up: `
      ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar TEXT;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_thumb TEXT;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS cover TEXT;`,
  },
  {
    /**
     * One account PER SCHOOL (feedback iteam-sante #57, owner's decision 2026-12-14): the
     * same address may have an account in each school, and an account belongs to one school.
     * Splits the accounts that were shared. Idempotent; twin (same SQL):
     * prisma/control 20261214180000_account_per_school.
     */
    id: '0062_account_per_school',
    up: `
      ALTER TABLE users DROP CONSTRAINT IF EXISTS users_email_key;
      ALTER TABLE users DROP CONSTRAINT IF EXISTS users_google_id_key;
      ALTER TABLE users DROP CONSTRAINT IF EXISTS users_microsoft_id_key;
      DROP INDEX IF EXISTS users_email_key;
      DROP INDEX IF EXISTS users_google_id_key;
      DROP INDEX IF EXISTS users_microsoft_id_key;

      -- An account with memberships but no home takes its oldest one.
      UPDATE users u SET tenant_id = m.tenant_id, role_id = m.role_id
        FROM (SELECT DISTINCT ON (user_id) user_id, tenant_id, role_id FROM user_tenants ORDER BY user_id, created_at, tenant_id) m
       WHERE u.id = m.user_id AND u.tenant_id IS NULL;
      -- An account created by a Google/Microsoft sign-in never got its membership row.
      INSERT INTO user_tenants (user_id, tenant_id, role_id)
      SELECT u.id, u.tenant_id, u.role_id FROM users u WHERE u.tenant_id IS NOT NULL
      ON CONFLICT (user_id, tenant_id) DO NOTHING;

      -- Split every shared account: it stays the account of its home school, and each
      -- OTHER school gets its own copy (same password to begin with, so nobody is
      -- locked out), with that school's data pointed at the new id. A copy never
      -- carries the platform-owner flag, a pending link or a reset token.
      DO $$
      DECLARE
        cols text;
        m record;
        c record;
        new_id uuid;
      BEGIN
        SELECT string_agg(quote_ident(a.attname), ', ' ORDER BY a.attnum) INTO cols
          FROM pg_attribute a
         WHERE a.attrelid = 'users'::regclass AND a.attnum > 0 AND NOT a.attisdropped AND a.attgenerated = ''
           AND a.attname NOT IN ('id', 'tenant_id', 'role_id', 'created_at', 'sessions_valid_after', 'is_super_admin', 'admin_profile',
                                 'verification_token', 'verification_token_expires_at',
                                 'reset_token', 'reset_token_expires_at', 'reset_requested_at');

        FOR m IN
          SELECT ut.user_id, ut.tenant_id, ut.role_id, ut.created_at, t.schema_name
            FROM user_tenants ut
            JOIN users u ON u.id = ut.user_id
            JOIN tenants t ON t.id = ut.tenant_id
           WHERE ut.tenant_id <> u.tenant_id
           ORDER BY ut.tenant_id, ut.user_id
        LOOP
          new_id := gen_random_uuid();
          EXECUTE format('INSERT INTO users (id, tenant_id, role_id, created_at, sessions_valid_after, %1$s) SELECT $1, $2, $3, $4, now(), %1$s FROM users WHERE id = $5', cols)
            USING new_id, m.tenant_id, m.role_id, m.created_at, m.user_id;
          UPDATE user_tenants SET user_id = new_id WHERE user_id = m.user_id AND tenant_id = m.tenant_id;
          UPDATE push_subscriptions SET user_id = new_id WHERE user_id = m.user_id AND tenant_id = m.tenant_id;
          UPDATE subscription_requests SET requested_by = new_id WHERE requested_by = m.user_id AND tenant_id = m.tenant_id;
          UPDATE ai_usage SET user_id = new_id::text WHERE user_id = m.user_id::text AND tenant_id = m.tenant_id;

          -- The school's own tables, whichever plugin owns them. An id is a random UUID, so
          -- it can only ever mean this person. A per-year table is reached through its parent.
          FOR c IN
            SELECT n.nspname, r.relname, a.attname, a.atttypid::regtype::text AS type
              FROM pg_class r
              JOIN pg_namespace n ON n.oid = r.relnamespace AND n.nspname = m.schema_name
              JOIN pg_attribute a ON a.attrelid = r.oid AND a.attnum > 0 AND NOT a.attisdropped AND a.attgenerated = ''
             WHERE r.relkind IN ('r', 'p')
               AND a.atttypid::regtype::text IN ('uuid', 'text', 'character varying', 'json', 'jsonb', 'uuid[]', 'text[]')
          LOOP
            IF c.type = 'uuid' THEN
              EXECUTE format('UPDATE %I.%I SET %3$I = $1 WHERE %3$I = $2', c.nspname, c.relname, c.attname) USING new_id, m.user_id;
            ELSIF c.type IN ('uuid[]', 'text[]') THEN
              EXECUTE format('UPDATE %I.%I SET %3$I = array_replace(%3$I::text[], $2, $1)::%4$s WHERE $2 = ANY (%3$I::text[])', c.nspname, c.relname, c.attname, c.type)
                USING new_id::text, m.user_id::text;
            ELSE
              EXECUTE format('UPDATE %I.%I SET %3$I = replace(%3$I::text, $2, $1)::%4$s WHERE strpos(%3$I::text, $2) > 0', c.nspname, c.relname, c.attname, c.type)
                USING new_id::text, m.user_id::text;
            END IF;
          END LOOP;
          RAISE NOTICE 'account % has its own account in school % now', m.user_id, m.tenant_id;
        END LOOP;
      END $$;

      -- The same address once per school, and an account in one school only: the
      -- database itself refuses a shared account from now on.
      CREATE UNIQUE INDEX IF NOT EXISTS users_email_tenant_key ON users (email, tenant_id);
      CREATE UNIQUE INDEX IF NOT EXISTS users_google_id_tenant_key ON users (google_id, tenant_id);
      CREATE UNIQUE INDEX IF NOT EXISTS users_microsoft_id_tenant_key ON users (microsoft_id, tenant_id);
      CREATE UNIQUE INDEX IF NOT EXISTS user_tenants_one_school_key ON user_tenants (user_id);`,
  },
  {
    /**
     * Stripe billing ids on the school. Prices live in Stripe, named by env.
     * Idempotent; twin: prisma/control 20261218180000_stripe_billing.
     */
    id: '0063_stripe_billing',
    up: `
      ALTER TABLE tenants ADD COLUMN IF NOT EXISTS stripe_customer_id TEXT;
      ALTER TABLE tenants ADD COLUMN IF NOT EXISTS stripe_subscription_id TEXT;
      ALTER TABLE tenants ADD COLUMN IF NOT EXISTS stripe_price_id TEXT;
      ALTER TABLE tenants ADD COLUMN IF NOT EXISTS stripe_status TEXT;
      ALTER TABLE tenants ADD COLUMN IF NOT EXISTS stripe_interval TEXT;
      ALTER TABLE tenants ADD COLUMN IF NOT EXISTS stripe_cancel_at_period_end BOOLEAN NOT NULL DEFAULT false;
      CREATE UNIQUE INDEX IF NOT EXISTS tenants_stripe_customer_id_key ON tenants (stripe_customer_id);
      CREATE UNIQUE INDEX IF NOT EXISTS tenants_stripe_subscription_id_key ON tenants (stripe_subscription_id);
      CREATE TABLE IF NOT EXISTS stripe_events (
        id TEXT PRIMARY KEY,
        type TEXT NOT NULL,
        status TEXT NOT NULL,
        received_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );`,
  },
  {
    id: '0064_stripe_event_order',
    up: `
      ALTER TABLE tenants ADD COLUMN IF NOT EXISTS stripe_event_created BIGINT;`,
  },
  {
    /**
     * Paid self-service registration. Idempotent; twin:
     * prisma/control 20261220120000_self_registration.
     */
    id: '0065_self_registration',
    up: `
      CREATE TABLE IF NOT EXISTS registrations (
        id UUID PRIMARY KEY,
        status TEXT NOT NULL DEFAULT 'pending_email',
        tenant_code TEXT NOT NULL,
        tenant_name TEXT NOT NULL,
        org_type TEXT,
        country TEXT,
        language TEXT,
        timezone TEXT,
        contact_email TEXT NOT NULL,
        phone TEXT,
        admin_email TEXT NOT NULL,
        admin_full_name TEXT,
        admin_user_id UUID NOT NULL,
        password_hash TEXT,
        tier TEXT NOT NULL,
        billing_interval TEXT NOT NULL,
        price_id TEXT,
        access_token_hash TEXT NOT NULL,
        email_token_hash TEXT,
        email_token_expires_at TIMESTAMPTZ,
        email_verified_at TIMESTAMPTZ,
        terms_accepted_at TIMESTAMPTZ,
        privacy_accepted_at TIMESTAMPTZ,
        stripe_customer_id TEXT,
        stripe_checkout_session_id TEXT,
        stripe_subscription_id TEXT,
        payment_status TEXT,
        paid_at TIMESTAMPTZ,
        attempts INTEGER NOT NULL DEFAULT 0,
        next_attempt_at TIMESTAMPTZ,
        provisioning_started_at TIMESTAMPTZ,
        last_error TEXT,
        flag_reason TEXT,
        tenant_id TEXT,
        welcome_sent_at TIMESTAMPTZ,
        completed_at TIMESTAMPTZ,
        created_ip_hash TEXT,
        expires_at TIMESTAMPTZ NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );

      CREATE UNIQUE INDEX IF NOT EXISTS registrations_email_token_hash_key ON registrations (email_token_hash);
      CREATE UNIQUE INDEX IF NOT EXISTS registrations_access_token_hash_key ON registrations (access_token_hash);
      CREATE UNIQUE INDEX IF NOT EXISTS registrations_stripe_checkout_session_id_key ON registrations (stripe_checkout_session_id);
      CREATE UNIQUE INDEX IF NOT EXISTS registrations_stripe_subscription_id_key ON registrations (stripe_subscription_id);
      CREATE UNIQUE INDEX IF NOT EXISTS registrations_admin_user_id_key ON registrations (admin_user_id);
      CREATE UNIQUE INDEX IF NOT EXISTS registrations_active_code_key ON registrations (tenant_code)
        WHERE (status = ANY (ARRAY['pending_email'::text, 'email_verified'::text, 'checkout_open'::text, 'paid'::text, 'provisioning'::text, 'failed'::text, 'flagged'::text]));
      CREATE INDEX IF NOT EXISTS registrations_status_idx ON registrations (status, created_at DESC);
      CREATE INDEX IF NOT EXISTS registrations_admin_email_idx ON registrations (admin_email);`,
  },
];
