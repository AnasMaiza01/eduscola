-- QA report « Parcours Stages » L12/L13: verified companies and their supervisor contacts, and a log of
-- reads through the unverified fallback. Mirrors plugin migration 0023_company_verification_l12.
-- Idempotent; reversed by down.sql (applied by hand: Prisma never runs a down migration).
ALTER TABLE internships__company
  ADD COLUMN IF NOT EXISTS legal_representative TEXT,
  ADD COLUMN IF NOT EXISTS verified_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS verified_by TEXT;

CREATE TABLE IF NOT EXISTS internships__company_contact (
  id          BIGSERIAL PRIMARY KEY,
  company_id  BIGINT NOT NULL REFERENCES internships__company(id) ON DELETE CASCADE,
  email       TEXT NOT NULL,
  verified_by TEXT,
  verified_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT internships__company_contact_company_id_email_key UNIQUE (company_id, email)
);

CREATE TABLE IF NOT EXISTS internships__company_fallback_access (
  id            BIGSERIAL PRIMARY KEY,
  internship_id BIGINT NOT NULL,
  email         TEXT NOT NULL,
  action        TEXT NOT NULL,
  accessed_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_internships__company_fallback_access_internship
  ON internships__company_fallback_access (internship_id, accessed_at);
