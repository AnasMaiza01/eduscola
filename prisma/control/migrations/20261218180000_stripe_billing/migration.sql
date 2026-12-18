-- Stripe customer and subscription for each school. Prices stay in Stripe
-- (env price ids). A null student cap stays the enterprise representation.
-- Idempotent. Twin: runtime 0063_stripe_billing.

ALTER TABLE tenants ADD COLUMN IF NOT EXISTS stripe_customer_id TEXT;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS stripe_subscription_id TEXT;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS stripe_price_id TEXT;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS stripe_status TEXT;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS stripe_interval TEXT;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS stripe_cancel_at_period_end BOOLEAN NOT NULL DEFAULT false;

CREATE UNIQUE INDEX IF NOT EXISTS tenants_stripe_customer_id_key ON tenants (stripe_customer_id);
CREATE UNIQUE INDEX IF NOT EXISTS tenants_stripe_subscription_id_key ON tenants (stripe_subscription_id);

CREATE TABLE IF NOT EXISTS stripe_events (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  status TEXT NOT NULL,
  received_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
