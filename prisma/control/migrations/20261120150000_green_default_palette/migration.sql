-- Green brand identity: the platform default palette moves from indigo/cyan
-- (#4F46E5 / #06B6D4) to the green of the EduScola logo (#078359 / #14B8A6).
--
-- The colours are NOT NULL with a column default, so a school that never chose a
-- colour holds the old default as a value: repoint the defaults and those rows.
-- A school holding any other colour chose it and is left alone.
--
-- Idempotent: the runtime control-plane migration 0056_green_default_palette runs
-- the same statements on boot, and the two must run in either order.
ALTER TABLE "tenants" ALTER COLUMN "primary_color"   SET DEFAULT '#078359';
ALTER TABLE "tenants" ALTER COLUMN "secondary_color" SET DEFAULT '#14B8A6';
UPDATE "tenants" SET "primary_color"   = '#078359' WHERE upper("primary_color")   = '#4F46E5';
UPDATE "tenants" SET "secondary_color" = '#14B8A6' WHERE upper("secondary_color") = '#06B6D4';
