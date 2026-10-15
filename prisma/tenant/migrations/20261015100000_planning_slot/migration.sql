-- Feedback #481: the school's named séance time slots. Idempotent — mirrors the
-- planning plugin's runtime migration 0002_planning_slot.
CREATE TABLE IF NOT EXISTS "planning__slot" (
  "id" BIGSERIAL PRIMARY KEY,
  "label" TEXT NOT NULL,
  "day_group" TEXT NOT NULL,
  "start_time" TIME(6) NOT NULL,
  "end_time" TIME(6) NOT NULL,
  "position" INTEGER NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "idx_planning__slot_group" ON "planning__slot" ("day_group", "position");
