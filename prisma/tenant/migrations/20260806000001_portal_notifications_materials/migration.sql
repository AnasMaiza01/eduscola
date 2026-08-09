-- Portal system gap-fill: in-app notifications + course materials.
-- Idempotent per CLAUDE.md / prisma/README.md — mirrors the runtime plugins'
-- migrations 0001_notification (notifications) / 0001_material (materials),
-- same columns, guarded. The plugin runtime is the source of truth; this twin
-- keeps `prisma migrate diff` honest for tenants provisioned outside the bus.

CREATE TABLE IF NOT EXISTS "notifications__notification" (
    "id"         BIGSERIAL PRIMARY KEY,
    "user_email" TEXT NOT NULL,
    "kind"       TEXT NOT NULL DEFAULT 'announcement',
    "title"      TEXT NOT NULL,
    "message"    TEXT NOT NULL DEFAULT '',
    "link"       TEXT,
    "read_at"    TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "notifications__notification_user_idx"
  ON "notifications__notification" ("user_email", "created_at" DESC);
CREATE INDEX IF NOT EXISTS "notifications__notification_unread_idx"
  ON "notifications__notification" ("user_email") WHERE "read_at" IS NULL;

CREATE TABLE IF NOT EXISTS "materials__material" (
    "id"            BIGSERIAL PRIMARY KEY,
    "course_id"     TEXT NOT NULL,
    "title"         TEXT NOT NULL,
    "description"   TEXT,
    "original_name" TEXT NOT NULL,
    "mime_type"     TEXT,
    "size_bytes"    INTEGER NOT NULL DEFAULT 0,
    "uploaded_by"   TEXT,
    "data"          BYTEA NOT NULL,
    "created_at"    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "materials__material_course_idx"
  ON "materials__material" ("course_id", "created_at" DESC);
