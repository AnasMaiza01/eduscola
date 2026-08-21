-- Subscription change requests: a school asks the platform owner to move tiers.
--
-- Creating a school is self-service and stays that way (POST /auth/register on
-- the public site, POST /auth/schools from inside the app); every new school
-- starts on `starter`. Changing what a school PAYS FOR is a commercial
-- decision, so it goes through this queue and a super admin approves it. The
-- approval is what applies the tier — no tenant-callable route moves it.
--
-- current_tier is a SNAPSHOT of what the school held when it asked, not a live
-- read of the tenant row: a month-old request should show what was true when it
-- was filed, so an owner can tell that it has gone stale.
--
-- requested_by / reviewed_by carry NO foreign key to users, deliberately —
-- deleting the person who filed or reviewed a request must not delete the
-- record of the decision. Same reasoning as super_admin_audit's actor columns.
--
-- The partial unique index is the load-bearing constraint: ONE open request per
-- school. Without it a tenant could queue several and a super admin approving
-- two of them would silently apply whichever landed last.
--
-- Written idempotently (IF NOT EXISTS) because the runtime control-plane
-- migration 0043_subscription_requests applies the same changes on boot, and
-- the two must be able to run in either order against the same database.
CREATE TABLE IF NOT EXISTS "subscription_requests" (
    "id"             UUID           NOT NULL,
    "tenant_id"      TEXT           NOT NULL,
    "current_tier"   TEXT           NOT NULL,
    "requested_tier" TEXT           NOT NULL,
    "status"         TEXT           NOT NULL DEFAULT 'pending',
    "message"        TEXT,
    "requested_by"   UUID,
    "requested_at"   TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
    "reviewed_by"    UUID,
    "reviewed_at"    TIMESTAMPTZ(6),
    "review_note"    TEXT,

    CONSTRAINT "subscription_requests_pkey" PRIMARY KEY ("id")
);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'subscription_requests_tenant_id_fkey') THEN
    ALTER TABLE "subscription_requests"
      ADD CONSTRAINT "subscription_requests_tenant_id_fkey"
      FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "subscription_requests_tenant_idx" ON "subscription_requests" ("tenant_id", "requested_at" DESC);
CREATE INDEX IF NOT EXISTS "subscription_requests_status_idx" ON "subscription_requests" ("status", "requested_at" DESC);
CREATE UNIQUE INDEX IF NOT EXISTS "subscription_requests_one_open_idx" ON "subscription_requests" ("tenant_id") WHERE (status = 'pending'::text);
