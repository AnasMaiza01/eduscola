-- School file archive (Import → Archive tab). Mirrors documents plugin migration
-- 0014_archive_file. Idempotent.
CREATE TABLE IF NOT EXISTS "documents__archive_file" (
    "id" BIGSERIAL NOT NULL,
    "original_name" TEXT NOT NULL,
    "mime_type" TEXT,
    "size_bytes" BIGINT NOT NULL,
    "note" TEXT,
    "data" BYTEA NOT NULL,
    "complete" BOOLEAN NOT NULL DEFAULT false,
    "uploaded_by" TEXT,
    "uploaded_by_user_id" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completed_at" TIMESTAMPTZ(6),
    CONSTRAINT "documents__archive_file_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "idx_documents__archive_file_complete"
    ON "documents__archive_file" ("complete", "created_at" DESC);
