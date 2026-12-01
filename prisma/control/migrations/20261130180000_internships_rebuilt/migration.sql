-- Internships rebuilt from zero (2026-11-30, owner's decision). The new module has no
-- company-supervisor ACCOUNTS (the supervisor gets a single-purpose e-mail link), so the fixed
-- 'Company supervisor' role goes, with its memberships and the accounts that had no other
-- membership (prod: 3 test accounts at iteam_university, removal approved by the owner).
--
-- Idempotent: the runtime control-plane migration 0060_internships_rebuilt runs the same
-- statements, and the two must run in either order.
-- An account whose only memberships are the company-supervisor role goes; a person who also
-- belongs to a school in another role keeps their account and loses only that membership.
DELETE FROM users u
 WHERE NOT COALESCE(u.is_super_admin, false)
   AND EXISTS (SELECT 1 FROM user_tenants ut JOIN roles r ON r.id = ut.role_id
                WHERE ut.user_id = u.id AND r.name = 'Company supervisor')
   AND NOT EXISTS (SELECT 1 FROM user_tenants ut LEFT JOIN roles r ON r.id = ut.role_id
                    WHERE ut.user_id = u.id AND r.name IS DISTINCT FROM 'Company supervisor');
DELETE FROM user_tenants WHERE role_id IN (SELECT id FROM roles WHERE name = 'Company supervisor');
DELETE FROM roles WHERE name = 'Company supervisor';
-- The old module's plugin migrations (0001…0025) no longer exist in its manifest.
DELETE FROM migration_ledger WHERE plugin_id = 'internships' AND left(migration_id, 3) <> 'v3_';
