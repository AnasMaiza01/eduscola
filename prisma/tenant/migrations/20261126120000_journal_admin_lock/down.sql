-- Reverses 20261126120000_journal_admin_lock (applied by hand: Prisma never runs a down migration).
ALTER TABLE internships__logbook_entry
  DROP COLUMN IF EXISTS locked_at,
  DROP COLUMN IF EXISTS locked_by;
