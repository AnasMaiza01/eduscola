import { z } from 'zod';
import { SUBSCRIPTION_TIERS } from './subscription';
import { ISO_COUNTRY_CODES, ORG_TYPES, REGISTRATION_LANGUAGES, tenantCodeInput } from './registration';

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
  // 'deleted' = inside the 15-day undo window or awaiting purge; 'active' and
  // 'suspended' never include a deleted organisation.
  status: z.enum(['active', 'suspended', 'deleted']).optional(),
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
  /** Soft-delete lifecycle (0035): a deleted tenant's state wins over suspension.
   *  `deleted_pending` = inside the 15-day undo window (see `daysRemaining`);
   *  `deleted_expired` = past it, the daily purge will drop the data. */
  status: 'active' | 'suspended' | 'deleted_pending' | 'deleted_expired';
  /** Set once an operator deleted the organization (0035); null = live. */
  deletedAt: string | null;
  deleteExpiresAt: string | null;
  /** The acting super admin (users.id) who deleted the organization. */
  deletedBy: string | null;
  /** Whole days left before the purge erases the tenant; null when not deleted. */
  daysRemaining: number | null;
  userCount: number;
  createdAt: string;
  updatedAt: string | null;
  /** White-label logo (data: URI), or null until the tenant's Admin uploads one — see @eduscola/contracts branding.ts. */
  logoUrl: string | null;  /** Bytes the tenant's data occupies in Postgres (its schema + per-year
   *  schemas, indexes included). Filled by the list and detail reads only;
   *  null elsewhere or once the schema is purged. */
  dbSizeBytes: number | null;
}

/** DELETE /admin/tenants/:id — the undo window timestamps, as specified. */
export interface DeleteTenantResult {
  id: string;
  deleted_at: string;
  delete_expires_at: string;
}

/** POST /admin/tenants/:id/restore — the instant the tenant came back. */
export interface RestoreTenantResult {
  id: string;
  restored_at: string;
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

/**
 * Super-admin tenant provisioning. The platform owner creates a NEW organisation
 * and its first Admin on the prospect's behalf — the same provisioning path the
 * self-service wizard uses, minus the password field: the gateway mints a
 * temporary password instead (returned once + emailed best-effort).
 *
 * The prospect never accepted terms/privacy here (the ADMIN is acting, not
 * them), so those stay NULL — never claimed as accepted.
 */
export const AdminCreateTenantSchema = z.object({
  tenantName: z.string().trim().min(1).max(200),
  tenantCode: tenantCodeInput(2, 40),
  /** The new tenant's first Admin. */
  email: z.string().trim().toLowerCase().email().max(200),
  userFullName: z.string().trim().min(1).max(200).optional(),
  phone: z.string().trim().min(3).max(40).optional(),
  orgType: z.enum(ORG_TYPES).optional(),
  country: z
    .string()
    .trim()
    .toUpperCase()
    .refine((c) => ISO_COUNTRY_CODES.includes(c), 'country must be an ISO 3166-1 alpha-2 code')
    .optional(),
  language: z.enum(REGISTRATION_LANGUAGES).optional(),
  contactPerson: z.string().trim().min(1).max(200).optional(),
  timezone: z.string().trim().min(1).max(100).optional(),
});
export type AdminCreateTenantDto = z.infer<typeof AdminCreateTenantSchema>;

/** Result of provisioning a tenant as a super admin. `temporaryPassword` is
 *  the prospect's first password, shown ONCE; `emailed` reports whether the
 *  best-effort credential email was sent. */
export interface AdminCreateTenantResult {
  tenantId: string;
  code: string;
  name: string;
  adminEmail: string;
  /**
   * The password the Admin was given. Also set for an `attachedExisting`
   * account — its previous password is REPLACED. NULL only when that rotation
   * failed, so the account keeps its old password and showing a new one would
   * hand the operator a credential that does not work.
   */
  temporaryPassword: string | null;
  /** Where the Admin signs in (the tenant's own host when subdomains are live). */
  loginUrl: string;
  attachedExisting: boolean;
  emailed: boolean;
}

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
  /** How many schools this account belongs to (the list shows only the home one). */
  schoolCount?: number;
  /** Every school the account belongs to — only on GET /admin/users/:id. */
  memberships?: UserMembership[];
}

export interface UserMembership {
  tenantId: string;
  tenantName: string;
  role: string | null;
  isHome: boolean;
  joinedAt: string;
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

const AuditDayFilter = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'dates must be YYYY-MM-DD')
  .refine((v) => !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().startsWith(v), 'not a valid date')
  .optional();

export const ListAuditSchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(100),
  offset: z.coerce.number().int().min(0).default(0),
  // Query params arrive as strings; z.coerce.boolean() would treat 'false' as
  // true, so parse the literal and test against 'false' at the boundary.
  excludeTechnical: z.enum(['true', 'false']).default('true'),
  // Optional filters. Text ones are case-insensitive "contains" matches; the
  // dates are calendar days (inclusive) in YYYY-MM-DD.
  actor: z.string().trim().max(120).optional(),
  action: z.string().trim().max(120).optional(),
  target: z.string().trim().max(120).optional(),
  from: AuditDayFilter,
  to: AuditDayFilter,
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
