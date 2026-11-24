-- Summer internship certificate (1 or 2), an upload-only document type (feedback #526). Mirrors plugin
-- migration 0022_summer_certificate_526. Required by no type; an Admin adds it to a type. Idempotent.
INSERT INTO internships__document_type (code, label, label_en, formats, phase, built_in, generated, sort_order) VALUES
  ('attestation-stage-ete', 'Attestation de stage d’été (1 ou 2)', 'Summer internship certificate (1 or 2)', '["pdf","png","jpg","docx"]', 5, true, false, 137)
ON CONFLICT (code) DO NOTHING;
