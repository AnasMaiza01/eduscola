-- Predefined tenant themes (Phase 24): one nullable column holds the selected
-- theme id. NULL = the default theme (the tenant's own branding colours). The
-- catalogue, the tier gate and the id->colours resolution live in code
-- (packages/contracts/src/theme.ts), so new themes need no migration.
--
-- Written idempotently (IF NOT EXISTS) because the runtime control-plane
-- migration 0030_tenant_theme applies the same change on boot, and the two must
-- be able to run in either order against the same database.
ALTER TABLE "tenants" ADD COLUMN IF NOT EXISTS "theme" TEXT;
