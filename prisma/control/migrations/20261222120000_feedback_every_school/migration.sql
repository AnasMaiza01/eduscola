-- Feedback ("Report a problem") is available to every school on every plan.
-- New schools now get the plugin at provisioning; this enables it for the schools
-- that were created without it. Idempotent: schools that already have it enabled
-- are untouched. Twin: none needed (not a runtime migration).

INSERT INTO entitlements (tenant_id, entitlement)
SELECT t.id, p.manifest->>'entitlement'
  FROM tenants t
 CROSS JOIN plugins p
 WHERE p.id = 'feedback' AND p.manifest->>'entitlement' IS NOT NULL
ON CONFLICT DO NOTHING;

INSERT INTO plugin_installations (tenant_id, plugin_id, status, installed_version, installed_at, enabled_at, updated_at)
SELECT t.id, p.id, 'enabled', p.manifest->>'version', now(), now(), now()
  FROM tenants t
 CROSS JOIN plugins p
 WHERE p.id = 'feedback'
ON CONFLICT (tenant_id, plugin_id) DO UPDATE
   SET status = 'enabled', updated_at = now()
 WHERE plugin_installations.status IN ('installed', 'disabled');
