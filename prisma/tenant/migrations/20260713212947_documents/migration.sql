-- CreateTable
CREATE TABLE IF NOT EXISTS "documents__document_type" (
    "id" BIGSERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "requires_signature" BOOLEAN NOT NULL DEFAULT false,
    "pdf_kind" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "documents__document_type_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "documents__document_request" (
    "id" BIGSERIAL NOT NULL,
    "student_id" TEXT NOT NULL,
    "type_id" BIGINT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'requested',
    "notes" TEXT,
    "requires_signature" BOOLEAN NOT NULL DEFAULT false,
    "signed_by" TEXT,
    "signed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "documents__document_request_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "documents__document_type_name_key" ON "documents__document_type"("name");

-- AddForeignKey (skipped when the runtime provisioner already added it)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint c JOIN pg_namespace n ON n.oid = c.connamespace
     WHERE c.conname = 'documents__document_request_type_id_fkey' AND n.nspname = current_schema()
  ) THEN
    ALTER TABLE "documents__document_request" ADD CONSTRAINT "documents__document_request_type_id_fkey" FOREIGN KEY ("type_id") REFERENCES "documents__document_type"("id") ON DELETE CASCADE ON UPDATE NO ACTION;
  END IF;
END $$;
