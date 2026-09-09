-- A course's "Fichiers" feed gains a second row kind: a text POST (a teacher
-- announcement with no attachment), living beside uploaded files in the same
-- table. `kind` discriminates the row; `data`/`original_name` only apply to
-- kind = 'file', so both are relaxed to nullable rather than adding a second
-- table for what is otherwise identical (course/class scoping, ordering,
-- delete). See materials 0003_material_post.
--
-- Idempotent, because it re-runs on top of tenants the runtime provisioner has
-- already brought up to date — see prisma/README.md.
ALTER TABLE "materials__material"
  ADD COLUMN IF NOT EXISTS "kind" TEXT NOT NULL DEFAULT 'file',
  ADD COLUMN IF NOT EXISTS "content" TEXT;

ALTER TABLE "materials__material" ALTER COLUMN "data" DROP NOT NULL;
ALTER TABLE "materials__material" ALTER COLUMN "original_name" DROP NOT NULL;
