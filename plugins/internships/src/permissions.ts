import {
  STAGES_PERMISSION_KEYS,
  defaultStagesGrants,
  isStagesPermission,
  withUnrestrictedFloor,
  type PluginRegistration,
  type StagesPermission,
  type StagesRoleGrant,
  type UiContribution,
} from '@eduscola/contracts';

/**
 * Role → permission mapping of the Stages module, per school. The gateway
 * passes the school's roles (it owns the control-plane lookup); a role seen for
 * the first time gets its installation default persisted once (`is_default`),
 * so a later change to the platform default never silently rewrites a school's
 * mapping. An unrestricted role (Admin) is stored like any other, but always
 * keeps `stages.config.manage` (`withUnrestrictedFloor`).
 */
export const STAGES_PERMISSIONS_MIGRATION = {
  id: '0014_stages_permissions',
  up: `
    CREATE TABLE IF NOT EXISTS internships__role_grant (
      role_id     TEXT PRIMARY KEY,
      permissions TEXT[] NOT NULL DEFAULT '{}',
      is_default  BOOLEAN NOT NULL DEFAULT true,
      updated_by  TEXT,
      updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
    );`,
  down: `DROP TABLE IF EXISTS internships__role_grant;`,
};

export const STAGES_PERMISSION_RPC = ['stages.grants.resolve', 'stages.grants.set', 'stages.ui'] as const;

interface RoleInput { id: string; name: string; unrestricted: boolean; writesInternships: boolean }

function roleInputs(payload: unknown): RoleInput[] {
  const raw = (payload as { roles?: unknown } | null)?.roles;
  if (!Array.isArray(raw)) throw new Error('roles must be an array');
  return raw.map((r) => {
    const o = r as Record<string, unknown>;
    if (typeof o.id !== 'string' || !o.id || typeof o.name !== 'string') throw new Error('each role must have an id and a name');
    return { id: o.id, name: o.name, unrestricted: o.unrestricted === true, writesInternships: o.writesInternships === true };
  });
}

const clean = (list: unknown): StagesPermission[] =>
  STAGES_PERMISSION_KEYS.filter((k) => Array.isArray(list) && list.includes(k));

export function registerStagesPermissions(reg: PluginRegistration, ui: UiContribution | undefined): void {
  /** Grants of the given roles, persisting the installation default of any role seen for the first time. */
  reg.onRequest('stages.grants.resolve', 1, async (payload, ctx) => {
    const roles = roleInputs(payload);
    const stored = roles.map((r) => r.id);
    const rows = stored.length
      ? await ctx.db.query<{ role_id: string; permissions: string[]; is_default: boolean }>(
          `SELECT role_id, permissions, is_default FROM internships__role_grant WHERE role_id = ANY($1::text[])`,
          [stored],
        )
      : [];
    const byId = new Map(rows.map((r) => [r.role_id, r]));
    const grants: StagesRoleGrant[] = [];
    for (const role of roles) {
      let row = byId.get(role.id);
      if (!row) {
        const perms = defaultStagesGrants(role);
        await ctx.db.query(
          `INSERT INTO internships__role_grant (role_id, permissions, is_default) VALUES ($1, $2::text[], true) ON CONFLICT (role_id) DO NOTHING`,
          [role.id, perms],
        );
        row = (await ctx.db.query<{ role_id: string; permissions: string[]; is_default: boolean }>(
          `SELECT role_id, permissions, is_default FROM internships__role_grant WHERE role_id = $1`,
          [role.id],
        ))[0];
      }
      const perms = clean(row?.permissions);
      grants.push({
        roleId: role.id, roleName: role.name, unrestricted: role.unrestricted,
        permissions: role.unrestricted ? withUnrestrictedFloor(perms) : perms,
        stored: row ? !row.is_default : false,
      });
    }
    return { grants };
  });

  reg.onRequest('stages.grants.set', 1, async (payload, ctx) => {
    const p = (payload ?? {}) as { roleId?: unknown; permissions?: unknown; unrestricted?: unknown; actor?: { id?: unknown } };
    if (typeof p.roleId !== 'string' || !p.roleId) throw new Error('roleId is required');
    if (!Array.isArray(p.permissions) || p.permissions.some((x) => !isStagesPermission(x))) {
      throw new Error('permissions must be a list of stages permissions');
    }
    const perms = p.unrestricted === true ? withUnrestrictedFloor(clean(p.permissions)) : clean(p.permissions);
    const by = typeof p.actor?.id === 'string' ? p.actor.id : null;
    await ctx.db.query(
      `INSERT INTO internships__role_grant (role_id, permissions, is_default, updated_by, updated_at) VALUES ($1, $2::text[], false, $3, now())
       ON CONFLICT (role_id) DO UPDATE SET permissions = EXCLUDED.permissions, is_default = false, updated_by = EXCLUDED.updated_by, updated_at = now()`,
      [p.roleId, perms, by],
    );
    ctx.logger.info('stages role grants updated', { roleId: p.roleId, by, count: perms.length });
    return { roleId: p.roleId, permissions: perms };
  });

  /** The module's declared UI contribution; the host filters it by `can`. */
  reg.onRequest('stages.ui', 1, async () => ({ ui: ui ?? { routes: [], navEntries: [], home: [], widgets: [], slots: [], spaces: [] } }));
}
