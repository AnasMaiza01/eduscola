-- Feedback #668: a daily journal entry no longer locks 48 h after it was written; it locks only
-- when an Admin locks it. Mirrors plugin migration 0024_journal_admin_lock_668. Idempotent.
ALTER TABLE internships__logbook_entry
  ADD COLUMN IF NOT EXISTS locked_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS locked_by TEXT;
