-- Feedback #501: Règlement — Encaissement ('in') or Décaissement ('out', a refund).
-- Idempotent — mirrors the payments plugin's runtime migration 0015_direction.
ALTER TABLE "payments__payment" ADD COLUMN IF NOT EXISTS "direction" TEXT NOT NULL DEFAULT 'in';
