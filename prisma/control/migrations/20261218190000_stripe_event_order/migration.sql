ALTER TABLE tenants ADD COLUMN IF NOT EXISTS stripe_event_created BIGINT;
