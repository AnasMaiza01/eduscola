ALTER TABLE health_internships__hospital
  ADD COLUMN IF NOT EXISTS seed_key TEXT,
  ADD COLUMN IF NOT EXISTS image_url TEXT;

ALTER TABLE health_internships__hospital_department
  ADD COLUMN IF NOT EXISTS name_ar TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint
     WHERE conname = 'health_internships__hospital_seed_key_key'
       AND conrelid = 'health_internships__hospital'::regclass
  ) THEN
    ALTER TABLE health_internships__hospital
      ADD CONSTRAINT health_internships__hospital_seed_key_key UNIQUE (seed_key);
  END IF;
END $$;
