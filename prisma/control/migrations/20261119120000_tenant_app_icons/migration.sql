-- Installable app (PWA): the home-screen icons generated from a school's logo.
--
-- Idempotent (IF NOT EXISTS / guarded FK): the runtime control-plane migration
-- 0054_tenant_app_icons creates the same table on boot, and the two must run
-- in either order.
CREATE TABLE IF NOT EXISTS "tenant_app_icons" (
    "tenant_id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "png" BYTEA NOT NULL,
    "source_version" TEXT NOT NULL,
    "generated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tenant_app_icons_pkey" PRIMARY KEY ("tenant_id","kind")
);

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'tenant_app_icons_tenant_id_fkey'
  ) THEN
    ALTER TABLE "tenant_app_icons"
      ADD CONSTRAINT "tenant_app_icons_tenant_id_fkey"
      FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE NO ACTION;
  END IF;
END $$;
