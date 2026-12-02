-- Feedback #718: the internship companies directory. Shared by every academic year
-- (packages/contracts/src/table-placement.ts). New names: the old module's internships__company
-- was dropped on 2026-11-30 and is never reused. internships__company_dir_stage ties a (per-year)
-- internship to its company by id, with no FK to the internship.
-- Mirrors the internships plugin migration v3_0003_company_directory. Idempotent.

CREATE TABLE IF NOT EXISTS internships__company_dir (
  id         BIGSERIAL PRIMARY KEY,
  name       TEXT NOT NULL,
  name_key   TEXT NOT NULL,
  alias_keys TEXT[] NOT NULL DEFAULT '{}',
  city       TEXT,
  sector     TEXT,
  address    TEXT,
  website    TEXT,
  phone      TEXT,
  email      TEXT,
  notes      TEXT,
  reviewed   BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS internships__company_dir_name_key_key ON internships__company_dir (name_key);

CREATE TABLE IF NOT EXISTS internships__company_dir_contact (
  id         BIGSERIAL PRIMARY KEY,
  company_id BIGINT NOT NULL,
  name       TEXT NOT NULL,
  email      TEXT NOT NULL,
  phone      TEXT,
  job_title  TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS internships__company_dir_contact_company_id_email_key ON internships__company_dir_contact (company_id, email);

CREATE TABLE IF NOT EXISTS internships__company_dir_stage (
  stage_id   BIGINT PRIMARY KEY,
  company_id BIGINT NOT NULL,
  matched_by TEXT NOT NULL DEFAULT 'new',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS internships__company_dir_stage_company_id_idx ON internships__company_dir_stage (company_id);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'internships__company_dir_contact_company_id_fkey' AND connamespace = current_schema()::regnamespace) THEN
    ALTER TABLE internships__company_dir_contact ADD CONSTRAINT internships__company_dir_contact_company_id_fkey
      FOREIGN KEY (company_id) REFERENCES internships__company_dir (id) ON DELETE CASCADE ON UPDATE NO ACTION;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'internships__company_dir_stage_company_id_fkey' AND connamespace = current_schema()::regnamespace) THEN
    ALTER TABLE internships__company_dir_stage ADD CONSTRAINT internships__company_dir_stage_company_id_fkey
      FOREIGN KEY (company_id) REFERENCES internships__company_dir (id) ON DELETE CASCADE ON UPDATE NO ACTION;
  END IF;
END $$;
