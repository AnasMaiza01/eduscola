-- Feedback #490: an installment plan becomes a per-student payment sheet.
-- Idempotent — mirrors the cash plugin's runtime migration 0002_plan_student_sheet.
ALTER TABLE "cash__installment_plan" ADD COLUMN IF NOT EXISTS "student_id" TEXT;
ALTER TABLE "cash__installment_plan" ADD COLUMN IF NOT EXISTS "enrolment_fee_id" TEXT;
ALTER TABLE "cash__installment_plan" ADD COLUMN IF NOT EXISTS "enrolment_amount" NUMERIC;
ALTER TABLE "cash__installment_plan" ADD COLUMN IF NOT EXISTS "tuition_fee_id" TEXT;
ALTER TABLE "cash__installment_plan" ADD COLUMN IF NOT EXISTS "tuition_amount" NUMERIC;
ALTER TABLE "cash__installment_plan" ADD COLUMN IF NOT EXISTS "scholarship_percent" NUMERIC;
