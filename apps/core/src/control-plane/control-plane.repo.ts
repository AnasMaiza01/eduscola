import { Injectable } from '@nestjs/common';
import { PluginManifest, DEFAULT_ROLE_NAMES, SubscriptionTier, TIER_LIMITS, FEATURES_MAP } from '@eduscola/contracts';
import { v4 as uuid } from 'uuid';
import { Database } from '../database/database.service';
import { TenantCacheService } from '../cache/cache.service';

export interface TenantRow {
  id: string;
  name: string;
  schema_name: string;
  status: string;
  /** White-label branding (data: URIs); null until an Admin uploads one. */
  logo_url: string | null;
  favicon_url: string | null;
  /** Subscription tier + usage caps (null cap = unlimited / enterprise). */
  subscription_tier: SubscriptionTier;
  max_students: number | null;
  max_teachers: number | null;
  max_classes: number | null;
  subscription_expires_at: string | null;
}
export interface PluginRow {
  id: string;
  name: string;
  version: string;
  manifest: PluginManifest;
}
export interface UserRow {
  id: string;
  email: string;
  password_hash: string;
  tenant_id: string | null;
  role_id: string | null;
  /** Role NAME, resolved by a LEFT JOIN on roles (null if unassigned). */
  role: string | null;
  created_at: string;
}
export interface RoleRow {
  id: string;
  tenant_id: string;
  name: string;
  description: string | null;
  is_default: boolean;
  user_count: number;
  created_at: string;
  updated_at: string;
}

/**
 * Repository over the control-plane metadata. This is the platform's source of
 * truth for tenancy, the plugin registry, per-tenant enablement, and
 * entitlements — everything the runtime consults to decide who may do what.
 */
@Injectable()
export class ControlPlaneRepo {
  constructor(
    private readonly db: Database,
    private readonly cache: TenantCacheService,
  ) {}

  // --- tenants -------------------------------------------------------------
  async insertTenant(id: string, name: string, schemaName: string): Promise<void> {
    await this.db.controlQuery(
      `INSERT INTO tenants (id, name, schema_name) VALUES ($1,$2,$3)
       ON CONFLICT (id) DO NOTHING`,
      [id, name, schemaName],
    );
  }
  async getTenant(id: string): Promise<TenantRow | null> {
    const rows = await this.db.controlQuery<TenantRow>(`SELECT * FROM tenants WHERE id=$1`, [id]);
    return rows[0] ?? null;
  }
  async listTenants(): Promise<TenantRow[]> {
    return this.db.controlQuery<TenantRow>(`SELECT * FROM tenants ORDER BY created_at`);
  }

