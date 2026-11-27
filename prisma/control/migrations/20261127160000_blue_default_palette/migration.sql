-- Blue brand identity (new_design, 2026-11-27): the platform default palette moves
-- from the green/teal of 20261120150000_green_default_palette (#078359 / #14B8A6)
-- to the blue of the new EduScola logo (#0A66E0) and its cyan accent (#06B6D4).
--
-- The colours are NOT NULL with a column default, so a school that never chose a
-- colour holds the old default as a value: repoint the defaults and those rows.
-- A school holding any other colour chose it and is left alone.
--
-- Idempotent: the runtime control-plane migration 0059_blue_default_palette runs
-- the same statements on boot, and the two must run in either order.
ALTER TABLE "tenants" ALTER COLUMN "primary_color"   SET DEFAULT '#0A66E0';
ALTER TABLE "tenants" ALTER COLUMN "secondary_color" SET DEFAULT '#06B6D4';
UPDATE "tenants" SET "primary_color"   = '#0A66E0' WHERE upper("primary_color")   = '#078359';
UPDATE "tenants" SET "secondary_color" = '#06B6D4' WHERE upper("secondary_color") = '#14B8A6';
