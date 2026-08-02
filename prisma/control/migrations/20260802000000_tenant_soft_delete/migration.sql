-- Tenant soft-delete (backoffice "Delete organization") with a 15-day undo
-- window. All three columns are nullable with no default, so existing rows are
-- untouched and the tenant is only "deleted" once an operator marks it.
--
--   deleted_at        — when the tenant was soft-deleted (NULL = live).
--   delete_expires_at — deleted_at + 15 days; after this instant the daily
--                       purge job drops the tenant's schema and its row
--                       irreversibly (see ProvisioningService).
--   deleted_by        — the acting super admin (users.id), so the purge's
--                       audit entry can say WHO deleted the organization.
--
-- Index on delete_expires_at so the daily "who is due for purging?" scan is an
-- index seek rather than a seq scan.
--
-- Written idempotently (IF NOT EXISTS) because the runtime control-plane
-- migration 0035 applies the same changes on boot, and the two must be able to
-- run in either order against the same database.
ALTER TABLE "tenants" ADD COLUMN IF NOT EXISTS "deleted_at" TIMESTAMPTZ(6);
ALTER TABLE "tenants" ADD COLUMN IF NOT EXISTS "delete_expires_at" TIMESTAMPTZ(6);
ALTER TABLE "tenants" ADD COLUMN IF NOT EXISTS "deleted_by" UUID;
CREATE INDEX IF NOT EXISTS "tenants_delete_expires_idx" ON "tenants" ("delete_expires_at");
