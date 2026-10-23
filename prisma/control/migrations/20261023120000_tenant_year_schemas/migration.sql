-- One Postgres schema per (tenant, academic year) for the PER-YEAR tables
-- (docs/architecture/year-schemas.md). The authority for which year schemas exist.
--
-- Idempotent (IF NOT EXISTS / guarded FK): the runtime control-plane migration
-- 0050_tenant_year_schemas creates the same table on boot, and the two must run
-- in either order.
CREATE TABLE IF NOT EXISTS "tenant_year_schemas" (
    "tenant_id" TEXT NOT NULL,
    "academic_year_id" TEXT NOT NULL,
    "schema_name" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'active',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tenant_year_schemas_pkey" PRIMARY KEY ("tenant_id","academic_year_id")
);

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'tenant_year_schemas_tenant_id_fkey'
  ) THEN
    ALTER TABLE "tenant_year_schemas"
      ADD CONSTRAINT "tenant_year_schemas_tenant_id_fkey"
      FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE NO ACTION;
  END IF;
END $$;
