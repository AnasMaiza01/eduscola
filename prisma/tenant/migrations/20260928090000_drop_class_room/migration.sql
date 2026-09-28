-- A class group has no room of its own (classes plugin 0009_drop_class_room,
-- feedback #432): the room belongs to a séance or an exam. Idempotent — the
-- runtime provisioner may already have dropped it (prisma/README.md).
ALTER TABLE "classes__class" DROP COLUMN IF EXISTS "room";
