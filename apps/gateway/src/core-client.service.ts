import { Injectable } from '@nestjs/common';
import { EventBus } from '@eduscola/bus';

/**
 * The gateway's window into the CORE service. Every user/tenant lookup that used
 * to be a direct ControlPlaneRepo (database) call is now an RPC over the bus, so
 * the gateway holds NO database connection and imports NO core code — the two
 * services are independently deployable and talk only over the transport.
 *
 * Method names + return shapes mirror ControlPlaneRepo exactly, so the auth code
 * that consumes this is unchanged apart from the dependency it injects.
 */

/** Row shape returned by the core users table (mirrors core's UserRow). */
export interface UserRecord {
  id: string;
  email: string;
  password_hash: string;
  tenant_id: string | null;
  role_id: string | null;
  role: string | null; // role NAME, resolved by core's LEFT JOIN
  email_verified: boolean;
  mfa_enabled: boolean;
  sessions_valid_after: string | null;
  full_name: string | null;
  /** Microsoft Teams provisioning state (mirrors core's 0018 columns). */
  teams_status: 'pending' | 'active' | 'failed';
  teams_aad_id: string | null;
  teams_error: string | null;
  teams_provisioned_at: string | null;
  created_at: string;
}

/** Outcome of a single Teams provisioning attempt (mirrors core's ProvisionResult). */
export interface TeamsProvisionResult {
  status: 'active' | 'failed' | 'not_configured';
  aadId?: string;
  error?: string;
}
/** Outcome of a tenant-wide Teams sync. */
export interface TeamsSyncSummary {
  total: number;
  active: number;
  failed: number;
  configured: boolean;
}

/** A trusted device entry (mirrors core's TrustedDevice). */
export interface TrustedDevice {
  id: string;
  label?: string;
  fp: string;
  lastSeen: string;
}
/** Row shape returned by the core roles table (mirrors core's RoleRow). */
export interface RoleRecord {
  id: string;
  tenant_id: string;
  name: string;
  description: string | null;
  is_default: boolean;
  permissions: string[] | null;
  user_count: number;
  created_at: string;
  updated_at: string;
}
/** Row shape returned by the core tenants table (mirrors core's TenantRow). */
export interface TenantRecord {
  id: string;
  name: string;
  schema_name: string;
  status: string;
  logo_url?: string | null;
  favicon_url?: string | null;
}

// Control-plane operations are not tenant-scoped; this is a routing placeholder
// only (the core responder subscribes on the wildcard tenant and never uses it).
const CONTROL_TENANT = 'platform';

@Injectable()
export class CoreClient {
  constructor(private readonly bus: EventBus) {}

  private async call(operation: string, payload: Record<string, unknown>): Promise<Record<string, unknown>> {
    const res = await this.bus.request({
      targetPlugin: 'core',
      operation,
      version: 1,
      tenantId: CONTROL_TENANT,
      source: 'gateway',
      payload,
    });
    if (!res.ok) throw new Error(res.error?.message ?? `core.${operation} failed`);
    return res.payload ?? {};
  }

  async getUserByEmail(email: string): Promise<UserRecord | null> {
    return ((await this.call('getUserByEmail', { email })).user as UserRecord | null) ?? null;
  }
  async getUserById(id: string): Promise<UserRecord | null> {
    return ((await this.call('getUserById', { id })).user as UserRecord | null) ?? null;
  }
  async getTenant(id: string): Promise<TenantRecord | null> {
    return ((await this.call('getTenantById', { id })).tenant as TenantRecord | null) ?? null;
  }
  async insertUser(id: string, email: string, passwordHash: string, tenantId: string): Promise<void> {
    await this.call('insertUser', { id, email, passwordHash, tenantId });
  }
  /** Rotate a user's password hash (control-plane). Returns false if id unknown. */
  async updateUserPassword(id: string, passwordHash: string): Promise<boolean> {
    return Boolean((await this.call('updateUserPassword', { id, passwordHash })).updated);
  }
  /** Dispatch an email through core's MailService (Brevo/SMTP/log). Returns whether transported. */
  async sendMail(mail: { to: string; subject: string; text: string; html?: string }): Promise<boolean> {
    return Boolean((await this.call('sendMail', { ...mail })).transported);
  }

