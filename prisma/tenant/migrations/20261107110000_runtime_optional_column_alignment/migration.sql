DO $$
DECLARE
  target RECORD;
BEGIN
  FOR target IN
    SELECT * FROM (VALUES
      ('exams__exam', 'session'),
      ('exams__exam', 'status'),
      ('grades__grade', 'exam_absent'),
      ('grades__grade', 'ds_absent'),
      ('grades__grade', 'validated'),
      ('scheduling__timetable_slot', 'schedule_type')
    ) AS columns_to_relax(table_name, column_name)
  LOOP
    IF EXISTS (
      SELECT 1
        FROM information_schema.columns
       WHERE table_schema = current_schema()
         AND table_name = target.table_name
         AND column_name = target.column_name
    ) THEN
      EXECUTE format(
        'ALTER TABLE %I ALTER COLUMN %I DROP NOT NULL, ALTER COLUMN %I DROP DEFAULT',
        target.table_name,
        target.column_name,
        target.column_name
      );
    END IF;
  END LOOP;
END $$;
