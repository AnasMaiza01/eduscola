-- Facts of a notification (names, dates, amounts), so a client can word it in the reader's language.
-- Mirrors the notifications plugin migration 0002_notification_data. Idempotent.

ALTER TABLE notifications__notification ADD COLUMN IF NOT EXISTS data JSONB;
