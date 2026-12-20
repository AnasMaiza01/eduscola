-- Paid self-service registration: one row per signup, before and after its school exists.
-- Secrets are stored as SHA-256 digests only. The password is an Argon2id hash,
-- cleared once the account exists. Idempotent. Twin: runtime 0065_self_registration.

CREATE TABLE IF NOT EXISTS registrations (
  id UUID PRIMARY KEY,
  status TEXT NOT NULL DEFAULT 'pending_email',
  tenant_code TEXT NOT NULL,
  tenant_name TEXT NOT NULL,
  org_type TEXT,
  country TEXT,
  language TEXT,
  timezone TEXT,
  contact_email TEXT NOT NULL,
  phone TEXT,
  admin_email TEXT NOT NULL,
  admin_full_name TEXT,
  admin_user_id UUID NOT NULL,
  password_hash TEXT,
  tier TEXT NOT NULL,
  billing_interval TEXT NOT NULL,
  price_id TEXT,
  access_token_hash TEXT NOT NULL,
  email_token_hash TEXT,
  email_token_expires_at TIMESTAMPTZ,
  email_verified_at TIMESTAMPTZ,
  terms_accepted_at TIMESTAMPTZ,
  privacy_accepted_at TIMESTAMPTZ,
  stripe_customer_id TEXT,
  stripe_checkout_session_id TEXT,
  stripe_subscription_id TEXT,
  payment_status TEXT,
  paid_at TIMESTAMPTZ,
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at TIMESTAMPTZ,
  provisioning_started_at TIMESTAMPTZ,
  last_error TEXT,
  flag_reason TEXT,
  tenant_id TEXT,
  welcome_sent_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  created_ip_hash TEXT,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS registrations_email_token_hash_key ON registrations (email_token_hash);
CREATE UNIQUE INDEX IF NOT EXISTS registrations_access_token_hash_key ON registrations (access_token_hash);
CREATE UNIQUE INDEX IF NOT EXISTS registrations_stripe_checkout_session_id_key ON registrations (stripe_checkout_session_id);
CREATE UNIQUE INDEX IF NOT EXISTS registrations_stripe_subscription_id_key ON registrations (stripe_subscription_id);
CREATE UNIQUE INDEX IF NOT EXISTS registrations_admin_user_id_key ON registrations (admin_user_id);
-- One live claim on a tenant code. Expired, canceled and completed rows do not hold it
-- (a completed one is the tenant itself).
CREATE UNIQUE INDEX IF NOT EXISTS registrations_active_code_key ON registrations (tenant_code)
  WHERE (status = ANY (ARRAY['pending_email'::text, 'email_verified'::text, 'checkout_open'::text, 'paid'::text, 'provisioning'::text, 'failed'::text, 'flagged'::text]));
CREATE INDEX IF NOT EXISTS registrations_status_idx ON registrations (status, created_at DESC);
CREATE INDEX IF NOT EXISTS registrations_admin_email_idx ON registrations (admin_email);
