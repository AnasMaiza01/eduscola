-- Timetable generation (Phase 9): rooms gain a kind + activation flag so the
-- generator can match tp_lab/td_room/amphi rooms to course types and never
-- assign an inactive room. Idempotent per CLAUDE.md / prisma/README.md — the
-- runtime provisioner's plugin migration 0006_room_type_active mirrors this.
ALTER TABLE "scheduling__room"
  ADD COLUMN IF NOT EXISTS "is_active" boolean NOT NULL DEFAULT true;
