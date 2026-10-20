-- How grade lists order and write student names (feedback #551): 'last' = by last name,
-- "Nom Prénom" (default); 'first' = by first name. An Admin picks it in Settings.
--
-- Idempotent (IF NOT EXISTS): the runtime control-plane migration 0049_student_name_order
-- applies the same change on boot, and the two must run in either order.
ALTER TABLE "tenants" ADD COLUMN IF NOT EXISTS "student_name_order" TEXT NOT NULL DEFAULT 'last';
