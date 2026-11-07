ALTER TABLE IF EXISTS health_internships__hospital
  ADD COLUMN IF NOT EXISTS encadrant_name TEXT,
  ADD COLUMN IF NOT EXISTS encadrant_email TEXT,
  ADD COLUMN IF NOT EXISTS encadrant_phone TEXT;
