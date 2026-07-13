-- CreateTable
CREATE TABLE IF NOT EXISTS "lms__user_mapping" (
    "id" BIGSERIAL NOT NULL,
    "local_email" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "moodle_user_id" TEXT,
    "moodle_username" TEXT,
    "sync_status" TEXT NOT NULL DEFAULT 'pending',
    "synced_at" TIMESTAMPTZ(6),
    "error" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "lms__user_mapping_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "lms__user_mapping_local_email_key" ON "lms__user_mapping"("local_email");
