-- AlterTable
ALTER TABLE "grades__grade" ADD COLUMN IF NOT EXISTS     "category" TEXT NOT NULL DEFAULT 'cc';

-- AlterTable
ALTER TABLE "programs__program" ADD COLUMN IF NOT EXISTS     "grade_formula" TEXT NOT NULL DEFAULT 'CC_40_EX_60';

-- CreateTable
CREATE TABLE IF NOT EXISTS "deliberation__deliberation" (
    "id" BIGSERIAL NOT NULL,
    "class_id" TEXT NOT NULL,
    "data" JSONB NOT NULL,
    "pv_validated" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "deliberation__deliberation_pkey" PRIMARY KEY ("id")
);
