-- Audience sends: one ordinary message row per recipient, sharing a batch id
-- so the sender's list can collapse them (messages plugin migration
-- 0002_audience).
--
-- Idempotent, because it re-runs on top of tenants the runtime provisioner has
-- already brought up to date — see prisma/README.md.
ALTER TABLE "messages__message"
  ADD COLUMN IF NOT EXISTS "audience_batch_id" TEXT,
  ADD COLUMN IF NOT EXISTS "audience_label"    TEXT;

CREATE INDEX IF NOT EXISTS "messages__message_batch_idx"
  ON "messages__message" ("sender_email", "audience_batch_id");
