-- Drops the five tables of the removed `lms` (Moodle) plugin.
--
-- The plugin is gone (plugins/lms, apps/gateway/src/lms and both dashboard
-- pages were deleted): its only purpose was mapping local users/classes onto a
-- Moodle installation and recording sync state. Nothing in the product reads
-- these tables any more, and no tenant ever ran a configured Moodle
-- (MOODLE_URL/MOODLE_WS_TOKEN were never set in any environment), so every row
-- here is prepared-but-never-synced mapping state.
--
-- Written idempotently (`IF EXISTS`) like every migration in this folder: it
-- replays safely on an already-aligned schema and on a tenant provisioned by
-- the runtime after this point, which never created these tables at all.
--
-- NOTE: `materials__material` (course materials — teacher-uploaded files) is a
-- DIFFERENT plugin and is deliberately untouched. It holds real data.
--
-- No FKs point at these tables, so the drop order is not load-bearing; the
-- children-first order below is kept for readability. Their indexes and unique
-- constraints go with them.

DROP TABLE IF EXISTS "lms__grade_sync";
DROP TABLE IF EXISTS "lms__sync_log";
DROP TABLE IF EXISTS "lms__enrollment_mapping";
DROP TABLE IF EXISTS "lms__course_mapping";
DROP TABLE IF EXISTS "lms__user_mapping";
