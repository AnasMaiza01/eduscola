-- Internship certificate in the « To finish » checklist (feedback #649). Mirrors plugin migration
-- 0019_completion_certificate_649 (idempotent): appends attestation-stage to every type's
-- completion documents, only while that document type is active.
UPDATE internships__type
   SET completion_documents = completion_documents || '["attestation-stage"]'::jsonb,
       updated_at = now()
 WHERE NOT (completion_documents ? 'attestation-stage')
   AND EXISTS (SELECT 1 FROM internships__document_type WHERE code = 'attestation-stage' AND is_active);
