-- Feedback #498: a payment can be taken in DT (TND), Euro or Dollar. `amount` stays the DT value.
-- Idempotent — mirrors the payments plugin's runtime migration 0016_currency.
ALTER TABLE "payments__payment" ADD COLUMN IF NOT EXISTS "currency" TEXT NOT NULL DEFAULT 'TND';
ALTER TABLE "payments__payment" ADD COLUMN IF NOT EXISTS "original_amount" NUMERIC;
ALTER TABLE "payments__payment" ADD COLUMN IF NOT EXISTS "exchange_rate" NUMERIC;
