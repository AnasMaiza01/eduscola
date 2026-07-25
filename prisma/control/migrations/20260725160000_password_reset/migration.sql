-- Self-service password reset (cahier des charges §8 "Mot de passe oublié").
--
-- Separate from `verification_token` on purpose: reusing that column would make
-- an account-activation link and a password-reset link the same credential.
-- The token is stored SHA-256 hashed — it is a temporary credential, so a
-- leaked snapshot of this column must not hand over live account takeovers.
--
-- Written idempotently (IF NOT EXISTS) because the runtime control-plane
-- migration 0032_password_reset applies the same change on boot, and the two
-- must be able to run in either order against the same database.
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "reset_token"            TEXT;
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "reset_token_expires_at" TIMESTAMPTZ(6);
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "reset_requested_at"     TIMESTAMPTZ(6);

-- Postgres treats NULLs as distinct in a unique index, so this permits any
-- number of users with no pending reset while keeping tokens unique.
CREATE UNIQUE INDEX IF NOT EXISTS "users_reset_token_key" ON "users" ("reset_token");
