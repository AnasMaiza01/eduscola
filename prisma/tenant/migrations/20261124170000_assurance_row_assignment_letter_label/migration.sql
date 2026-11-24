-- The former insurance-certificate row is the school's on-request internship assignment letter
-- (feedback #653). Mirrors plugin migration 0021_assignment_letter_label_653; only a row still at
-- the shipped label is renamed. Idempotent.
UPDATE internships__document_type
   SET label = 'Lettre d’affectation à un stage (sous demande)',
       label_en = 'Internship assignment letter (on request)', updated_at = now()
 WHERE code = 'attestation-assurance' AND label IN ('Attestation d’assurance', 'Attestation d''assurance');
