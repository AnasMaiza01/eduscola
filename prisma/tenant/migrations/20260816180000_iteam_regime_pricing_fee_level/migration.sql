-- Twin of plugins/programs 0005_program_regime_pricing and
-- plugins/payments  0010_fee_template_level_currency.
-- Written idempotently so it coexists with the runtime tenant provisioner,
-- which stands brand-new tenants up from the plugin manifests directly.

-- Exam regime is orthogonal to grade_formula: a programme runs some modules
-- "mixte" (CC + final exam) and others "CC" (continuous control only), each
-- weighted differently, so one formula column cannot express both.
-- cc_grade_formula is free-form TEXT, NOT the CC_x_EX_y shape, because a real
-- CC rule can be "50% mark 1 + 50% mark 2" — naming no exam at all.
-- price_eur/registration_fee sit beside tuition because this school quotes
-- international students in euros; deriving it at read time would drift with
-- the exchange rate and misquote a signed contract.
ALTER TABLE programs__program ADD COLUMN IF NOT EXISTS regime TEXT;
ALTER TABLE programs__program ADD COLUMN IF NOT EXISTS cc_grade_formula TEXT;
ALTER TABLE programs__program ADD COLUMN IF NOT EXISTS price_eur NUMERIC;
ALTER TABLE programs__program ADD COLUMN IF NOT EXISTS registration_fee NUMERIC;

-- Tuition differs by YEAR WITHIN a programme, so program_id alone cannot key a
-- fee row. NULL level keeps meaning "every level", so existing rows are
-- unaffected.
ALTER TABLE payments__fee_template ADD COLUMN IF NOT EXISTS level TEXT;
ALTER TABLE payments__fee_template ADD COLUMN IF NOT EXISTS amount_eur NUMERIC;
CREATE UNIQUE INDEX IF NOT EXISTS uniq_payments__fee_template_scope
  ON payments__fee_template (program_id, level, fee_type, academic_year_id)
  WHERE deleted_at IS NULL AND program_id IS NOT NULL
    AND level IS NOT NULL AND academic_year_id IS NOT NULL;
