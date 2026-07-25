-- Editorial administration of the platform's own site (CDC §10), the seven
-- platform administration profiles (§9), and first-party site analytics (§16).
--
-- One cms_documents table with a `kind` rather than six tables: every content
-- type §10 lists needs identical machinery (draft/publish, revisions, locales,
-- SEO, attribution). Identity is (kind, slug, locale) because §12 requires each
-- language to carry its own content AND its own SEO metadata.
--
-- cms_revisions is append-only and stores the full payload, not a diff, so a
-- version can be restored without replaying history.
--
-- site_events has NO ip column by design: a visit is identified by a random
-- per-visit id from sessionStorage, and country comes from the browser locale.
--
-- Written idempotently (IF NOT EXISTS) because the runtime control-plane
-- migrations 0033/0034 apply the same changes on boot, and the two must be able
-- to run in either order against the same database.
CREATE TABLE IF NOT EXISTS "cms_documents" (
    "id"           BIGSERIAL      NOT NULL,
    "kind"         TEXT           NOT NULL,
    "slug"         TEXT           NOT NULL,
    "locale"       TEXT           NOT NULL DEFAULT 'fr',
    "title"        TEXT           NOT NULL,
    "data"         JSONB          NOT NULL DEFAULT '{}',
    "seo"          JSONB          NOT NULL DEFAULT '{}',
    "status"       TEXT           NOT NULL DEFAULT 'draft',
    "position"     INTEGER        NOT NULL DEFAULT 0,
    "version"      INTEGER        NOT NULL DEFAULT 1,
    "published_at" TIMESTAMPTZ(6),
    "updated_by"   TEXT,
    "created_at"   TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at"   TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "cms_documents_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "cms_documents_identity_idx" ON "cms_documents" ("kind", "slug", "locale");
CREATE INDEX IF NOT EXISTS "cms_documents_kind_idx" ON "cms_documents" ("kind", "locale", "status");

CREATE TABLE IF NOT EXISTS "cms_revisions" (
    "id"           BIGSERIAL      NOT NULL,
    "document_id"  BIGINT         NOT NULL,
    "version"      INTEGER        NOT NULL,
    "title"        TEXT           NOT NULL,
    "data"         JSONB          NOT NULL DEFAULT '{}',
    "seo"          JSONB          NOT NULL DEFAULT '{}',
    "status"       TEXT           NOT NULL,
    "note"         TEXT,
    "author_email" TEXT,
    "created_at"   TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "cms_revisions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "cms_revisions_document_id_fkey" FOREIGN KEY ("document_id") REFERENCES "cms_documents"("id") ON DELETE CASCADE ON UPDATE NO ACTION
);
CREATE INDEX IF NOT EXISTS "cms_revisions_doc_idx" ON "cms_revisions" ("document_id", "version" DESC);

CREATE TABLE IF NOT EXISTS "cms_media" (
    "id"          BIGSERIAL      NOT NULL,
    "filename"    TEXT           NOT NULL,
    "mime_type"   TEXT           NOT NULL,
    "data_uri"    TEXT           NOT NULL,
    "alt"         TEXT           NOT NULL,
    "size_bytes"  INTEGER        NOT NULL DEFAULT 0,
    "uploaded_by" TEXT,
    "created_at"  TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "cms_media_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "cms_media_created_idx" ON "cms_media" ("created_at" DESC);

ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "admin_profile" TEXT;

CREATE TABLE IF NOT EXISTS "site_events" (
    "id"           BIGSERIAL      NOT NULL,
    "event"        TEXT           NOT NULL,
    "path"         TEXT,
    "referrer"     TEXT,
    "utm_source"   TEXT,
    "utm_medium"   TEXT,
    "utm_campaign" TEXT,
    "language"     TEXT,
    "country"      TEXT,
    "visit_id"     TEXT,
    "meta"         JSONB          NOT NULL DEFAULT '{}',
    "created_at"   TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "site_events_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "site_events_created_idx" ON "site_events" ("created_at" DESC);
CREATE INDEX IF NOT EXISTS "site_events_event_idx"   ON "site_events" ("event", "created_at" DESC);
CREATE INDEX IF NOT EXISTS "site_events_visit_idx"   ON "site_events" ("visit_id");
