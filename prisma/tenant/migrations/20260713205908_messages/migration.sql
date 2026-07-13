-- CreateTable
-- IF NOT EXISTS: the runtime plugin-manifest migration may already have created
-- this table on tenants provisioned/updated before this Prisma migration ran
-- (see prisma/README.md "Coexistence with the runtime provisioner").
CREATE TABLE IF NOT EXISTS "messages__message" (
    "id" BIGSERIAL NOT NULL,
    "sender_email" TEXT NOT NULL,
    "sender_name" TEXT,
    "recipient_email" TEXT NOT NULL,
    "recipient_name" TEXT,
    "subject" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "parent_message_id" BIGINT,
    "attachments" JSONB NOT NULL DEFAULT '[]',
    "is_read" BOOLEAN NOT NULL DEFAULT false,
    "recipient_starred" BOOLEAN NOT NULL DEFAULT false,
    "recipient_archived" BOOLEAN NOT NULL DEFAULT false,
    "recipient_deleted" BOOLEAN NOT NULL DEFAULT false,
    "sender_starred" BOOLEAN NOT NULL DEFAULT false,
    "sender_archived" BOOLEAN NOT NULL DEFAULT false,
    "sender_deleted" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "messages__message_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "messages__message_recipient_idx" ON "messages__message"("recipient_email");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "messages__message_sender_idx" ON "messages__message"("sender_email");

-- AddForeignKey (skipped when the runtime provisioner already added it)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint c
      JOIN pg_namespace n ON n.oid = c.connamespace
     WHERE c.conname = 'messages__message_parent_message_id_fkey'
       AND n.nspname = current_schema()
  ) THEN
    ALTER TABLE "messages__message" ADD CONSTRAINT "messages__message_parent_message_id_fkey"
      FOREIGN KEY ("parent_message_id") REFERENCES "messages__message"("id") ON DELETE SET NULL ON UPDATE NO ACTION;
  END IF;
END $$;