  /** Liveness ping — confirms the control-plane database is reachable. */
  async ping(): Promise<boolean> {
    try {
      await this.db.controlQuery('SELECT 1');
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Patch a tenant's branding assets. Each field is applied only when present in
   * the patch (undefined = leave unchanged); passing `null` clears that asset
   * back to the default. Returns the updated row.
   */
  async updateTenantBranding(
    tenantId: string,
    patch: { logoUrl?: string | null; faviconUrl?: string | null },
  ): Promise<TenantRow> {
    const rows = await this.db.controlQuery<TenantRow>(
      `UPDATE tenants
          SET logo_url    = CASE WHEN $2::boolean THEN $3 ELSE logo_url END,
              favicon_url = CASE WHEN $4::boolean THEN $5 ELSE favicon_url END
        WHERE id = $1
      RETURNING *`,
      [
        tenantId,
        patch.logoUrl !== undefined,
        patch.logoUrl ?? null,
        patch.faviconUrl !== undefined,
        patch.faviconUrl ?? null,
      ],
    );
    if (!rows[0]) throw new Error('tenant not found');
    // Invalidate HERE, at the single write path, so both RPC and in-process
    // callers flush the cached tenant row.
    this.cache.invalidateAll(tenantId);
    return rows[0];
  }

  // --- subscriptions (control-plane, per-tenant) ---------------------------

  /** The tenant's tier + limits + unlocked feature list. */
  async getSubscription(tenantId: string): Promise<{
    tier: SubscriptionTier;
    features: string[];
    limits: { maxStudents: number | null; maxTeachers: number | null; maxClasses: number | null };
    expiresAt: string | null;
  }> {
    const t = await this.getTenant(tenantId);
    if (!t) throw new Error('tenant not found');
    const tier = (t.subscription_tier ?? 'starter') as SubscriptionTier;
    return {
      tier,
      features: FEATURES_MAP[tier] ?? [],
      limits: { maxStudents: t.max_students, maxTeachers: t.max_teachers, maxClasses: t.max_classes },
      expiresAt: t.subscription_expires_at,
    };
  }

  /** Set a tenant's tier; the usage limits are reset to that tier's defaults. */
  async updateSubscription(tenantId: string, tier: SubscriptionTier): Promise<TenantRow> {
    const limits = TIER_LIMITS[tier];
    const rows = await this.db.controlQuery<TenantRow>(
      `UPDATE tenants
          SET subscription_tier = $2, max_students = $3, max_teachers = $4, max_classes = $5
        WHERE id = $1
      RETURNING *`,
      [tenantId, tier, limits.maxStudents, limits.maxTeachers, limits.maxClasses],
    );
    if (!rows[0]) throw new Error('tenant not found');
    // Tier changes what getSubscription/checkFeature return — flush the
    // tenant's cache at the write path (covers RPC AND direct repo callers,
    // e.g. the e2e suites and seed scripts).
    this.cache.invalidateAll(tenantId);
    return rows[0];
  }

  /** Whether `feature` is unlocked for the tenant's current tier. */
  async checkFeature(tenantId: string, feature: string): Promise<boolean> {
    const t = await this.getTenant(tenantId);
    const tier = (t?.subscription_tier ?? 'starter') as SubscriptionTier;
    return (FEATURES_MAP[tier] ?? []).includes(feature);
  }

  /** Count rows in one of the tenant's schema tables (0 if the table is absent). */
  private async countTenant(tenantId: string, table: string): Promise<number> {
    try {
      const rows = await this.db.tenantQuery<{ c: number }>(tenantId, `SELECT count(*)::int AS c FROM ${table}`);
      return rows[0]?.c ?? 0;
    } catch {
      return 0; // table not present (plugin not enabled in this tenant) → no usage
    }
  }

  /** Current usage (students/teachers/classes) vs. the tenant's limits. */
  async checkLimits(tenantId: string): Promise<{
    studentCount: number;
    teacherCount: number;
    classCount: number;
    maxStudents: number | null;
    maxTeachers: number | null;
    maxClasses: number | null;
    withinLimits: boolean;
  }> {
    const t = await this.getTenant(tenantId);
    if (!t) throw new Error('tenant not found');
    const [studentCount, teacherCount, classCount] = await Promise.all([
      this.countTenant(tenantId, 'students__student'),
      this.countTenant(tenantId, 'teachers__teacher'),
      this.countTenant(tenantId, 'classes__class'),
    ]);
    const within = (count: number, max: number | null) => max === null || count <= max;
    return {
      studentCount,
      teacherCount,
      classCount,
      maxStudents: t.max_students,
      maxTeachers: t.max_teachers,
      maxClasses: t.max_classes,
      withinLimits: within(studentCount, t.max_students) && within(teacherCount, t.max_teachers) && within(classCount, t.max_classes),
    };
  }

  // --- plugin registry -----------------------------------------------------
  async upsertPlugin(manifest: PluginManifest): Promise<void> {
    await this.db.controlQuery(
      `INSERT INTO plugins (id, name, version, manifest) VALUES ($1,$2,$3,$4)
       ON CONFLICT (id) DO UPDATE SET name=EXCLUDED.name, version=EXCLUDED.version, manifest=EXCLUDED.manifest`,
      [manifest.id, manifest.name, manifest.version, JSON.stringify(manifest)],
    );
  }
  async getPlugin(id: string): Promise<PluginRow | null> {
    const rows = await this.db.controlQuery<PluginRow>(`SELECT * FROM plugins WHERE id=$1`, [id]);
    return rows[0] ?? null;
  }

  // --- entitlements --------------------------------------------------------
  async grantEntitlement(tenantId: string, entitlement: string): Promise<void> {
    await this.db.controlQuery(
      `INSERT INTO entitlements (tenant_id, entitlement) VALUES ($1,$2)
       ON CONFLICT DO NOTHING`,
      [tenantId, entitlement],
    );
  }
  async hasEntitlement(tenantId: string, entitlement: string): Promise<boolean> {
    const rows = await this.db.controlQuery(
      `SELECT 1 FROM entitlements WHERE tenant_id=$1 AND entitlement=$2`,
      [tenantId, entitlement],
    );
    return rows.length > 0;
  }

  // --- installations (per-tenant enablement) -------------------------------
  async enablePlugin(tenantId: string, pluginId: string): Promise<void> {
    await this.db.controlQuery(
      `INSERT INTO plugin_installations (tenant_id, plugin_id, status) VALUES ($1,$2,'enabled')
       ON CONFLICT (tenant_id, plugin_id) DO UPDATE SET status='enabled', enabled_at=now()`,
      [tenantId, pluginId],
    );
  }
  async disablePlugin(tenantId: string, pluginId: string): Promise<void> {
    await this.db.controlQuery(
      `UPDATE plugin_installations SET status='disabled' WHERE tenant_id=$1 AND plugin_id=$2`,
      [tenantId, pluginId],
    );
  }
  async isEnabled(tenantId: string, pluginId: string): Promise<boolean> {
    const rows = await this.db.controlQuery(
      `SELECT 1 FROM plugin_installations WHERE tenant_id=$1 AND plugin_id=$2 AND status='enabled'`,
      [tenantId, pluginId],
    );
    return rows.length > 0;
  }
  async enabledTenantsFor(pluginId: string): Promise<string[]> {
    const rows = await this.db.controlQuery<{ tenant_id: string }>(
      `SELECT tenant_id FROM plugin_installations WHERE plugin_id=$1 AND status='enabled'`,
      [pluginId],
    );
    return rows.map((r) => r.tenant_id);
  }

  // --- users (global identity, Phase 3) ------------------------------------
  // Accounts live in the control plane; each is bound to exactly one tenant via
  // tenant_id, which is what a login uses to route into the right schema.
  async insertUser(id: string, email: string, passwordHash: string, tenantId: string): Promise<void> {
    await this.db.controlQuery(
      `INSERT INTO users (id, email, password_hash, tenant_id) VALUES ($1,$2,$3,$4)
       ON CONFLICT (email) DO NOTHING`,
      [id, email, passwordHash, tenantId],
    );
  }
  // The role NAME is resolved by a LEFT JOIN so a login can stamp it into the JWT.
  private static readonly USER_SELECT =
    `SELECT u.id, u.email, u.password_hash, u.tenant_id, u.role_id, u.created_at, r.name AS role
       FROM users u LEFT JOIN roles r ON r.id = u.role_id`;
  async getUserByEmail(email: string): Promise<UserRow | null> {
    const rows = await this.db.controlQuery<UserRow>(`${ControlPlaneRepo.USER_SELECT} WHERE u.email=$1`, [email]);
    return rows[0] ?? null;
  }
  async getUserById(id: string): Promise<UserRow | null> {
    const rows = await this.db.controlQuery<UserRow>(`${ControlPlaneRepo.USER_SELECT} WHERE u.id=$1`, [id]);
    return rows[0] ?? null;
  }

  // --- roles (RBAC) --------------------------------------------------------
  // Roles are control-plane + tenant-scoped. `name` is unique per tenant. The
  // four DEFAULT_ROLE_NAMES are seeded per tenant with is_default=true and cannot
  // be deleted via the API.

  /** Seed the four system roles for a tenant. Idempotent (ON CONFLICT DO NOTHING). */
  async seedDefaultRoles(tenantId: string): Promise<void> {
    for (const name of DEFAULT_ROLE_NAMES) {
      await this.db.controlQuery(
        `INSERT INTO roles (id, tenant_id, name, is_default) VALUES ($1,$2,$3,true)
         ON CONFLICT (tenant_id, name) DO NOTHING`,
        [uuid(), tenantId, name],
      );
    }
  }

  // Every role read carries userCount (users assigned) — resolved server-side so
  // the gateway gets it "over the bus" without a second round-trip.
  private static readonly ROLE_SELECT =
    `SELECT r.id, r.tenant_id, r.name, r.description, r.is_default,
            (SELECT count(*)::int FROM users u WHERE u.role_id = r.id) AS user_count,
            r.created_at, r.updated_at
       FROM roles r`;

  async listRoles(tenantId: string, search?: string): Promise<RoleRow[]> {
    const params: unknown[] = [tenantId];
    let where = 'WHERE r.tenant_id = $1';
    if (search) {
      params.push(`%${search}%`);
      where += ` AND (r.name ILIKE $${params.length} OR r.description ILIKE $${params.length})`;
    }
    return this.db.controlQuery<RoleRow>(
      `${ControlPlaneRepo.ROLE_SELECT} ${where} ORDER BY r.is_default DESC, r.name ASC`,
      params,
    );
  }
  async getRoleById(tenantId: string, id: string): Promise<RoleRow | null> {
    const rows = await this.db.controlQuery<RoleRow>(
      `${ControlPlaneRepo.ROLE_SELECT} WHERE r.tenant_id=$1 AND r.id=$2`,
      [tenantId, id],
    );
    return rows[0] ?? null;
  }
  async getRoleByName(tenantId: string, name: string): Promise<RoleRow | null> {
    const rows = await this.db.controlQuery<RoleRow>(
      `${ControlPlaneRepo.ROLE_SELECT} WHERE r.tenant_id=$1 AND r.name=$2`,
      [tenantId, name],
    );
    return rows[0] ?? null;
  }

  async createRole(tenantId: string, name: string, description: string | null): Promise<RoleRow> {
    if (await this.getRoleByName(tenantId, name)) {
      throw new Error(`a role named "${name}" already exists`);
    }
    const id = uuid();
    await this.db.controlQuery(
      `INSERT INTO roles (id, tenant_id, name, description) VALUES ($1,$2,$3,$4)`,
      [id, tenantId, name, description],
    );
    return (await this.getRoleById(tenantId, id))!;
  }

  async updateRole(
    tenantId: string,
    id: string,
    patch: { name?: string; description?: string | null },
  ): Promise<RoleRow> {
    // Renaming to a name already used by ANOTHER role in this tenant → conflict.
    if (patch.name !== undefined) {
      const clash = await this.getRoleByName(tenantId, patch.name);
      if (clash && clash.id !== id) throw new Error(`a role named "${patch.name}" already exists`);
    }
    // is_default is deliberately NOT updatable here — the flag is protected.
    const rows = await this.db.controlQuery<{ id: string }>(
      `UPDATE roles
          SET name        = COALESCE($3, name),
              description = CASE WHEN $4::boolean THEN $5 ELSE description END,
              updated_at  = now()
        WHERE tenant_id=$1 AND id=$2
      RETURNING id`,
      [tenantId, id, patch.name ?? null, patch.description !== undefined, patch.description ?? null],
    );
    if (!rows[0]) throw new Error('role not found');
    return (await this.getRoleById(tenantId, id))!;
  }

  async deleteRole(tenantId: string, id: string): Promise<void> {
    const role = await this.getRoleById(tenantId, id);
    if (!role) throw new Error('role not found');
    if (role.is_default) throw new Error('default system roles cannot be deleted');
    if (role.user_count > 0) throw new Error('role is assigned to users and cannot be deleted');
    await this.db.controlQuery(`DELETE FROM roles WHERE tenant_id=$1 AND id=$2`, [tenantId, id]);
  }

  /** Assign (or clear, with roleId=null) a user's role. Both must belong to the tenant. */
  async assignRole(tenantId: string, userId: string, roleId: string | null): Promise<void> {
    const user = await this.getUserById(userId);
    if (!user || user.tenant_id !== tenantId) throw new Error('user not found');
    if (roleId !== null) {
      const role = await this.getRoleById(tenantId, roleId);
      if (!role) throw new Error('role not found');
    }
    await this.db.controlQuery(`UPDATE users SET role_id=$1 WHERE id=$2`, [roleId, userId]);
  }

  /** Convenience for seeding: assign a user the tenant's role of a given name (best-effort). */
  async assignRoleByName(tenantId: string, userId: string, roleName: string): Promise<void> {
    const role = await this.getRoleByName(tenantId, roleName);
    if (role) await this.assignRole(tenantId, userId, role.id);
  }
}