  // --- email verification --------------------------------------------------
  /** Mint a 24h token for a user and email the activation link. Returns whether sent. */
  async requestEmailVerification(userId: string): Promise<boolean> {
    return Boolean((await this.call('requestEmailVerification', { userId })).sent);
  }
  /** Redeem a verification token → 'verified' | 'expired' | 'invalid' (+ email on success). */
  async verifyEmail(token: string): Promise<{ result: 'verified' | 'expired' | 'invalid'; email?: string }> {
    return (await this.call('verifyEmail', { token })) as {
      result: 'verified' | 'expired' | 'invalid';
      email?: string;
    };
  }
  /** Rotate + re-send a verification link (silent for unknown/verified accounts). */
  async resendVerification(email: string): Promise<{ sent: boolean; alreadyVerified: boolean }> {
    return (await this.call('resendVerification', { email })) as { sent: boolean; alreadyVerified: boolean };
  }

  // --- MFA + sessions (Phase 2) --------------------------------------------
  async setMfaSecret(userId: string, secret: string): Promise<void> {
    await this.call('setMfaSecret', { userId, secret });
  }
  async getMfaSecret(userId: string): Promise<string | null> {
    return ((await this.call('getMfaSecret', { userId })).secret as string | null) ?? null;
  }
  async enableMfa(userId: string, recoveryHashes: string[]): Promise<void> {
    await this.call('enableMfa', { userId, recoveryHashes });
  }
  async disableMfa(userId: string): Promise<void> {
    await this.call('disableMfa', { userId });
  }
  async getRecoveryHashes(userId: string): Promise<string[]> {
    return ((await this.call('getRecoveryHashes', { userId })).hashes as string[]) ?? [];
  }
  async setRecoveryHashes(userId: string, hashes: string[]): Promise<void> {
    await this.call('setRecoveryHashes', { userId, hashes });
  }
  async getTrustedDevices(userId: string): Promise<TrustedDevice[]> {
    return ((await this.call('getTrustedDevices', { userId })).devices as TrustedDevice[]) ?? [];
  }
  async setTrustedDevices(userId: string, devices: TrustedDevice[]): Promise<void> {
    await this.call('setTrustedDevices', { userId, devices });
  }
  async invalidateSessions(userId: string): Promise<void> {
    await this.call('invalidateSessions', { userId });
  }

  // --- SSO identity (Phase 3) ----------------------------------------------
  async getUserBySso(provider: string, ssoId: string): Promise<UserRecord | null> {
    return ((await this.call('getUserBySso', { provider, ssoId })).user as UserRecord | null) ?? null;
  }
  async setSsoId(userId: string, provider: string, ssoId: string): Promise<void> {
    await this.call('setSsoId', { userId, provider, ssoId });
  }
  async createSsoUser(
    id: string,
    email: string,
    passwordHash: string,
    tenantId: string,
    provider: string,
    ssoId: string,
  ): Promise<void> {
    await this.call('createSsoUser', { id, email, passwordHash, tenantId, provider, ssoId });
  }

  /** Self-service: create a new organization + its first Admin user (atomic in core). */
  async createTenantWithAdmin(params: {
    tenantName: string;
    tenantCode: string;
    email: string;
    passwordHash: string;
    userId: string;
    userFullName?: string;
    timezone?: string;
    // Enhanced registration (optional — the minimal payload omits all of these).
    phone?: string;
    orgType?: string;
    country?: string;
    language?: string;
    contactPerson?: string;
    termsAcceptedAt?: string;
    privacyAcceptedAt?: string;
  }): Promise<{ tenantId: string; userId: string; role: string }> {
    const res = await this.call('createTenantWithAdmin', { ...params });
    return res as { tenantId: string; userId: string; role: string };
  }

  // --- roles (RBAC) --------------------------------------------------------
  // These ARE tenant-scoped: the core RPC reads req.tenantId to scope the query,
  // so we pass the caller's real tenant (not the 'platform' routing placeholder).
  private async callTenant(
    operation: string,
    tenantId: string,
    payload: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const res = await this.bus.request({
      targetPlugin: 'core',
      operation,
      version: 1,
      tenantId,
      source: 'gateway',
      payload,
    });
    if (!res.ok) throw new Error(res.error?.message ?? `core.${operation} failed`);
    return res.payload ?? {};
  }

