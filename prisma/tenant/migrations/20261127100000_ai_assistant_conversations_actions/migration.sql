-- Operational assistant: conversations, messages and prepared (approval-gated)
-- actions. Mirrors ai-assistant plugin migration 0001_conversations_actions.
-- Idempotent.
CREATE TABLE IF NOT EXISTS "ai_assistant__conversation" (
    "id" BIGSERIAL NOT NULL,
    "user_id" TEXT NOT NULL,
    "title" TEXT NOT NULL DEFAULT '',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ai_assistant__conversation_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "ai_assistant__conversation_user_idx"
    ON "ai_assistant__conversation" ("user_id", "updated_at" DESC);

CREATE TABLE IF NOT EXISTS "ai_assistant__message" (
    "id" BIGSERIAL NOT NULL,
    "conversation_id" BIGINT NOT NULL,
    "role" TEXT NOT NULL,
    "content" TEXT NOT NULL DEFAULT '',
    "tools" JSONB NOT NULL DEFAULT '[]',
    "action_ids" JSONB NOT NULL DEFAULT '[]',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ai_assistant__message_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "ai_assistant__message_conversation_idx"
    ON "ai_assistant__message" ("conversation_id", "id");

CREATE TABLE IF NOT EXISTS "ai_assistant__action" (
    "id" BIGSERIAL NOT NULL,
    "user_id" TEXT NOT NULL,
    "conversation_id" BIGINT,
    "tool" TEXT NOT NULL,
    "risk" TEXT NOT NULL,
    "title" TEXT NOT NULL DEFAULT '',
    "title_fr" TEXT NOT NULL DEFAULT '',
    "summary" TEXT NOT NULL DEFAULT '',
    "args" TEXT NOT NULL,
    "args_hash" TEXT NOT NULL,
    "changes" TEXT NOT NULL DEFAULT '[]',
    "data_version" TEXT NOT NULL DEFAULT '',
    "confirmation_code" TEXT,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "error" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "decided_at" TIMESTAMPTZ(6),
    CONSTRAINT "ai_assistant__action_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "ai_assistant__action_user_idx"
    ON "ai_assistant__action" ("user_id", "status", "created_at" DESC);
CREATE INDEX IF NOT EXISTS "ai_assistant__action_conversation_idx"
    ON "ai_assistant__action" ("conversation_id");

-- Plugin migration 0002_action_title_fr (a schema created before the column existed).
ALTER TABLE "ai_assistant__action" ADD COLUMN IF NOT EXISTS "title_fr" TEXT NOT NULL DEFAULT '';
