-- Recreate users_verification_token_key in its PLAIN unique form (matching the
-- schema's @unique). Databases provisioned before the 0015 fix carry an older
-- PARTIAL index (WHERE verification_token IS NOT NULL) that drift-checks flag.
-- Idempotent: no-op where the index is already plain.
DO $$ BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_indexes
     WHERE schemaname = current_schema() AND tablename = 'users'
       AND indexname = 'users_verification_token_key'
       AND indexdef LIKE '%WHERE%'
  ) THEN
    DROP INDEX "users_verification_token_key";
  END IF;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS "users_verification_token_key" ON "users" ("verification_token");
