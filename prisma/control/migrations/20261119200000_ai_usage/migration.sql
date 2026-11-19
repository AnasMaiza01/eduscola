-- AI metering: one row per language-model call (metadata only, never prompt or
-- answer text) and an optional per-school monthly cap override.
--
-- Idempotent: the runtime control-plane migration 0055_ai_usage creates the same
-- tables on boot, and the two must run in either order.
CREATE TABLE IF NOT EXISTS "ai_usage" (
    "id" BIGSERIAL NOT NULL,
    "tenant_id" TEXT,
    "user_id" TEXT,
    "feature" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "input_tokens" INTEGER NOT NULL DEFAULT 0,
    "output_tokens" INTEGER NOT NULL DEFAULT 0,
    "cache_read_tokens" INTEGER NOT NULL DEFAULT 0,
    "cache_write_tokens" INTEGER NOT NULL DEFAULT 0,
    "cost_micro_usd" BIGINT NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL,
    "latency_ms" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_usage_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "ai_usage_tenant_created_idx" ON "ai_usage"("tenant_id", "created_at");

CREATE TABLE IF NOT EXISTS "ai_tenant_limits" (
    "tenant_id" TEXT NOT NULL,
    "monthly_cap_micro_usd" BIGINT,
    "import_monthly_cap_micro_usd" BIGINT,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_tenant_limits_pkey" PRIMARY KEY ("tenant_id")
);
