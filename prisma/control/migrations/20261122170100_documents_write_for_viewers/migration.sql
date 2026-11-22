-- Twin of the runtime control-plane migration 0058_documents_write_for_viewers
-- (feedback #635, "how can students request documents?").
--
-- Without `documents` write a Student never sees "New request" on the Documents
-- page (the button follows canWrite, feedback #601) and POST /documents/requests
-- answers 403; a Parent cannot request for a child either. The runtime migration
-- alone never reaches production: since 4104ba5 (2026-11-09) a boot no longer runs
-- the runtime control-plane list, and deploy.sh step 4d migrates prod with Prisma.
--
-- Adds `documents` to WRITE only where the role already VIEWS it (a school that
-- removed the module from a role keeps it removed). Default roles only, mirrors
-- DEFAULT_ROLE_PERMISSIONS in contracts/role.ts. Idempotent: the runtime
-- migration runs the same statement, in either order.
UPDATE "roles" SET "permissions" = jsonb_set(
         "permissions", '{write}', COALESCE("permissions"->'write', '[]'::jsonb) || '["documents"]'::jsonb, true)
 WHERE "name" IN ('Manager', 'Student', 'Parent') AND "is_default" = true AND "permissions" IS NOT NULL
   AND ("permissions"->'view') ? 'documents'
   AND NOT COALESCE("permissions"->'write', '[]'::jsonb) ? 'documents';
