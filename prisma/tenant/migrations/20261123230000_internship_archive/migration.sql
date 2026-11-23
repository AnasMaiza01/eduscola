-- Internship archive flag (feedback #509): the office can archive any file, in any status, and
-- restore it. Mirrors plugin migration 0017_internship_archive (idempotent) so it coexists with
-- the runtime provisioner.
ALTER TABLE internships__internship
  ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS archived_by TEXT;
