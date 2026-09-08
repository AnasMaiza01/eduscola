-- Student profile photos: the list-size copy beside the existing `photo`
-- column (students plugin migration 0016_student_photo_thumb).
--
-- Idempotent, because it re-runs on top of tenants the runtime provisioner
-- has already brought up to date — see prisma/README.md.
ALTER TABLE "students__student" ADD COLUMN IF NOT EXISTS "photo_thumb" TEXT;
