-- Stages module: companies, offers, applications + structured professional
-- supervisor on internships. Idempotent per CLAUDE.md / prisma/README.md —
-- mirrors the internships plugin's own runtime migrations
-- 0004_companies/0005_offers/0006_internship_links/0007_applications.

CREATE TABLE IF NOT EXISTS "internships__company" (
  "id"             BIGSERIAL PRIMARY KEY,
  "name"           TEXT NOT NULL,
  "address"        TEXT,
  "phone"          TEXT,
  "email"          TEXT,
  "website"        TEXT,
  "contact_person" TEXT,
  "sector"         TEXT,
  "deleted_at"     TIMESTAMPTZ,
  "created_at"     TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updated_at"     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS "internships__offer" (
  "id"           BIGSERIAL PRIMARY KEY,
  "company_id"   BIGINT NOT NULL REFERENCES "internships__company"("id") ON DELETE CASCADE,
  "title"        TEXT NOT NULL,
  "description"  TEXT,
  "duration"     TEXT,
  "location"     TEXT,
  "skills"       TEXT,
  "positions"    INTEGER NOT NULL DEFAULT 1,
  "deadline"     DATE,
  "status"       TEXT NOT NULL DEFAULT 'draft',
  "deleted_at"   TIMESTAMPTZ,
  "created_at"   TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updated_at"   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "idx_internships__offer_company" ON "internships__offer" ("company_id");

ALTER TABLE "internships__internship"
  ADD COLUMN IF NOT EXISTS "professional_supervisor_name"  TEXT,
  ADD COLUMN IF NOT EXISTS "professional_supervisor_email" TEXT,
  ADD COLUMN IF NOT EXISTS "professional_supervisor_phone" TEXT,
  ADD COLUMN IF NOT EXISTS "supervisors_validated" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "company_id" BIGINT REFERENCES "internships__company"("id"),
  ADD COLUMN IF NOT EXISTS "offer_id" BIGINT REFERENCES "internships__offer"("id");

CREATE TABLE IF NOT EXISTS "internships__application" (
  "id"            BIGSERIAL PRIMARY KEY,
  "student_id"    TEXT NOT NULL,
  "offer_id"      BIGINT NOT NULL REFERENCES "internships__offer"("id") ON DELETE CASCADE,
  "cv_filename"   TEXT,
  "cv_file_size"  INTEGER,
  "cv_payload"    BYTEA,
  "motivation"    TEXT,
  "status"        TEXT NOT NULL DEFAULT 'submitted',
  "internship_id" BIGINT REFERENCES "internships__internship"("id"),
  "applied_at"    TIMESTAMPTZ NOT NULL DEFAULT now(),
  "created_at"    TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updated_at"    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE ("student_id", "offer_id")
);
