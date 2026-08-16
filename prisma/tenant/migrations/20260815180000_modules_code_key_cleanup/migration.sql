-- Follow-up to 20260815174229_iteam_database_parity: modules__module_code_key
-- existed as a plain standalone UNIQUE INDEX (not a table constraint) on some
-- tenants (t_acme, t_globex), so the prior migration's `DROP CONSTRAINT IF
-- EXISTS` correctly no-op'd there and left it in place alongside the new
-- partial-unique modules__module_code_active_key. Drop it uniformly.
DROP INDEX IF EXISTS "modules__module_code_key";
