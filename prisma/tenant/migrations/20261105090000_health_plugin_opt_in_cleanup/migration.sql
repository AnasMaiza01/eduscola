-- Prisma's historical tenant migrations created the health tables for every
-- tenant. Remove only empty legacy tables for tenants that have never installed
-- the plugin; populated or previously installed plugin data is retained.
DO $$
DECLARE
  tenant_key TEXT;
  empty_health_tables BOOLEAN;
BEGIN
  SELECT id
    INTO tenant_key
    FROM control_plane.tenants
   WHERE schema_name = current_schema();

  IF tenant_key IS NULL OR EXISTS (
    SELECT 1
      FROM control_plane.plugin_installations
     WHERE plugin_installations.tenant_id = tenant_key
       AND plugin_id = 'health-internships'
  ) THEN
    RETURN;
  END IF;

  IF to_regclass('health_internships__hospital') IS NULL
     OR to_regclass('health_internships__hospital_department') IS NULL
     OR to_regclass('health_internships__student_clearance') IS NULL THEN
    RETURN;
  END IF;

  EXECUTE $sql$
    SELECT NOT EXISTS (SELECT 1 FROM health_internships__hospital)
       AND NOT EXISTS (SELECT 1 FROM health_internships__hospital_department)
       AND NOT EXISTS (SELECT 1 FROM health_internships__student_clearance)
  $sql$ INTO empty_health_tables;

  IF to_regclass('health_internships__drs_region_quotas') IS NOT NULL THEN
    EXECUTE 'SELECT $1 AND NOT EXISTS (SELECT 1 FROM health_internships__drs_region_quotas)'
      INTO empty_health_tables
      USING empty_health_tables;
  END IF;

  IF empty_health_tables THEN
    DROP TABLE IF EXISTS health_internships__drs_region_quotas;
    DROP TABLE health_internships__student_clearance;
    DROP TABLE health_internships__hospital_department;
    DROP TABLE health_internships__hospital;
  END IF;
END $$;
