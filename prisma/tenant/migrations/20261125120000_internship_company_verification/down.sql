-- Reverses migration.sql (run by hand per tenant schema, then delete this migration's row from
-- _prisma_migrations). Drops the verification data: company supervisors fall back to read-only
-- access on every file until the code that reads these tables is reverted too.
DROP TABLE IF EXISTS internships__company_fallback_access;
DROP TABLE IF EXISTS internships__company_contact;
ALTER TABLE internships__company
  DROP COLUMN IF EXISTS legal_representative,
  DROP COLUMN IF EXISTS verified_at,
  DROP COLUMN IF EXISTS verified_by;
