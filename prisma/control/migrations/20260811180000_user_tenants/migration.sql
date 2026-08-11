-- School memberships: one account may belong to SEVERAL tenants.
--
-- Identity was already global (users.email is UNIQUE) but membership was
-- singular (users.tenant_id), so the same human could not own a second school
-- or be enrolled in one. This table makes MEMBERSHIP a set while leaving
-- IDENTITY single, which is what keeps SSO (users.google_id/microsoft_id are
-- UNIQUE), Teams/AAD provisioning, password reset and email verification
-- working unchanged: they all key off one account per person.
--
-- users.tenant_id + users.role_id are KEPT as the account's HOME school — the
-- one an apex login lands on, and the value every pre-existing reader still
-- sees. The backfill makes the home school a membership too, so `user_tenants`
-- is the complete member list for tenants created before this migration as
-- well as after it.
--
-- role_id is per (user, tenant) because roles are already per-tenant: the same
-- person can be Admin of one school and Teacher at another. ON DELETE SET NULL
-- mirrors users_role_id_fkey — deleting a role leaves the person a member with
-- no role rather than removing them from the school.
--
-- Written idempotently (IF NOT EXISTS / ON CONFLICT) because the runtime
-- control-plane migration 0036_user_tenants applies the same changes on boot,
-- and the two must be able to run in either order against the same database.
CREATE TABLE IF NOT EXISTS "user_tenants" (
    "user_id"    UUID        NOT NULL,
    "tenant_id"  TEXT        NOT NULL,
    "role_id"    UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),

    CONSTRAINT "user_tenants_pkey" PRIMARY KEY ("user_id","tenant_id")
);

CREATE INDEX IF NOT EXISTS "user_tenants_tenant_idx" ON "user_tenants" ("tenant_id");

-- Guarded FKs: adding a constraint has no IF NOT EXISTS, so re-running would
-- fail once the runtime migration already created them.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_tenants_user_id_fkey') THEN
    ALTER TABLE "user_tenants" ADD CONSTRAINT "user_tenants_user_id_fkey"
      FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_tenants_tenant_id_fkey') THEN
    ALTER TABLE "user_tenants" ADD CONSTRAINT "user_tenants_tenant_id_fkey"
      FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE NO ACTION;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_tenants_role_id_fkey') THEN
    ALTER TABLE "user_tenants" ADD CONSTRAINT "user_tenants_role_id_fkey"
      FOREIGN KEY ("role_id") REFERENCES "roles"("id") ON DELETE SET NULL ON UPDATE NO ACTION;
  END IF;
END $$;

-- Backfill: every existing account becomes a member of its own tenant, with the
-- role it already had.
INSERT INTO "user_tenants" ("user_id", "tenant_id", "role_id")
SELECT u."id", u."tenant_id", u."role_id"
  FROM "users" u
 WHERE u."tenant_id" IS NOT NULL
ON CONFLICT ("user_id", "tenant_id") DO NOTHING;
