-- Internship types starter set (feedback #510).
-- Plugin migration 0011_internship_types_workflow seeds seven editable starting types, but its
-- Prisma twin (20261116120000_internship_types_workflow) only created the table. A school whose
-- table came from Prisma therefore never received them, and its students saw "No type" with
-- nothing to pick. Seed the same set here, but ONLY where the table has never held a row
-- (empty AND its id sequence never used): a school that created or deleted its own types keeps
-- exactly what it chose. Rows are the plugin set AS LATER MIGRATIONS LEFT IT (PFE flag and its
-- documents from the PFE migrations, `nature` from the spec alignment); durations stay empty.
DO $$
DECLARE
  seq TEXT := pg_get_serial_sequence('internships__type', 'id');
  used BOOLEAN := false;
BEGIN
  IF EXISTS (SELECT 1 FROM internships__type) THEN
    RETURN;
  END IF;
  IF seq IS NOT NULL THEN
    EXECUTE format('SELECT is_called FROM %s', seq) INTO used;
  END IF;
  IF used THEN
    RETURN;
  END IF;
  INSERT INTO internships__type
    (code, label, is_diploma, requires_convention, requires_academic_supervisor, requires_company_supervisor,
     requires_logbook, requires_report, requires_defense, sort_order,
     pfe_workflow, nature, required_documents, completion_documents)
  VALUES
    ('initiation',       'Stage d’initiation / stage ouvrier',           false, true, true, true, false, false, false, 10, false, 'mandatory', '[]', '[]'),
    ('perfectionnement', 'Stage de perfectionnement / stage technicien', false, true, true, true, false, true,  false, 20, false, 'mandatory', '[]', '[]'),
    ('pfa',              'Stage PFA (projet de fin d’année)',            true,  true, true, true, false, true,  false, 30, false, 'mandatory', '[]', '[]'),
    ('pfe',              'PFE (projet de fin d’études)',                 true,  true, true, true, true,  true,  true,  40, true,  'pfe',
       '["demande","convention","cahier-charges"]', '["fiche-eval-scan"]'),
    ('obligatoire',      'Stage obligatoire',                            true,  true, true, true, false, true,  false, 50, false, 'mandatory', '[]', '[]'),
    ('alternance',       'Formation par alternance',                     true,  true, true, true, true,  false, false, 60, false, 'mandatory', '[]', '[]'),
    ('facultatif',       'Stage facultatif',                             false, true, true, true, false, false, false, 70, false, 'optional',  '[]', '[]')
  ON CONFLICT (code) DO NOTHING;
END $$;
