-- Super Admin backoffice (platform-owner control panel) — additive, idempotent.
--
-- Written idempotently: the runtime provisioner (control-plane migration
-- 0022_super_admin_backoffice) may already have applied the same DDL at boot,
-- and `prisma migrate deploy` must land on the identical result.
--
-- Every column defaults so existing rows keep working unchanged:
--   users.is_super_admin defaults false — nobody gains platform access
--   implicitly; the flag is set MANUALLY (DB / bootstrap script), never at
--   registration.
--   is_suspended (users + tenants) defaults false — no one is suspended by the
--   migration, so login/behaviour is unchanged for every existing account.
--
-- super_admin_audit is the CROSS-TENANT audit trail; the per-tenant `audit`
-- plugin lives in t_<tenant> schemas and cannot record platform actions.
-- `detail` is JSONB and must never carry secrets (no password values).
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "is_super_admin" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "is_suspended" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "suspended_at" TIMESTAMPTZ;
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "suspended_reason" TEXT;

ALTER TABLE "tenants" ADD COLUMN IF NOT EXISTS "is_suspended" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "tenants" ADD COLUMN IF NOT EXISTS "suspended_at" TIMESTAMPTZ;
ALTER TABLE "tenants" ADD COLUMN IF NOT EXISTS "suspended_reason" TEXT;
ALTER TABLE "tenants" ADD COLUMN IF NOT EXISTS "subscription_updated_at" TIMESTAMPTZ;
ALTER TABLE "tenants" ADD COLUMN IF NOT EXISTS "subscription_updated_by" UUID;

CREATE TABLE IF NOT EXISTS "super_admin_audit" (
  "id"            BIGSERIAL PRIMARY KEY,
  "actor_user_id" UUID,
  "actor_email"   TEXT,
  "action"        TEXT NOT NULL,
  "target_type"   TEXT,
  "target_id"     TEXT,
  "tenant_id"     TEXT,
  "detail"        JSONB,
  "created_at"    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "super_admin_audit_created_idx"
  ON "super_admin_audit" ("created_at" DESC);
