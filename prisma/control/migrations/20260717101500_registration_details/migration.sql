-- Enhanced registration (3-step signup wizard) — additive.
-- Written idempotently: the runtime provisioner (control-plane migration
-- 0020_registration_details) may have already applied the same DDL at boot.
--
-- All columns are nullable with no default. The pre-wizard payload
-- ({email,password,tenantName,tenantCode}) must keep registering unchanged, and
-- existing rows must not be back-filled with invented answers — a NULL country
-- means "never asked", which is the truth.
--
-- Consent is a TIMESTAMPTZ, not a boolean: `true` cannot answer "when did they
-- accept?", which is the only question anyone actually asks of a consent record.
--
-- No role column: registering creates an organization, so its creator is always
-- its Admin (users.role_id, assigned by the provisioner).
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "phone" TEXT;
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "terms_accepted_at" TIMESTAMPTZ;
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "privacy_accepted_at" TIMESTAMPTZ;
ALTER TABLE "tenants" ADD COLUMN IF NOT EXISTS "org_type" TEXT;
ALTER TABLE "tenants" ADD COLUMN IF NOT EXISTS "country" TEXT;
ALTER TABLE "tenants" ADD COLUMN IF NOT EXISTS "language" TEXT;
ALTER TABLE "tenants" ADD COLUMN IF NOT EXISTS "contact_person" TEXT;
DO $$ BEGIN
  ALTER TABLE "tenants" ADD CONSTRAINT "tenants_org_type_chk"
    CHECK ("org_type" IS NULL OR "org_type" IN ('university','faculty','school','training_center','other'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "tenants" ADD CONSTRAINT "tenants_language_chk"
    CHECK ("language" IS NULL OR "language" IN ('en','fr','ar'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "tenants" ADD CONSTRAINT "tenants_country_chk"
    CHECK ("country" IS NULL OR "country" ~ '^[A-Z]{2}$');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
