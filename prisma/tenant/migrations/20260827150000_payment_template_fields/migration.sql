-- Twin of plugins/payments 0014_template_fields. Written idempotently so it
-- coexists with the runtime tenant provisioner.

-- Values for the CUSTOM {{placeholders}} of the school's own receipt / invoice
-- template — tokens the platform has no data for ({{cashierName}}, …). The
-- Finances "Record payment" modal generates one input per such token from the
-- selected template; the gateway merges them into the document data with the
-- lowest precedence, so a custom value can never shadow a platform field.
ALTER TABLE payments__payment
  ADD COLUMN IF NOT EXISTS template_fields JSONB NOT NULL DEFAULT '{}'::jsonb;
