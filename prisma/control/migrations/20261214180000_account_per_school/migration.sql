-- One account PER SCHOOL (feedback iteam-sante #57, owner's decision 2026-12-14).
--
-- Until now an e-mail address was one account shared by every school the person
-- belonged to: one password, one name, one suspension. An Admin of any of those
-- schools could reset the password that also opened the others. From here a
-- users row belongs to exactly one school, and the same address may have an
-- account in each. Idempotent; twin: 0062_account_per_school.

ALTER TABLE users DROP CONSTRAINT IF EXISTS users_email_key;
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_google_id_key;
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_microsoft_id_key;
DROP INDEX IF EXISTS users_email_key;
DROP INDEX IF EXISTS users_google_id_key;
DROP INDEX IF EXISTS users_microsoft_id_key;

-- An account with memberships but no home takes its oldest one.
UPDATE users u SET tenant_id = m.tenant_id, role_id = m.role_id
  FROM (SELECT DISTINCT ON (user_id) user_id, tenant_id, role_id FROM user_tenants ORDER BY user_id, created_at, tenant_id) m
 WHERE u.id = m.user_id AND u.tenant_id IS NULL;
-- An account created by a Google/Microsoft sign-in never got its membership row.
INSERT INTO user_tenants (user_id, tenant_id, role_id)
SELECT u.id, u.tenant_id, u.role_id FROM users u WHERE u.tenant_id IS NOT NULL
ON CONFLICT (user_id, tenant_id) DO NOTHING;

-- Split every shared account: it stays the account of its home school, and each
-- OTHER school gets its own copy (same password to begin with, so nobody is
-- locked out), with that school's data pointed at the new id. A copy never
-- carries the platform-owner flag, a pending link or a reset token.
DO $$
DECLARE
  cols text;
  m record;
  c record;
  new_id uuid;
BEGIN
  SELECT string_agg(quote_ident(a.attname), ', ' ORDER BY a.attnum) INTO cols
    FROM pg_attribute a
   WHERE a.attrelid = 'users'::regclass AND a.attnum > 0 AND NOT a.attisdropped AND a.attgenerated = ''
     AND a.attname NOT IN ('id', 'tenant_id', 'role_id', 'created_at', 'sessions_valid_after', 'is_super_admin', 'admin_profile',
                           'verification_token', 'verification_token_expires_at',
                           'reset_token', 'reset_token_expires_at', 'reset_requested_at');

  FOR m IN
    SELECT ut.user_id, ut.tenant_id, ut.role_id, ut.created_at, t.schema_name
      FROM user_tenants ut
      JOIN users u ON u.id = ut.user_id
      JOIN tenants t ON t.id = ut.tenant_id
     WHERE ut.tenant_id <> u.tenant_id
     ORDER BY ut.tenant_id, ut.user_id
  LOOP
    new_id := gen_random_uuid();
    EXECUTE format('INSERT INTO users (id, tenant_id, role_id, created_at, sessions_valid_after, %1$s) SELECT $1, $2, $3, $4, now(), %1$s FROM users WHERE id = $5', cols)
      USING new_id, m.tenant_id, m.role_id, m.created_at, m.user_id;
    UPDATE user_tenants SET user_id = new_id WHERE user_id = m.user_id AND tenant_id = m.tenant_id;
    UPDATE push_subscriptions SET user_id = new_id WHERE user_id = m.user_id AND tenant_id = m.tenant_id;
    UPDATE subscription_requests SET requested_by = new_id WHERE requested_by = m.user_id AND tenant_id = m.tenant_id;
    UPDATE ai_usage SET user_id = new_id::text WHERE user_id = m.user_id::text AND tenant_id = m.tenant_id;

    -- The school's own tables, whichever plugin owns them. An id is a random UUID, so
    -- it can only ever mean this person. A per-year table is reached through its parent.
    FOR c IN
      SELECT n.nspname, r.relname, a.attname, a.atttypid::regtype::text AS type
        FROM pg_class r
        JOIN pg_namespace n ON n.oid = r.relnamespace AND n.nspname = m.schema_name
        JOIN pg_attribute a ON a.attrelid = r.oid AND a.attnum > 0 AND NOT a.attisdropped AND a.attgenerated = ''
       WHERE r.relkind IN ('r', 'p')
         AND a.atttypid::regtype::text IN ('uuid', 'text', 'character varying', 'json', 'jsonb', 'uuid[]', 'text[]')
    LOOP
      IF c.type = 'uuid' THEN
        EXECUTE format('UPDATE %I.%I SET %3$I = $1 WHERE %3$I = $2', c.nspname, c.relname, c.attname) USING new_id, m.user_id;
      ELSIF c.type IN ('uuid[]', 'text[]') THEN
        EXECUTE format('UPDATE %I.%I SET %3$I = array_replace(%3$I::text[], $2, $1)::%4$s WHERE $2 = ANY (%3$I::text[])', c.nspname, c.relname, c.attname, c.type)
          USING new_id::text, m.user_id::text;
      ELSE
        EXECUTE format('UPDATE %I.%I SET %3$I = replace(%3$I::text, $2, $1)::%4$s WHERE strpos(%3$I::text, $2) > 0', c.nspname, c.relname, c.attname, c.type)
          USING new_id::text, m.user_id::text;
      END IF;
    END LOOP;
    RAISE NOTICE 'account % has its own account in school % now', m.user_id, m.tenant_id;
  END LOOP;
END $$;

-- The same address once per school, and an account in one school only: the
-- database itself refuses a shared account from now on.
CREATE UNIQUE INDEX IF NOT EXISTS users_email_tenant_key ON users (email, tenant_id);
CREATE UNIQUE INDEX IF NOT EXISTS users_google_id_tenant_key ON users (google_id, tenant_id);
CREATE UNIQUE INDEX IF NOT EXISTS users_microsoft_id_tenant_key ON users (microsoft_id, tenant_id);
CREATE UNIQUE INDEX IF NOT EXISTS user_tenants_one_school_key ON user_tenants (user_id);
