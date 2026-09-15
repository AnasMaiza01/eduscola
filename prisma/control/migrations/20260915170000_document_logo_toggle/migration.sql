-- Whether a tenant's generated documents (built-in PDFKit layout and, at
-- render time, a school's own uploaded .docx/.pdf template) carry the tenant
-- logo. Default true; an Admin turns it off from Branding.
--
-- Written idempotently (IF NOT EXISTS) because the runtime control-plane
-- migration 0047_document_logo_toggle applies the same change on boot, and the
-- two must be able to run in either order against the same database.
ALTER TABLE "tenants" ADD COLUMN IF NOT EXISTS "show_logo_on_documents" BOOLEAN NOT NULL DEFAULT true;
