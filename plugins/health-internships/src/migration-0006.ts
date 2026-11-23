/**
 * Placements, uploaded health-file proofs, the carnet d'évaluation and the suivi.
 *
 * Two constraints shape this SQL:
 *  - a placement names its hospital and department by plain id, with NO foreign
 *    key: the Prisma twin (plugins/health-internships/prisma) is filtered table by
 *    table when a tenant is aligned, and a relation into a table of an earlier
 *    migration would make the filtered schema invalid. Deleting a hospital or a
 *    department with a pending or accepted placement is refused in code, and the
 *    two names are copied onto the placement so its history outlives them;
 *  - no partial index (the alignment diff cannot express one): "one active
 *    placement per student" is enforced under an advisory lock.
 */
export const MIGRATION_0006_PLACEMENTS = `
  ALTER TABLE health_internships__student_clearance
    ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'draft',
    ADD COLUMN IF NOT EXISTS review_note TEXT,
    ADD COLUMN IF NOT EXISTS submitted_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS verified_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS verified_by TEXT;
  UPDATE health_internships__student_clearance
     SET status = 'verified', verified_at = COALESCE(verified_at, updated_at)
   WHERE is_verified AND status = 'draft';

  CREATE TABLE IF NOT EXISTS health_internships__clearance_document (
    student_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    filename TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    size_bytes INTEGER NOT NULL,
    data BYTEA NOT NULL,
    uploaded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (student_id, kind)
  );

  CREATE TABLE IF NOT EXISTS health_internships__placement (
    id BIGSERIAL PRIMARY KEY,
    student_id TEXT NOT NULL,
    hospital_id BIGINT NOT NULL,
    department_id BIGINT NOT NULL,
    hospital_name TEXT,
    department_name TEXT,
    status TEXT NOT NULL DEFAULT 'pending',
    motivation TEXT,
    decision_note TEXT,
    start_date DATE,
    end_date DATE,
    decided_by TEXT,
    decided_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
  );
  CREATE INDEX IF NOT EXISTS health_internships__placement_student_idx
    ON health_internships__placement(student_id);
  CREATE INDEX IF NOT EXISTS health_internships__placement_department_idx
    ON health_internships__placement(department_id);

  CREATE TABLE IF NOT EXISTS health_internships__evaluation_criterion (
    id BIGSERIAL PRIMARY KEY,
    label TEXT NOT NULL,
    description TEXT,
    max_points DECIMAL(7,2) NOT NULL,
    position INTEGER NOT NULL DEFAULT 0,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  );

  CREATE TABLE IF NOT EXISTS health_internships__evaluation (
    id BIGSERIAL PRIMARY KEY,
    placement_id BIGINT NOT NULL,
    status TEXT NOT NULL DEFAULT 'draft',
    comment TEXT,
    evaluator_name TEXT,
    evaluator_role TEXT,
    submitted_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT health_internships__evaluation_placement_key UNIQUE (placement_id),
    CONSTRAINT health_internships__evaluation_placement_fkey
      FOREIGN KEY (placement_id) REFERENCES health_internships__placement(id)
      ON DELETE CASCADE ON UPDATE NO ACTION
  );

  CREATE TABLE IF NOT EXISTS health_internships__evaluation_score (
    evaluation_id BIGINT NOT NULL,
    criterion_id BIGINT NOT NULL,
    label TEXT NOT NULL,
    description TEXT,
    max_points DECIMAL(7,2) NOT NULL,
    position INTEGER NOT NULL DEFAULT 0,
    points DECIMAL(7,2) NOT NULL,
    PRIMARY KEY (evaluation_id, criterion_id),
    CONSTRAINT health_internships__evaluation_score_evaluation_fkey
      FOREIGN KEY (evaluation_id) REFERENCES health_internships__evaluation(id)
      ON DELETE CASCADE ON UPDATE NO ACTION
  );

  CREATE TABLE IF NOT EXISTS health_internships__evaluation_token (
    id BIGSERIAL PRIMARY KEY,
    placement_id BIGINT NOT NULL,
    token_hash TEXT NOT NULL,
    email TEXT,
    expires_at TIMESTAMPTZ NOT NULL,
    used_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT health_internships__evaluation_token_hash_key UNIQUE (token_hash),
    CONSTRAINT health_internships__evaluation_token_placement_fkey
      FOREIGN KEY (placement_id) REFERENCES health_internships__placement(id)
      ON DELETE CASCADE ON UPDATE NO ACTION
  );
  CREATE INDEX IF NOT EXISTS health_internships__evaluation_token_placement_idx
    ON health_internships__evaluation_token(placement_id);

  CREATE TABLE IF NOT EXISTS health_internships__followup_entry (
    id BIGSERIAL PRIMARY KEY,
    placement_id BIGINT NOT NULL,
    kind TEXT NOT NULL,
    occurred_on DATE NOT NULL,
    note TEXT NOT NULL,
    author_id TEXT,
    author_name TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT health_internships__followup_entry_placement_fkey
      FOREIGN KEY (placement_id) REFERENCES health_internships__placement(id)
      ON DELETE CASCADE ON UPDATE NO ACTION
  );
  CREATE INDEX IF NOT EXISTS health_internships__followup_entry_placement_idx
    ON health_internships__followup_entry(placement_id);
`;
