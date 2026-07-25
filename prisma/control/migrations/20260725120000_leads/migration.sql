-- Commercial leads captured by the PLATFORM's marketing site (contact form and
-- demo request). Control plane, not a tenant schema: a prospect writing to
-- Neivos belongs to no tenant, which is exactly why the previous tenant-scoped
-- contact endpoint answered 400 and lost every submission.
--
-- `details` JSONB holds the demo-qualification answers so the table does not
-- grow a dozen columns that are null on every contact-form row.
-- `name` and `phone` are PII, written through encryptField() by ControlPlaneRepo
-- like users.full_name — TEXT, wide enough for the `enc:v1:` envelope.
--
-- Written idempotently (IF NOT EXISTS) because the runtime control-plane
-- migration 0031_leads applies the same change on boot, and the two must be
-- able to run in either order against the same database.
CREATE TABLE IF NOT EXISTS "leads" (
    "id"           BIGSERIAL    NOT NULL,
    "kind"         TEXT         NOT NULL DEFAULT 'contact',
    "name"         TEXT         NOT NULL,
    "email"        TEXT         NOT NULL,
    "phone"        TEXT,
    "organization" TEXT,
    "job_title"    TEXT,
    "country"      TEXT,
    "message"      TEXT,
    "details"      JSONB        NOT NULL DEFAULT '{}',
    "utm_source"   TEXT,
    "utm_medium"   TEXT,
    "utm_campaign" TEXT,
    "utm_term"     TEXT,
    "utm_content"  TEXT,
    "page_url"     TEXT,
    "status"       TEXT         NOT NULL DEFAULT 'new',
    "notes"        TEXT,
    "consent_at"   TIMESTAMPTZ(6),
    "created_at"   TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at"   TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "leads_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "leads_created_idx" ON "leads" ("created_at" DESC);
CREATE INDEX IF NOT EXISTS "leads_status_idx"  ON "leads" ("status");
