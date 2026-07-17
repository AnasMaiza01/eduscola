import { z } from 'zod';
import { SUBSCRIPTION_TIERS } from './subscription';

/**
 * Super Admin backoffice contracts — the platform-owner control panel.
 *
 * These are CROSS-TENANT: they let a platform owner (users.is_super_admin) list
 * and manage every tenant and user, change subscriptions, and read platform
 * health/stats/audit. They live in the control plane, never in a tenant plugin.
 *
 * The DTOs are the wire-input schemas (validated at the gateway with safeParse);
 * the *Response interfaces are the read models the gateway returns to the admin
 * SPA. Note this platform has no separate tenant "code" column — a tenant's `id`
 * IS its DNS-safe code — and no generic `updated_at`, so `updatedAt` surfaces
 * the latest mutation timestamp we actually track (or null).
 */

// ---------------------------------------------------------------------------
// Tenant management
// ---------------------------------------------------------------------------

export const ListTenantsSchema = z.object({
  search: z.string().trim().max(200).optional(),
  status: z.enum(['active', 'suspended']).optional(),
  tier: z.enum(SUBSCRIPTION_TIERS).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});
export type ListTenantsDto = z.infer<typeof ListTenantsSchema>;

export interface TenantResponse {
  id: string;
  code: string; // same value as id here (the tenant's DNS-safe code)
  name: string;
  type: string | null; // org_type
  country: string | null;
  timezone: string;
  language: string | null;
  subscriptionTier: string;
  subscriptionStatus: string; // tenants.status ('active' by default)
  isSuspended: boolean;
  userCount: number;
  createdAt: string;
  updatedAt: string | null;
}

export interface ListTenantsResult {
  tenants: TenantResponse[];
  total: number;
  limit: number;
  offset: number;
}

export const SuspendTenantSchema = z.object({
  reason: z.string().trim().max(500).optional(),
});
export type SuspendTenantDto = z.infer<typeof SuspendTenantSchema>;

export const UpdateTenantSubscriptionSchema = z.object({
  tier: z.enum(SUBSCRIPTION_TIERS),
});
export type UpdateTenantSubscriptionDto = z.infer<typeof UpdateTenantSubscriptionSchema>;

export interface TenantUsageResponse {
  tenantId: string;
  userCount: number;
  studentCount: number;
  teacherCount: number;
  classCount: number;
  subscriptionTier: string;
  limits: {
    maxStudents: number | null;
    maxTeachers: number | null;
    maxClasses: number | null;
  };
}

// ---------------------------------------------------------------------------
// User management
// ---------------------------------------------------------------------------

export const ListAllUsersSchema = z.object({
  search: z.string().trim().max(200).optional(),
  tenantId: z.string().trim().max(64).optional(),
  status: z.enum(['active', 'suspended']).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});
export type ListAllUsersDto = z.infer<typeof ListAllUsersSchema>;

export interface UserResponse {
  id: string;
  email: string;
  fullName: string | null;
  tenantId: string | null;
  tenantName: string | null;
  role: string | null;
  emailVerified: boolean;
  mfaEnabled: boolean;
  teamsStatus: string | null;
  isSuperAdmin: boolean;
  isSuspended: boolean;
  createdAt: string;
  updatedAt: string | null;
}

export interface ListUsersResult {
  users: UserResponse[];
  total: number;
  limit: number;
  offset: number;
}

export const SuspendUserSchema = z.object({
  reason: z.string().trim().max(500).optional(),
});
export type SuspendUserDto = z.infer<typeof SuspendUserSchema>;

/**
 * The temp password is returned ONCE to the super admin (and best-effort
 * emailed). It is never stored in plaintext — only its Argon2 hash is written.
 */
export interface ResetPasswordResponse {
  userId: string;
  email: string;
  temporaryPassword: string;
  emailed: boolean;
}

// ---------------------------------------------------------------------------
// System health / stats / audit
// ---------------------------------------------------------------------------

/** 'not_configured' is distinct from 'down': an absent optional service (NATS
 *  on the in-memory bus, Redis) is not a failure and must not degrade health. */
export type ServiceStatus = 'up' | 'down' | 'not_configured';

export interface SystemHealthResponse {
  status: 'ok' | 'degraded' | 'down';
  services: {
    gateway: ServiceStatus;
    core: ServiceStatus;
    database: ServiceStatus;
    nats: ServiceStatus;
    redis?: ServiceStatus;
  };
  checkedAt: string;
}

export interface SystemStatsResponse {
  totalTenants: number;
  suspendedTenants: number;
  totalUsers: number;
  suspendedUsers: number;
  superAdmins: number;
  tenantsByTier: Record<string, number>;
}

export interface SuperAdminAuditEntry {
  id: string;
  actorUserId: string | null;
  actorEmail: string | null;
  action: string;
  targetType: string | null;
  targetId: string | null;
  tenantId: string | null;
  detail: Record<string, unknown> | null;
  createdAt: string;
}

export const ListAuditSchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(100),
  offset: z.coerce.number().int().min(0).default(0),
});
export type ListAuditDto = z.infer<typeof ListAuditSchema>;

export interface ListAuditResult {
  entries: SuperAdminAuditEntry[];
  total: number;
  limit: number;
  offset: number;
}

// ---------------------------------------------------------------------------
// Cross-tenant feedback (backoffice triage of the per-tenant problem reports)
// ---------------------------------------------------------------------------

export const ListFeedbackSchema = z.object({
  /** Free-text search across description, reporter, tenant name/code, and page. */
  search: z.string().trim().max(200).optional(),
  tenantId: z.string().trim().max(64).optional(),
  status: z.string().trim().max(32).optional(),
  /** bug | display | other */
  type: z.string().trim().max(32).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});
export type ListFeedbackDto = z.infer<typeof ListFeedbackSchema>;

/**
 * A feedback report as seen by a platform owner. The reporter is resolved from
 * the control-plane users table. The screenshot itself (a heavy data URI) is NOT
 * shipped in the list — only a `hasScreenshot` flag.
 */
export interface AdminFeedbackItem {
  id: string;
  tenantId: string;
  tenantName: string | null;
  type: string;
  description: string;
  pageUrl: string | null;
  hasScreenshot: boolean;
  /** Only populated by the single-item detail endpoint (heavy data URI). */
  screenshotUrl?: string | null;
  status: string;
  resolutionLog: string | null;
  reporterUserId: string | null;
  reporterEmail: string | null;
  createdAt: string;
  updatedAt: string;
}
export interface ListFeedbackResult {
  items: AdminFeedbackItem[];
  total: number;
  limit: number;
  offset: number;
  /** Tally by status across the whole (tenant-filtered) set — powers the summary
   *  strip; NOT narrowed by the active status filter. */
  statusCounts: Record<string, number>;
}
