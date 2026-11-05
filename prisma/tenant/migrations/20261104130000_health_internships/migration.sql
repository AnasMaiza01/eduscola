CREATE TABLE IF NOT EXISTS health_internships__hospital (
  id BIGSERIAL PRIMARY KEY,
  name_fr TEXT NOT NULL,
  name_ar TEXT,
  type TEXT NOT NULL,
  region TEXT NOT NULL,
  address TEXT,
  convention_doc_url TEXT,
  convention_expires_at TIMESTAMPTZ,
  is_institutionally_approved BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT health_internships__hospital_name_fr_key UNIQUE (name_fr)
);

CREATE TABLE IF NOT EXISTS health_internships__hospital_department (
  id BIGSERIAL PRIMARY KEY,
  hospital_id BIGINT NOT NULL,
  name TEXT NOT NULL,
  chef_de_service_name TEXT,
  max_quota INTEGER NOT NULL DEFAULT 0,
  current_enrolled INTEGER NOT NULL DEFAULT 0,
  is_chef_approved BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT health_internships__department_hospital_fkey
    FOREIGN KEY (hospital_id) REFERENCES health_internships__hospital(id)
    ON DELETE CASCADE ON UPDATE NO ACTION,
  CONSTRAINT health_internships__department_name_key UNIQUE (hospital_id, name)
);

CREATE TABLE IF NOT EXISTS health_internships__student_clearance (
  student_id TEXT PRIMARY KEY,
  has_rc_insurance BOOLEAN NOT NULL DEFAULT FALSE,
  rc_policy_number TEXT,
  rc_doc_url TEXT,
  rc_expires_at TIMESTAMPTZ,
  has_vaccination_clearance BOOLEAN NOT NULL DEFAULT FALSE,
  medical_fitness_doc_url TEXT,
  is_verified BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS health_internships__department_hospital_idx
  ON health_internships__hospital_department(hospital_id);
