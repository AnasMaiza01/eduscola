-- Twin of the runtime control-plane migration 0053_internships_self_service_write.
--
-- Since 4104ba5 (2026-11-09) a boot no longer runs the runtime control-plane list,
-- and deploy.sh step 4d migrates prod with Prisma only, so a runtime-only role
-- backfill never reached production. Student and Teacher get `internships` write
-- (every mutating InternshipsController route still names its callers; the grant
-- only lets a request reach those checks), and a Teacher also gets view.
--
-- Default roles only, mirrors DEFAULT_ROLE_PERMISSIONS in contracts/role.ts.
-- Idempotent: the runtime migration runs the same statements, in either order.
UPDATE "roles" SET "permissions" = jsonb_set(
         "permissions", '{write}', COALESCE("permissions"->'write', '[]'::jsonb) || '["internships"]'::jsonb, true)
 WHERE "name" IN ('Student', 'Teacher') AND "is_default" = true AND "permissions" IS NOT NULL
   AND NOT (COALESCE("permissions"->'write', '[]'::jsonb) ? 'internships');
UPDATE "roles" SET "permissions" = jsonb_set(
         "permissions", '{view}', COALESCE("permissions"->'view', '[]'::jsonb) || '["internships"]'::jsonb, true)
 WHERE "name" = 'Teacher' AND "is_default" = true AND "permissions" IS NOT NULL
   AND NOT (COALESCE("permissions"->'view', '[]'::jsonb) ? 'internships');
