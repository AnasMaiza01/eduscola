-- AlterTable
ALTER TABLE "scheduling__timetable_slot" ADD COLUMN IF NOT EXISTS     "week_parity" TEXT NOT NULL DEFAULT 'all';
