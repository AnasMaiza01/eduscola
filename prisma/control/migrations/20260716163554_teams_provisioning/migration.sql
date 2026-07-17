-- Microsoft Teams account provisioning columns on users (additive).
-- Written idempotently: the runtime provisioner (control-plane migration
-- 0018_teams_provisioning) may have already applied the same DDL at boot.
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "teams_status" TEXT NOT NULL DEFAULT 'pending';
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "teams_aad_id" TEXT;
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "teams_error" TEXT;
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "teams_provisioned_at" TIMESTAMPTZ;
DO $$ BEGIN
  ALTER TABLE "users" ADD CONSTRAINT "users_teams_status_chk"
    CHECK ("teams_status" IN ('pending','active','failed'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
