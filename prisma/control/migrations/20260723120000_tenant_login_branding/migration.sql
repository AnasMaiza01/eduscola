-- Per-tenant sign-in branding: palette + sign-in background image.
--
-- Written idempotently (IF NOT EXISTS) because the runtime control-plane
-- migration 0029_tenant_login_branding applies the same change on boot, and the
-- two must be able to run in either order against the same database.
--
-- The colour defaults are EXACTLY tailwind indigo-600 / cyan-500 — the values
-- the app already renders with — so backfilling every existing tenant is
-- visually a no-op.
ALTER TABLE "tenants" ADD COLUMN IF NOT EXISTS "primary_color"    TEXT NOT NULL DEFAULT '#4F46E5';
ALTER TABLE "tenants" ADD COLUMN IF NOT EXISTS "secondary_color"  TEXT NOT NULL DEFAULT '#06B6D4';
ALTER TABLE "tenants" ADD COLUMN IF NOT EXISTS "login_background" TEXT;