  async listRoles(tenantId: string, search?: string): Promise<RoleRecord[]> {
    return ((await this.callTenant('listRoles', tenantId, search ? { search } : {})).roles as RoleRecord[]) ?? [];
  }
  async getRoleById(tenantId: string, id: string): Promise<RoleRecord | null> {
    return ((await this.callTenant('getRoleById', tenantId, { id })).role as RoleRecord | null) ?? null;
  }
  async getRoleByName(tenantId: string, name: string): Promise<RoleRecord | null> {
    return ((await this.callTenant('getRoleByName', tenantId, { name })).role as RoleRecord | null) ?? null;
  }
  async createRole(tenantId: string, name: string, description: string | null): Promise<RoleRecord> {
    return (await this.callTenant('createRole', tenantId, { name, description })).role as RoleRecord;
  }
  async updateRole(
    tenantId: string,
    id: string,
    patch: { name?: string; description?: string | null; permissions?: string[] | null },
  ): Promise<RoleRecord> {
    return (await this.callTenant('updateRole', tenantId, { id, ...patch })).role as RoleRecord;
  }
  async deleteRole(tenantId: string, id: string): Promise<void> {
    await this.callTenant('deleteRole', tenantId, { id });
  }
  async assignRole(tenantId: string, userId: string, roleId: string | null): Promise<UserRecord | null> {
    return ((await this.callTenant('assignRole', tenantId, { userId, roleId })).user as UserRecord | null) ?? null;
  }
  async assignRoleByName(tenantId: string, userId: string, roleName: string): Promise<void> {
    const role = (await this.listRoles(tenantId)).find((r) => r.name === roleName);
    if (role) await this.assignRole(tenantId, userId, role.id);
  }

  // --- user management + Teams provisioning — tenant-scoped ----------------
  async listUsers(tenantId: string): Promise<UserRecord[]> {
    return ((await this.callTenant('listUsers', tenantId, {})).users as UserRecord[]) ?? [];
  }
  /** Whether the platform-level Teams (Microsoft Graph) integration is configured. */
  async teamsConfigured(tenantId: string): Promise<boolean> {
    return Boolean((await this.callTenant('teamsConfig', tenantId, {})).configured);
  }
  /** (Re-)provision one user's Teams account now; returns the outcome + fresh row. */
  async teamsProvision(
    tenantId: string,
    userId: string,
  ): Promise<{ result: TeamsProvisionResult; user: UserRecord | null }> {
    const payload = await this.callTenant('teamsProvision', tenantId, { userId });
    return { result: payload.result as TeamsProvisionResult, user: (payload.user as UserRecord | null) ?? null };
  }
  /** Bulk-provision every not-yet-active user of the tenant. */
  async teamsSyncAll(tenantId: string): Promise<TeamsSyncSummary> {
    return (await this.callTenant('teamsSyncAll', tenantId, {})).summary as TeamsSyncSummary;
  }

  // --- branding (white-label) — tenant-scoped ------------------------------
  async getTenantBranding(tenantId: string): Promise<TenantRecord | null> {
    return ((await this.callTenant('getTenantBranding', tenantId, {})).tenant as TenantRecord | null) ?? null;
  }
  async updateTenantBranding(
    tenantId: string,
    patch: { logoUrl?: string | null; faviconUrl?: string | null },
  ): Promise<TenantRecord> {
    return (await this.callTenant('updateTenantBranding', tenantId, patch)).tenant as TenantRecord;
  }

  // --- subscriptions — tenant-scoped ---------------------------------------
  async getSubscription(tenantId: string): Promise<SubscriptionRecord> {
    return (await this.callTenant('getSubscription', tenantId, {})).subscription as SubscriptionRecord;
  }
  async updateSubscription(tenantId: string, tier: string): Promise<TenantRecord> {
    return (await this.callTenant('updateSubscription', tenantId, { tier })).tenant as TenantRecord;
  }
  async checkFeature(tenantId: string, feature: string): Promise<boolean> {
    return Boolean((await this.callTenant('checkFeature', tenantId, { feature })).allowed);
  }
  async checkLimits(tenantId: string): Promise<LimitsRecord> {
    return (await this.callTenant('checkLimits', tenantId, {})).limits as LimitsRecord;
  }
}

/** Subscription shape returned by core.getSubscription (mirrors SubscriptionResponse). */
export interface SubscriptionRecord {
  tier: string;
  features: string[];
  limits: { maxStudents: number | null; maxTeachers: number | null; maxClasses: number | null };
  expiresAt: string | null;
}
/** Usage-vs-limits shape returned by core.checkLimits. */
export interface LimitsRecord {
  studentCount: number;
  teacherCount: number;
  classCount: number;
  maxStudents: number | null;
  maxTeachers: number | null;
  maxClasses: number | null;
  withinLimits: boolean;
}
