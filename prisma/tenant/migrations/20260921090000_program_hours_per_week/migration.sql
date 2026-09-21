-- Feedback #388: the filière's weekly teaching load, set in Académique and
-- inherited by its classes. Idempotent — it re-runs on tenants the runtime
-- provisioner already updated (programs 0007, prisma/README.md).
ALTER TABLE "programs__program" ADD COLUMN IF NOT EXISTS "hours_per_week" DECIMAL;
