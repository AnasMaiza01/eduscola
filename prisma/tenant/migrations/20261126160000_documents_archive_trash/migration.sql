-- Library trash (feedback #535): a deleted file waits ARCHIVE_TRASH_DAYS, restorable, then is erased.
-- Mirrors documents plugin migration 0015_archive_trash. Idempotent.
ALTER TABLE "documents__archive_file"
  ADD COLUMN IF NOT EXISTS "deleted_at" TIMESTAMPTZ(6),
  ADD COLUMN IF NOT EXISTS "deleted_by" TEXT;
