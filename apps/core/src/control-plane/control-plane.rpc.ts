import { Injectable, OnModuleInit } from '@nestjs/common';
import {
  RequestEnvelope,
  ResponseEnvelope,
  SubscriptionTier,
  TenantResponse,
  UserResponse,
  SuperAdminAuditEntry,
  RolePermissions,
  LeadResponse,
  CmsDocument,
  CmsRevision,
  CmsMedia,
  SiteAnalyticsSummary,
  SubscriptionRequestResponse,
  AppIconKind,
  isAppIconKind,
  isStoredStudentPhoto,
} from '@eduscola/contracts';
import { EventBus, LoggerService, deploymentMode, jobWorkerStatus, verifyStoredFileToken } from '@eduscola/bus';
import { v4 as uuid } from 'uuid';
import {
  ControlPlaneRepo, TenantRow, UserRow, SuperAdminAuditRow, LeadRow, NewLead,
  CmsDocumentRow, CmsRevisionRow, CmsMediaRow, NewCmsDocument, SubscriptionRequestRow,
} from './control-plane.repo';
import { ProvisioningService } from '../tenancy/provisioning.service';
import { CACHE_TTL, TenantCacheService } from '../cache/cache.service';
import { TeamsProvisioningService } from '../teams/teams-provisioning.service';
import { PluginRuntime } from '../plugins/plugin-runtime.service';
import { generateAppIcons } from '../branding/app-icons';
import { LocalSetupService } from '../setup/local-setup.service';
import { LocalWorkerService } from '../jobs/local-worker.service';
import { readStoredObject, storageDriverName } from '../lib/storage';

/**
 * Today's date in the SERVER's local timezone, as YYYY-MM-DD.
 *
 * NOT `toISOString().slice(0, 10)`, which yields the UTC date. `site_events.created_at`
 * is written by Postgres `now()` and the dashboard query casts the bounds with
 * `$1::date`, both of which resolve in the session timezone — so a UTC "today"
 * silently asks for the wrong day for every operator east of Greenwich between
 * midnight UTC and local midnight. On a UTC+2 host that is a two-hour window
 * each night in which the dashboard reports yesterday's traffic as today's.
 */
function localDay(offsetDays = 0): string {
  const d = new Date(Date.now() + offsetDays * 86_400_000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Normalise a timestamptz (pg may hand back a Date) to an ISO string, or null. */
function iso(v: string | null): string | null {
  if (v == null) return null;
  const t = new Date(v).getTime();
  return Number.isNaN(t) ? null : new Date(t).toISOString();
}
/** Most-recent non-null timestamp among the given values (the "updatedAt" proxy). */
function latestOf(...vals: (string | null)[]): string | null {
  const times = vals.filter((v): v is string => v != null).map((v) => new Date(v).getTime()).filter((t) => !Number.isNaN(t));
  return times.length ? new Date(Math.max(...times)).toISOString() : null;
}
/** Coerce any timestamp shape (Date over the in-memory bus, string over NATS) to ISO. */
function toIso(v: unknown): string {
  const d = new Date(v as string | number | Date);
  return Number.isNaN(d.getTime()) ? new Date(0).toISOString() : d.toISOString();
}
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Read the acting super admin from an RPC payload (stamped by the gateway). */
function actorOf(p: Record<string, unknown>): { actorUserId: string | null; actorEmail: string | null } {
  return {
    actorUserId: p.actorUserId ? String(p.actorUserId) : null,
    actorEmail: p.actorEmail ? String(p.actorEmail) : null,
  };
}

function toTenantResponse(row: TenantRow, userCount: number, dbSizeBytes: number | null = null): TenantResponse {
  return {
    id: row.id,
    code: row.id, // no separate code column — the tenant id IS its DNS-safe code
    name: row.name,
    type: row.org_type,
    country: row.country,
    timezone: row.timezone,
    language: row.language,
    subscriptionTier: row.subscription_tier,
    subscriptionStatus: row.status,
    isSuspended: row.is_suspended,
    // Tenant soft-delete (0035): a deleted tenant's status reflects its window
    // FIRST (an erased organisation is neither active nor merely suspended);
    // otherwise the existing suspension state wins.
    status:
      row.deleted_at == null
        ? (row.is_suspended ? 'suspended' : 'active')
        : row.delete_expires_at != null && new Date(row.delete_expires_at).getTime() < Date.now()
          ? 'deleted_expired'
          : 'deleted_pending',
    deletedAt: iso(row.deleted_at),
    deleteExpiresAt: iso(row.delete_expires_at),
    deletedBy: row.deleted_by,
    daysRemaining:
      row.deleted_at != null && row.delete_expires_at != null
        ? Math.max(0, Math.ceil((new Date(row.delete_expires_at).getTime() - Date.now()) / 86_400_000))
        : null,
    userCount,
    createdAt: iso(row.created_at) ?? new Date(0).toISOString(),
    updatedAt: latestOf(row.subscription_updated_at, row.suspended_at, row.deleted_at),
    logoUrl: row.logo_url,
    dbSizeBytes,
  };
}
function toUserResponse(row: UserRow & { tenant_name: string | null; school_count?: number }): UserResponse {
  return {
    id: row.id,
    email: row.email,
    fullName: row.full_name,
    tenantId: row.tenant_id,
    tenantName: row.tenant_name,
    role: row.role,
    emailVerified: row.email_verified,
    mfaEnabled: row.mfa_enabled,
    teamsStatus: row.teams_status,
    isSuperAdmin: row.is_super_admin,
    isSuspended: row.is_suspended,
    createdAt: iso(row.created_at) ?? new Date(0).toISOString(),
    updatedAt: latestOf(row.suspended_at),
    ...(row.school_count !== undefined ? { schoolCount: row.school_count } : {}),
  };
}
/** A `leads` row → the LeadResponse wire shape (name/phone already decrypted). */
function toLeadResponse(row: LeadRow): LeadResponse {
  return {
    id: String(row.id),
    kind: row.kind as LeadResponse['kind'],
    name: row.name,
    email: row.email,
    phone: row.phone,
    organization: row.organization,
    jobTitle: row.job_title,
    country: row.country,
    message: row.message,
    details: (row.details ?? {}) as LeadResponse['details'],
    // The five utm_* columns collapse back into one object; absent keys are
    // omitted rather than sent as nulls, so `utm` is `{}` for direct traffic.
    utm: Object.fromEntries(
      (
        [
          ['source', row.utm_source],
          ['medium', row.utm_medium],
          ['campaign', row.utm_campaign],
          ['term', row.utm_term],
          ['content', row.utm_content],
        ] as const
      ).filter(([, v]) => v != null),
    ) as LeadResponse['utm'],
    pageUrl: row.page_url,
    status: row.status as LeadResponse['status'],
    notes: row.notes,
    consentAt: iso(row.consent_at),
    createdAt: iso(row.created_at) ?? new Date(0).toISOString(),
    updatedAt: iso(row.updated_at) ?? new Date(0).toISOString(),
  };
}

/** A `subscription_requests` row → the wire shape. */
function toSubscriptionRequest(row: SubscriptionRequestRow): SubscriptionRequestResponse {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    tenantName: row.tenant_name ?? null,
    currentTier: row.current_tier,
    requestedTier: row.requested_tier,
    status: row.status as SubscriptionRequestResponse['status'],
    message: row.message,
    requestedBy: row.requested_by,
    requestedByEmail: row.requested_by_email ?? null,
    requestedAt: iso(row.requested_at) ?? new Date(0).toISOString(),
    reviewedBy: row.reviewed_by,
    reviewedByEmail: row.reviewed_by_email ?? null,
    reviewedAt: iso(row.reviewed_at),
    reviewNote: row.review_note,
  };
}

/** A `cms_documents` row → the wire shape. */
function toCmsDocument(row: CmsDocumentRow): CmsDocument {
  return {
    id: String(row.id),
    kind: row.kind as CmsDocument['kind'],
    slug: row.slug,
    locale: row.locale as CmsDocument['locale'],
    title: row.title,
    data: (row.data ?? {}) as CmsDocument['data'],
    seo: (row.seo ?? {}) as CmsDocument['seo'],
    status: row.status as CmsDocument['status'],
    position: row.position,
    version: row.version,
    publishedAt: iso(row.published_at),
    updatedBy: row.updated_by,
    createdAt: iso(row.created_at) ?? new Date(0).toISOString(),
    updatedAt: iso(row.updated_at) ?? new Date(0).toISOString(),
  };
}

function toCmsRevision(row: CmsRevisionRow): CmsRevision {
  return {
    id: String(row.id),
    documentId: String(row.document_id),
    version: row.version,
    title: row.title,
    data: (row.data ?? {}) as CmsRevision['data'],
    seo: (row.seo ?? {}) as CmsRevision['seo'],
    status: row.status as CmsRevision['status'],
    note: row.note,
    authorEmail: row.author_email,
    createdAt: iso(row.created_at) ?? new Date(0).toISOString(),
  };
}

/**
 * `withData` controls whether the base64 payload travels. Lists omit it: a
 * library of 200 images is megabytes over the bus for a page that only needs
 * filenames and thumbnails-by-id.
 */
function toCmsMedia(row: CmsMediaRow, withData: boolean): CmsMedia {
  return {
    id: String(row.id),
    filename: row.filename,
    mimeType: row.mime_type,
    ...(withData ? { dataUri: row.data_uri } : {}),
    alt: row.alt,
    sizeBytes: row.size_bytes,
    uploadedBy: row.uploaded_by,
    createdAt: iso(row.created_at) ?? new Date(0).toISOString(),
  };
}

function toAuditEntry(row: SuperAdminAuditRow): SuperAdminAuditEntry {
  return {
    id: String(row.id),
    actorUserId: row.actor_user_id,
    actorEmail: row.actor_email,
    action: row.action,
    targetType: row.target_type,
    targetId: row.target_id,
    tenantId: row.tenant_id,
    detail: row.detail,
    createdAt: iso(row.created_at) ?? new Date(0).toISOString(),
  };
}

/**
 * Control-plane RPC surface (microservices seam).
 *
 * Exposes the exact ControlPlaneRepo methods the gateway needs — user + tenant
 * lookups/writes — as RPC operations over the bus, under the synthetic plugin
 * id "core". The gateway calls these instead of importing ControlPlaneRepo, so
 * it never touches the database and the two services stay independently
 * deployable. Same repo, same data shapes as a direct call.
 *
 *   core.getAccount(email,tenantId)             → { user } (the address's account in ONE school)
 *   core.listAccountsByEmail(email)             → { users } (all schools; main-site sign-in and reset only)
 *   core.getUserById(id)                        → { user }
 *   core.getTenantById(id)                      → { tenant }
 *   core.insertUser(id,email,passwordHash,tenantId) → {}
 *
 * These are control-plane (not tenant-scoped) operations; the request tenantId
 * is a routing placeholder ("platform") and is never used for schema routing.
 */
@Injectable()
export class ControlPlaneRpc implements OnModuleInit {
  private readonly log;

  constructor(
    private readonly bus: EventBus,
    private readonly repo: ControlPlaneRepo,
    private readonly provisioning: ProvisioningService,
    private readonly cache: TenantCacheService,
    private readonly teams: TeamsProvisioningService,
    private readonly plugins: PluginRuntime,
    private readonly localSetup: LocalSetupService,
    private readonly localWorker: LocalWorkerService,
    logger: LoggerService,
  ) {
    this.log = logger.forComponent('control-plane-rpc');
  }

  /** In-flight icon generations, keyed `tenant:version` (see getTenantAppIcon). */
  private readonly appIconJobs = new Map<string, Promise<Record<AppIconKind, Buffer> | null>>();

  async onModuleInit(): Promise<void> {
    await this.bus.respond('core', 'getAccount', 1, (req) =>
      this.handle(req, async (p) => ({ user: await this.repo.getAccount(String(p.email), String(p.tenantId)) })),
    );
    await this.bus.respond('core', 'listAccountsByEmail', 1, (req) =>
      this.handle(req, async (p) => ({ users: await this.repo.listAccountsByEmail(String(p.email)) })),
    );
    await this.bus.respond('core', 'getUserById', 1, (req) =>
      this.handle(req, async (p) => ({ user: await this.repo.getUserById(String(p.id)) })),
    );
    // Tenant config (name/timezone/branding/tier row) — cached 5 min. A null
    // row is NEVER cached: pre-registration lookups must not mask a tenant
    // created moments later.
    await this.bus.respond('core', 'getTenantById', 1, (req) =>
      this.handle(req, async (p) => ({
        tenant:
          (await this.cache.getOrSet(String(p.id), 'tenant', CACHE_TTL.tenantConfig, async () =>
            (await this.repo.getTenant(String(p.id))) ?? undefined,
          )) ?? null,
      })),
    );
    await this.bus.respond('core', 'insertUser', 1, (req) =>
      this.handle(req, async (p) => {
        await this.repo.insertUser(
          String(p.id),
          String(p.email),
          String(p.passwordHash),
          String(p.tenantId),
          p.fullName != null ? String(p.fullName) : undefined,
        );
        // Teams account provisioning is best-effort and must never delay or
        // fail user creation (no-op when the integration isn't configured).
        this.teams.provisionInBackground(String(p.id));
        return {};
      }),
    );
    await this.bus.respond('core', 'updateUserPassword', 1, (req) =>
      this.handle(req, async (p) => ({
        updated: await this.repo.updateUserPassword(String(p.id), String(p.passwordHash)),
      })),
    );

    // --- tenant plugin marketplace -----------------------------------------
    await this.bus.respond('core', 'marketplaceList', 1, (req) =>
      this.handle(req, async () => ({ plugins: await this.plugins.marketplaceForTenant(req.tenantId) })),
    );
    const lifecycle = (
      req: RequestEnvelope,
      payload: Record<string, unknown>,
      operation: 'install' | 'activate' | 'deactivate' | 'configure' | 'update' | 'uninstall',
      action: (tenantId: string, pluginId: string) => Promise<void>,
    ) => this.handle(req, async (p) => {
      const tenantId = req.tenantId;
      const pluginId = String(p.pluginId);
      if (!(await this.repo.getPlugin(pluginId))) throw new Error(`Plugin "${pluginId}" is not available`);
      try {
        await action(tenantId, pluginId);
      } catch (error) {
        await this.repo.recordPluginLifecycleOperation({
          tenantId, pluginId, operation, status: 'failed',
          ...actorOf(payload), detail: (error as Error).message,
        });
        throw error;
      }
      await this.repo.recordPluginLifecycleOperation({
        tenantId, pluginId, operation, status: 'succeeded', ...actorOf(payload),
      });
      return {};
    });
    await this.bus.respond('core', 'marketplaceInstall', 1, (req) =>
      lifecycle(req, req.payload, 'install', (tenantId, pluginId) => this.plugins.installForTenant(tenantId, pluginId)),
    );
    await this.bus.respond('core', 'marketplaceActivate', 1, (req) =>
      lifecycle(req, req.payload, 'activate', (tenantId, pluginId) => this.plugins.activateForTenant(tenantId, pluginId)),
    );
    await this.bus.respond('core', 'marketplaceDeactivate', 1, (req) =>
      lifecycle(req, req.payload, 'deactivate', (tenantId, pluginId) => this.plugins.disableForTenant(tenantId, pluginId)),
    );
    await this.bus.respond('core', 'marketplaceConfigure', 1, (req) =>
      lifecycle(req, req.payload, 'configure', (tenantId, pluginId) =>
        this.plugins.configureForTenant(tenantId, pluginId, req.payload.configuration)),
    );
    await this.bus.respond('core', 'marketplaceUpdate', 1, (req) =>
      lifecycle(req, req.payload, 'update', (tenantId, pluginId) => this.plugins.updateForTenant(tenantId, pluginId)),
    );
    await this.bus.respond('core', 'marketplaceUninstall', 1, (req) =>
      lifecycle(req, req.payload, 'uninstall', (tenantId, pluginId) => this.plugins.uninstallForTenant(tenantId, pluginId)),
    );

    // Fail-closed read: null for a school the account does not belong to, else
    // the account with the role it holds there, which is what lands in the JWT.
    await this.bus.respond('core', 'getUserForTenant', 1, (req) =>
      this.handle(req, async (p) => ({
        user: await this.repo.getUserForTenant(String(p.userId), String(p.tenantId)),
      })),
    );
    // --- MFA + sessions (Phase 2), control-plane, keyed by userId ------------
    await this.bus.respond('core', 'setMfaSecret', 1, (req) =>
      this.handle(req, async (p) => {
        await this.repo.setMfaSecret(String(p.userId), String(p.secret));
        return {};
      }),
    );
    await this.bus.respond('core', 'getMfaSecret', 1, (req) =>
      this.handle(req, async (p) => ({ secret: await this.repo.getMfaSecret(String(p.userId)) })),
    );
    await this.bus.respond('core', 'enableMfa', 1, (req) =>
      this.handle(req, async (p) => {
        await this.repo.enableMfa(String(p.userId), (p.recoveryHashes as string[]) ?? []);
        return {};
      }),
    );
    await this.bus.respond('core', 'disableMfa', 1, (req) =>
      this.handle(req, async (p) => {
        await this.repo.disableMfa(String(p.userId));
        return {};
      }),
    );
    await this.bus.respond('core', 'getRecoveryHashes', 1, (req) =>
      this.handle(req, async (p) => ({ hashes: await this.repo.getRecoveryHashes(String(p.userId)) })),
    );
    await this.bus.respond('core', 'setRecoveryHashes', 1, (req) =>
      this.handle(req, async (p) => {
        await this.repo.setRecoveryHashes(String(p.userId), (p.hashes as string[]) ?? []);
        return {};
      }),
    );
    await this.bus.respond('core', 'getTrustedDevices', 1, (req) =>
      this.handle(req, async (p) => ({ devices: await this.repo.getTrustedDevices(String(p.userId)) })),
    );
    await this.bus.respond('core', 'setTrustedDevices', 1, (req) =>
      this.handle(req, async (p) => {
        await this.repo.setTrustedDevices(String(p.userId), (p.devices as never[]) ?? []);
        return {};
      }),
    );
    await this.bus.respond('core', 'invalidateSessions', 1, (req) =>
      this.handle(req, async (p) => {
        await this.repo.invalidateSessions(String(p.userId));
        return {};
      }),
    );

    // --- SSO identity (Phase 3), control-plane -------------------------------
    await this.bus.respond('core', 'getUserBySso', 1, (req) =>
      this.handle(req, async (p) => ({ user: await this.repo.getUserBySso(String(p.provider), String(p.ssoId), p.tenantId != null ? String(p.tenantId) : null) })),
    );
    await this.bus.respond('core', 'setSsoId', 1, (req) =>
      this.handle(req, async (p) => {
        await this.repo.setSsoId(String(p.userId), String(p.provider), String(p.ssoId));
        return {};
      }),
    );
    await this.bus.respond('core', 'createSsoUser', 1, (req) =>
      this.handle(req, async (p) => {
        await this.repo.createSsoUser(
          String(p.id),
          String(p.email),
          String(p.passwordHash),
          String(p.tenantId),
          String(p.provider),
          String(p.ssoId),
        );
        this.teams.provisionInBackground(String(p.id));
        return {};
      }),
    );
    // Self-service registration: create a NEW organization + its first Admin user,
    // atomically (rolls back on any failure). Control-plane op (tenant doesn't
    // exist yet), so the request tenantId is the 'platform' routing placeholder.
    await this.bus.respond('core', 'createTenantWithAdmin', 1, (req) =>
      this.handle(req, async (p) => {
        // Every field is re-marshalled by name — a field missing HERE is
        // silently dropped in transit, with no type error to catch it.
        const str = (v: unknown): string | undefined => (v != null ? String(v) : undefined);
        const result = await this.provisioning.createTenantWithAdmin({
          tenantName: String(p.tenantName),
          tenantCode: String(p.tenantCode),
          email: String(p.email),
          passwordHash: String(p.passwordHash),
          userId: String(p.userId),
          userFullName: str(p.userFullName),
          timezone: str(p.timezone),
          phone: str(p.phone),
          orgType: str(p.orgType),
          country: str(p.country),
          language: str(p.language),
          contactPerson: str(p.contactPerson),
          termsAcceptedAt: str(p.termsAcceptedAt),
          privacyAcceptedAt: str(p.privacyAcceptedAt),
        });
        this.teams.provisionInBackground(result.userId);
        return result;
      }),
    );

    // In-app self-service: a SIGNED-IN account stands up another school. The
    // account is named by id (proved by the caller's JWT), so unlike
    // createTenantWithAdmin there is no email lookup and no password in play —
    // and no Teams provisioning either, since the identity already exists.
    await this.bus.respond('core', 'createSchoolForUser', 1, (req) =>
      this.handle(req, async (p) => {
        const str = (v: unknown): string | undefined => (v != null ? String(v) : undefined);
        return this.provisioning.createSchoolForUser({
          userId: String(p.userId),
          tenantName: String(p.tenantName),
          tenantCode: String(p.tenantCode),
          orgType: str(p.orgType),
          country: str(p.country),
          language: str(p.language),
          timezone: str(p.timezone),
        });
      }),
    );

    // Same provisioning path, invoked by a SUPER ADMIN on a prospect's behalf
    // (Phase: admin-created tenants). Reuses createTenantWithAdmin so the org,
    // its schema, roles, plugins and first Admin are all provisioned identically
    // to self-service — the password hash is minted gateway-side. Audited in
    // super_admin_audit (no prospect PII: no email, no password, no code).
    await this.bus.respond('core', 'adminCreateTenant', 1, (req) =>
      this.handle(req, async (p) => {
        const str = (v: unknown): string | undefined => (v != null ? String(v) : undefined);
        const result = await this.provisioning.createTenantWithAdmin({
          tenantName: String(p.tenantName),
          tenantCode: String(p.tenantCode),
          email: String(p.email),
          passwordHash: String(p.passwordHash),
          userId: String(p.userId),
          userFullName: str(p.userFullName),
          timezone: str(p.timezone),
          phone: str(p.phone),
          orgType: str(p.orgType),
          country: str(p.country),
          language: str(p.language),
          contactPerson: str(p.contactPerson),
        });
        await this.repo.insertSuperAdminAudit({
          ...actorOf(p),
          action: 'tenant.create',
          targetType: 'tenant',
          targetId: result.tenantId,
          tenantId: result.tenantId,
          detail: { tenantName: String(p.tenantName) },
        });
        this.teams.provisionInBackground(result.userId);
        return result;
      }),
    );

    // --- roles (RBAC), all tenant-scoped by the caller's tenantId ------------
    await this.bus.respond('core', 'listRoles', 1, (req) =>
      this.handle(req, async (p) => ({
        roles: await this.repo.listRoles(req.tenantId, p.search ? String(p.search) : undefined),
      })),
    );
    await this.bus.respond('core', 'getRoleById', 1, (req) =>
      this.handle(req, async (p) => ({ role: await this.repo.getRoleById(req.tenantId, String(p.id)) })),
    );
    await this.bus.respond('core', 'getRoleByName', 1, (req) =>
      this.handle(req, async (p) => ({ role: await this.repo.getRoleByName(req.tenantId, String(p.name)) })),
    );
    // FeatureGuard's per-request lookup: permissions only, cached (see the repo).
    await this.bus.respond('core', 'getRolePermissions', 1, (req) =>
      this.handle(req, async (p) => this.repo.getRolePermissionsByName(req.tenantId, String(p.name))),
    );
    await this.bus.respond('core', 'createRole', 1, (req) =>
      this.handle(req, async (p) => ({
        role: await this.repo.createRole(
          req.tenantId,
          String(p.name),
          p.description != null ? String(p.description) : null,
          // Absent → unrestricted (NULL), as before; the repo normalizes any shape.
          p.permissions != null ? (p.permissions as RolePermissions | string[]) : null,
        ),
      })),
    );
    await this.bus.respond('core', 'updateRole', 1, (req) =>
      this.handle(req, async (p) => ({
        role: await this.repo.updateRole(req.tenantId, String(p.id), {
          name: p.name !== undefined ? String(p.name) : undefined,
          description: p.description !== undefined ? (p.description === null ? null : String(p.description)) : undefined,
          // Any shape (canonical { view, write } object, legacy array, or null)
          // is normalized inside the repo before it is persisted.
          permissions:
            p.permissions !== undefined
              ? (p.permissions === null ? null : (p.permissions as RolePermissions | string[]))
              : undefined,
        }),
      })),
    );
    await this.bus.respond('core', 'deleteRole', 1, (req) =>
      this.handle(req, async (p) => {
        await this.repo.deleteRole(req.tenantId, String(p.id));
        return { deleted: true };
      }),
    );
    await this.bus.respond('core', 'assignRole', 1, (req) =>
      this.handle(req, async (p) => {
        await this.repo.assignRole(req.tenantId, String(p.userId), p.roleId != null ? String(p.roleId) : null);
        return { assigned: true, user: await this.repo.getUserById(String(p.userId)) };
      }),
    );

    // --- branding (white-label), tenant-scoped by the caller's tenantId ------
    await this.bus.respond('core', 'getTenantBranding', 1, (req) =>
      this.handle(req, async () => ({
        tenant:
          (await this.cache.getOrSet(req.tenantId, 'tenant', CACHE_TTL.tenantConfig, async () =>
            (await this.repo.getTenant(req.tenantId)) ?? undefined,
          )) ?? null,
      })),
    );
    await this.bus.respond('core', 'updateTenantBranding', 1, (req) =>
      this.handle(req, async (p) => ({
        // Cache invalidation happens inside the repo (single write path).
        // NOTE: this marshals field by field, so a field missing HERE is
        // silently dropped across the bus with no type error. Every branding
        // field must be listed.
        tenant: await this.repo.updateTenantBranding(req.tenantId, {
          logoUrl: p.logoUrl !== undefined ? (p.logoUrl === null ? null : String(p.logoUrl)) : undefined,
          faviconUrl: p.faviconUrl !== undefined ? (p.faviconUrl === null ? null : String(p.faviconUrl)) : undefined,
          primaryColor: p.primaryColor !== undefined ? (p.primaryColor === null ? null : String(p.primaryColor)) : undefined,
          secondaryColor:
            p.secondaryColor !== undefined ? (p.secondaryColor === null ? null : String(p.secondaryColor)) : undefined,
          loginBackground:
            p.loginBackground !== undefined ? (p.loginBackground === null ? null : String(p.loginBackground)) : undefined,
          showLogoOnDocuments: p.showLogoOnDocuments !== undefined ? Boolean(p.showLogoOnDocuments) : undefined,
          studentNameOrder: p.studentNameOrder === 'first' || p.studentNameOrder === 'last' ? p.studentNameOrder : undefined,
        }),
      })),
    );

    // Theme selection (Phase 24). The gateway validates the id against the
    // tenant's tier BEFORE calling this; core just persists the string. `null`
    // clears back to the default theme.
    await this.bus.respond('core', 'updateTenantTheme', 1, (req) =>
      this.handle(req, async (p) => ({
        tenant: await this.repo.updateTheme(
          req.tenantId,
          p.themeId === null || p.themeId === undefined ? null : String(p.themeId),
        ),
      })),
    );

    /**
     * PUBLIC branding lookup by tenant CODE, for the unauthenticated sign-in
     * page. Deliberately separate from getTenantBranding: that one is scoped to
     * the CALLER's tenant (from their JWT), which nobody has yet at /login.
     *
     * Returns null rather than throwing for an unknown tenant, so the gateway
     * can answer 404 without an error round-trip. Cached like the tenant-config
     * read — but a null is NEVER cached (an unknown code must not be pinned for
     * the TTL, or a tenant created seconds later stays invisible).
     */
    await this.bus.respond('core', 'getPublicBranding', 1, (req) =>
      this.handle(req, async (p) => {
        const code = String(p.tenantCode ?? '').trim().toLowerCase();
        if (!code) return { tenant: null };
        const tenant =
          (await this.cache.getOrSet(code, 'tenant', CACHE_TTL.tenantConfig, async () =>
            (await this.repo.getTenant(code)) ?? undefined,
          )) ?? null;
        return { tenant };
      }),
    );

    /**
     * One home-screen icon of a school's installable app (PWA), by tenant CODE —
     * public like getPublicBranding, because a phone fetches it with no session.
     *
     * Icons are generated ON READ, not on upload: the gateway sends the `version`
     * it computed from the tenant's current logo/colour/initials, and a stored set
     * drawn for any other version is redrawn first. That one rule covers a new
     * logo, a colour or name change, schools that had a logo before this existed,
     * and a generator upgrade — with no write hook to forget and no backfill.
     *
     * `icon: null` means "serve the platform's static icon": unknown school,
     * `sharp` not installed on this host, or a logo that cannot be drawn.
     */
    await this.bus.respond('core', 'getTenantAppIcon', 1, (req) =>
      this.handle(req, async (p) => {
        const code = String(p.tenantCode ?? '').trim().toLowerCase();
        const kind = String(p.kind ?? '');
        const version = String(p.version ?? '');
        if (!code || !version || !isAppIconKind(kind)) return { icon: null };
        const tenant =
          (await this.cache.getOrSet(code, 'tenant', CACHE_TTL.tenantConfig, async () =>
            (await this.repo.getTenant(code)) ?? undefined,
          )) ?? null;
        if (!tenant) return { icon: null };

        const stored = await this.repo.getAppIcon(tenant.id, kind);
        if (stored && stored.version === version) return { icon: stored.png.toString('base64') };

        // A phone asks for several sizes at once: draw the set once per version.
        const key = `${tenant.id}:${version}`;
        let pending = this.appIconJobs.get(key);
        if (!pending) {
          pending = (async () => {
            const icons = await generateAppIcons({
              logoDataUri: tenant.logo_url,
              iconDataUri: tenant.favicon_url,
              color: String(p.color ?? ''),
              initials: String(p.initials ?? ''),
            });
            if (icons) await this.repo.saveAppIcons(tenant.id, version, icons);
            return icons;
          })().finally(() => this.appIconJobs.delete(key));
          this.appIconJobs.set(key, pending);
        }
        try {
          const icons = await pending;
          return { icon: icons ? icons[kind].toString('base64') : null };
        } catch (err) {
          this.log.warn('app icon generation failed', { tenantId: tenant.id, error: (err as Error).message });
          return { icon: null };
        }
      }),
    );

    // --- subscriptions, tenant-scoped by the caller's tenantId ---------------
    // getSubscription/checkFeature are hot-path reads of rarely-changing data →
    // served through the tenant cache; every subscription WRITE flushes the
    // tenant's entries so the next read is fresh. checkLimits is deliberately
    // NOT cached: it embeds live usage counts used to enforce caps.
    await this.bus.respond('core', 'getSubscription', 1, (req) =>
      this.handle(req, async () => ({
        subscription: await this.cache.getOrSet(req.tenantId, 'subscription', CACHE_TTL.subscription, () =>
          this.repo.getSubscription(req.tenantId),
        ),
      })),
    );
    await this.bus.respond('core', 'updateSubscription', 1, (req) =>
      this.handle(req, async (p) => ({
        // Cache invalidation happens inside the repo (single write path).
        tenant: await this.repo.updateSubscription(req.tenantId, String(p.tier) as SubscriptionTier),
      })),
    );
    await this.bus.respond('core', 'checkFeature', 1, (req) =>
      this.handle(req, async (p) => ({
        allowed: await this.cache.getOrSet(req.tenantId, `feature:${String(p.feature)}`, CACHE_TTL.feature, () =>
          this.repo.checkFeature(req.tenantId, String(p.feature)),
        ),
      })),
    );
    await this.bus.respond('core', 'checkLimits', 1, (req) =>
      this.handle(req, async () => ({ limits: await this.repo.checkLimits(req.tenantId) })),
    );

    // Health probe (used by the gateway /health readiness check).
    // `deployment`, `storage` and `jobs` are additive. Existing callers read `db` only.
    await this.bus.respond('core', 'health', 1, (req) =>
      this.handle(req, async () => ({
        db: (await this.repo.ping()) ? 'ok' : 'down',
        deployment: deploymentMode(),
        storage: storageDriverName(),
        jobs: jobWorkerStatus(deploymentMode(), process.env.REDIS_URL, this.localWorker.isRunning()),
      })),
    );

    // Local first-run. Cloud answers "not required" and refuses completion.
    await this.bus.respond('core', 'getSetupStatus', 1, (req) =>
      this.handle(req, async () => {
        const status = await this.localSetup.status();
        return { deployment: status.deployment, setupRequired: status.setupRequired, completed: status.completed };
      }),
    );
    await this.bus.respond('core', 'completeLocalSetup', 1, (req) =>
      this.handle(req, async (p) => {
        const str = (v: unknown): string | undefined => (v != null && String(v).trim() ? String(v) : undefined);
        const created = await this.localSetup.complete({
          setupToken: String(p.setupToken ?? ''),
          institutionName: String(p.institutionName ?? ''),
          institutionCode: String(p.institutionCode ?? ''),
          adminEmail: String(p.adminEmail ?? ''),
          passwordHash: String(p.passwordHash ?? ''),
          userId: String(p.userId ?? ''),
          adminFullName: str(p.adminFullName),
          timezone: str(p.timezone),
          orgType: str(p.orgType),
          country: str(p.country),
          language: str(p.language),
        });
        return { tenantId: created.tenantId, userId: created.userId, role: created.role };
      }),
    );

    // Exchange a short-lived file token for bytes. The token is the capability;
    // a raw storage key is never accepted here.
    await this.bus.respond('core', 'downloadStoredObject', 1, (req) =>
      this.handle(req, async (p) => {
        const secret = process.env.AUTH_SECRET?.trim() ?? '';
        const key = verifyStoredFileToken(String(p.token ?? ''), secret);
        if (!key) throw new Error('invalid or expired file token');
        const file = await readStoredObject(key);
        const max = 20 * 1024 * 1024;
        if (file.buffer.length > max) throw new Error('file is too large');
        return {
          data: file.buffer.toString('base64'),
          contentType: file.contentType,
          filename: file.filename,
        };
      }),
    );

    // --- Super Admin backoffice (0022) — cross-tenant platform operations ---
    // Every mutating op writes a super_admin_audit row in the same handler, so
    // an action can never be applied without a trail. Actor identity is stamped
    // by the gateway (from the verified super-admin JWT) into the payload.

    await this.bus.respond('core', 'adminListTenants', 1, (req) =>
      this.handle(req, async (p) => {
        const limit = Number(p.limit ?? 50);
        const offset = Number(p.offset ?? 0);
        const { rows, total } = await this.repo.listTenantsForAdmin({
          search: p.search ? String(p.search) : undefined,
          status: p.status === 'active' || p.status === 'suspended' || p.status === 'deleted' ? p.status : undefined,
          tier: p.tier ? String(p.tier) : undefined,
          limit,
          offset,
        });
        const sizes = await this.repo.tenantDatabaseSizes(rows.map((r) => r.id));
        return {
          tenants: rows.map((r) => toTenantResponse(r, r.user_count, sizes.get(r.id) ?? null)),
          total,
          limit,
          offset,
        };
      }),
    );
    await this.bus.respond('core', 'adminGetTenant', 1, (req) =>
      this.handle(req, async (p) => {
        const t = await this.repo.getTenant(String(p.id));
        if (!t) return { tenant: null };
        const sizes = await this.repo.tenantDatabaseSizes([t.id]);
        return { tenant: toTenantResponse(t, await this.repo.countUsersInTenant(t.id), sizes.get(t.id) ?? null) };
      }),
    );
    await this.bus.respond('core', 'adminSuspendTenant', 1, (req) =>
      this.handle(req, async (p) => {
        const t = await this.repo.suspendTenant(String(p.id), p.reason ? String(p.reason) : null);
        await this.repo.insertSuperAdminAudit({
          ...actorOf(p), action: 'tenant.suspend', targetType: 'tenant', targetId: t.id, tenantId: t.id,
          detail: { reason: p.reason ?? null },
        });
        return { tenant: toTenantResponse(t, await this.repo.countUsersInTenant(t.id)) };
      }),
    );
    await this.bus.respond('core', 'adminUnsuspendTenant', 1, (req) =>
      this.handle(req, async (p) => {
        const t = await this.repo.unsuspendTenant(String(p.id));
        await this.repo.insertSuperAdminAudit({
          ...actorOf(p), action: 'tenant.unsuspend', targetType: 'tenant', targetId: t.id, tenantId: t.id,
        });
        return { tenant: toTenantResponse(t, await this.repo.countUsersInTenant(t.id)) };
      }),
    );
    await this.bus.respond('core', 'adminUpdateTenantSubscription', 1, (req) =>
      this.handle(req, async (p) => {
        const a = actorOf(p);
        const t = await this.repo.updateSubscription(
          String(p.id), String(p.tier) as SubscriptionTier, a.actorUserId ?? undefined,
        );
        await this.repo.insertSuperAdminAudit({
          ...a, action: 'tenant.update_subscription', targetType: 'tenant', targetId: t.id, tenantId: t.id,
          detail: { tier: String(p.tier) },
        });
        return { tenant: toTenantResponse(t, await this.repo.countUsersInTenant(t.id)) };
      }),
    );
    await this.bus.respond('core', 'adminDeleteTenant', 1, (req) =>
      this.handle(req, async (p) => {
        const a = actorOf(p);
        const t = await this.repo.softDeleteTenant(String(p.id), a.actorUserId);
        await this.repo.insertSuperAdminAudit({
          ...a, action: 'tenant.delete', targetType: 'tenant', targetId: t.id, tenantId: t.id,
          detail: { deletedAt: iso(t.deleted_at), deleteExpiresAt: iso(t.delete_expires_at) },
        });
        return { tenant: { id: t.id, deletedAt: iso(t.deleted_at), deleteExpiresAt: iso(t.delete_expires_at) } };
      }),
    );
    await this.bus.respond('core', 'adminRestoreTenant', 1, (req) =>
      this.handle(req, async (p) => {
        const a = actorOf(p);
        const t = await this.repo.restoreTenant(String(p.id));
        await this.repo.insertSuperAdminAudit({
          ...a, action: 'tenant.restore', targetType: 'tenant', targetId: t.id, tenantId: t.id,
        });
        return { tenant: { id: t.id, restoredAt: new Date().toISOString() } };
      }),
    );
    await this.bus.respond('core', 'adminGetTenantUsage', 1, (req) =>
      this.handle(req, async (p) => {
        const u = await this.repo.getTenantUsageData(String(p.id));
        return {
          usage: {
            tenantId: String(p.id),
            userCount: u.userCount,
            studentCount: u.studentCount,
            teacherCount: u.teacherCount,
            classCount: u.classCount,
            subscriptionTier: u.tier,
            limits: u.limits,
          },
        };
      }),
    );

    await this.bus.respond('core', 'adminListUsers', 1, (req) =>
      this.handle(req, async (p) => {
        const limit = Number(p.limit ?? 50);
        const offset = Number(p.offset ?? 0);
        const { rows, total } = await this.repo.listUsersForAdmin({
          search: p.search ? String(p.search) : undefined,
          tenantId: p.tenantId ? String(p.tenantId) : undefined,
          suspended: p.suspended === undefined || p.suspended === null ? null : Boolean(p.suspended),
          limit,
          offset,
        });
        return { users: rows.map(toUserResponse), total, limit, offset };
      }),
    );
    await this.bus.respond('core', 'adminGetUser', 1, (req) =>
      this.handle(req, async (p) => {
        const u = await this.repo.getUserForAdmin(String(p.id));
        if (!u) return { user: null };
        const memberships = await this.repo.listMembershipsForAdmin(u.id);
        return {
          user: {
            ...toUserResponse(u),
            memberships: memberships.map((m) => ({
              tenantId: m.tenant_id,
              tenantName: m.tenant_name,
              role: m.role,
              isHome: m.is_home,
              joinedAt: toIso(m.created_at),
            })),
          },
        };
      }),
    );
    await this.bus.respond('core', 'adminSuspendUser', 1, (req) =>
      this.handle(req, async (p) => {
        const u = await this.repo.suspendUser(String(p.id), p.reason ? String(p.reason) : null);
        await this.repo.insertSuperAdminAudit({
          ...actorOf(p), action: 'user.suspend', targetType: 'user', targetId: u.id, tenantId: u.tenant_id,
          detail: { reason: p.reason ?? null },
        });
        return { user: toUserResponse(u) };
      }),
    );
    await this.bus.respond('core', 'adminUnsuspendUser', 1, (req) =>
      this.handle(req, async (p) => {
        const u = await this.repo.unsuspendUser(String(p.id));
        await this.repo.insertSuperAdminAudit({
          ...actorOf(p), action: 'user.unsuspend', targetType: 'user', targetId: u.id, tenantId: u.tenant_id,
        });
        return { user: toUserResponse(u) };
      }),
    );
    // The gateway generates + Argon2-hashes the temp password and passes ONLY
    // the hash here; the plaintext never reaches core and is never audited.
    await this.bus.respond('core', 'adminResetUserPassword', 1, (req) =>
      this.handle(req, async (p) => {
        const u = await this.repo.getUserForAdmin(String(p.id));
        if (!u) throw new Error('user not found');
        await this.repo.updateUserPassword(u.id, String(p.passwordHash));
        await this.repo.insertSuperAdminAudit({
          ...actorOf(p), action: 'user.reset_password', targetType: 'user', targetId: u.id, tenantId: u.tenant_id,
        });
        return { ok: true, email: u.email };
      }),
    );

    // Tenant-scoped (not platform) suspend/unsuspend — a school's own Admin
    // acting on a user in that same school. Deliberately separate from
    // adminSuspendUser/adminUnsuspendUser above: those write super_admin_audit
    // (a PLATFORM action trail); this is ordinary tenant activity, already
    // covered by the gateway's AuditInterceptor on the /users route it sits
    // behind. Home-tenant-only, and this one must NOT be relaxed to a membership
    // check: suspension flips the account's one global is_suspended flag, so
    // letting school B's Admin suspend a guest whose account lives at school A
    // would lock that person out of school A too. Password reset is separate
    // and may target any member.
    const toSuspendResult = (u: UserRow) => ({
      id: u.id,
      isSuspended: u.is_suspended,
      suspendedAt: u.suspended_at,
      suspendedReason: u.suspended_reason,
    });
    await this.bus.respond('core', 'tenantSuspendUser', 1, (req) =>
      this.handle(req, async (p) => {
        const u = await this.repo.getUserForAdmin(String(p.id));
        if (!u || u.tenant_id !== req.tenantId) throw new Error('user not found');
        const updated = await this.repo.suspendUser(u.id, p.reason ? String(p.reason) : null);
        return { user: toSuspendResult(updated) };
      }),
    );
    await this.bus.respond('core', 'tenantUnsuspendUser', 1, (req) =>
      this.handle(req, async (p) => {
        const u = await this.repo.getUserForAdmin(String(p.id));
        if (!u || u.tenant_id !== req.tenantId) throw new Error('user not found');
        const updated = await this.repo.unsuspendUser(u.id);
        return { user: toSuspendResult(updated) };
      }),
    );

    // Read-only, tenant-scoped database status (own schema only — see
    // ControlPlaneRepo.getTenantDatabaseStatus). No SQL runner, no cross-tenant
    // access: req.tenantId is the bus envelope's own field, populated by the
    // gateway from the authenticated caller, never client-payload-controllable.
    await this.bus.respond('core', 'getTenantDatabaseStatus', 1, (req) =>
      this.handle(req, async () => ({ status: await this.repo.getTenantDatabaseStatus(req.tenantId) })),
    );

    // System health from core's vantage point: DB reachability + which optional
    // transports are configured. The gateway adds its own 'up' + overall status.
    await this.bus.respond('core', 'getSystemHealth', 1, (req) =>
      this.handle(req, async () => {
        const dbUp = await this.repo.ping();
        const health: Record<string, unknown> = {
          database: dbUp ? 'up' : 'down',
          nats: process.env.EVENT_TRANSPORT === 'nats' ? 'up' : 'not_configured',
        };
        if (process.env.REDIS_URL) health.redis = 'up';
        return { health };
      }),
    );
    await this.bus.respond('core', 'adminGetSystemStats', 1, (req) =>
      this.handle(req, async () => ({ stats: await this.repo.getSystemStats() })),
    );
    await this.bus.respond('core', 'adminGetAuditLogs', 1, (req) =>
      this.handle(req, async (p) => {
        const limit = Number(p.limit ?? 100);
        const offset = Number(p.offset ?? 0);
        const excludeTechnical = p.excludeTechnical !== 'false';
        const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
        const { rows, total } = await this.repo.listSuperAdminAudit(limit, offset, excludeTechnical, {
          actor: str(p.actor),
          action: str(p.action),
          target: str(p.target),
          from: str(p.from),
          to: str(p.to),
        });
        return { entries: rows.map(toAuditEntry), total, limit, offset };
      }),
    );

    // --- Backoffice feedback triage (cross-tenant) -------------------------
    // Feedback lives per-tenant in t_<tenant>.feedback__feedback; these fan out
    // to each tenant's `feedback` plugin over the bus. Status changes and fix
    // queueing are audited in the control plane. The "fix" path is the SAME
    // queueForFix the tenant "Fix Now" button uses (status→analyzing + event);
    // whether that is auto-applied depends on the (gated) AI Fixer watcher.

    await this.bus.respond('core', 'adminListFeedback', 1, (req) =>
      this.handle(req, async (p) => {
        const limit = Number(p.limit ?? 50);
        const offset = Number(p.offset ?? 0);
        const status = p.status ? String(p.status) : undefined;
        const type = p.type ? String(p.type) : undefined;
        const search = p.search ? String(p.search).trim().toLowerCase() : undefined;
        const onlyTenant = p.tenantId ? String(p.tenantId) : undefined;

        const tenants = (await this.repo.listTenants()).filter((t) => !onlyTenant || t.id === onlyTenant);
        const nameById = new Map(tenants.map((t) => [t.id, t.name]));

        // Load EVERYTHING, then filter in-memory (feedback lives per-tenant so a
        // cross-tenant SQL search isn't possible — this is the pragmatic join).
        const all: Array<Record<string, unknown>> = [];
        for (const t of tenants) {
          try {
            const res = await this.callPlugin('feedback', 'list', t.id, {});
            for (const f of ((res.feedbacks as Record<string, unknown>[]) ?? [])) {
              all.push({ ...f, tenantName: nameById.get(t.id) ?? null });
            }
          } catch {
            // Tenant without the feedback plugin/table → skip it.
          }
        }

        // Resolve ALL reporters in ONE query so search can match by email.
        const reporterIds = [...new Set(all.map((f) => f.userId).filter((u): u is string => typeof u === 'string' && UUID_RE.test(u)))];
        const emailById = new Map((await this.repo.getUsersByIds(reporterIds)).map((u) => [u.id, u.email]));
        const emailOf = (f: Record<string, unknown>) => (typeof f.userId === 'string' ? emailById.get(f.userId) : undefined);

        // Apply type + free-text search (NOT the status filter — the summary
        // counts below must reflect the status distribution WITHIN the search).
        let matched = type ? all.filter((f) => String(f.type) === type) : all;
        if (search) {
          matched = matched.filter((f) => {
            const hay = [f.description, f.pageUrl, f.tenantName, f.tenantId, typeof f.tenantId === 'string' ? f.tenantId.replace(/_/g, '-') : null, f.type, emailOf(f), f.userId]
              .filter(Boolean)
              .join(' ')
              .toLowerCase();
            return hay.includes(search);
          });
        }

        const statusCounts: Record<string, number> = {};
        for (const f of matched) statusCounts[String(f.status)] = (statusCounts[String(f.status)] ?? 0) + 1;

        const filtered = status ? matched.filter((f) => String(f.status) === status) : matched;
        filtered.sort((a, b) => new Date(String(b.createdAt)).getTime() - new Date(String(a.createdAt)).getTime());
        const total = filtered.length;
        const page = filtered.slice(offset, offset + limit);
        const items = page.map((f) => this.toFeedbackItem(f, emailOf(f) ?? null, false));
        return { items, total, limit, offset, statusCounts };
      }),
    );
    await this.bus.respond('core', 'adminGetFeedback', 1, (req) =>
      this.handle(req, async (p) => {
        const tenantId = String(p.tenantId);
        const res = await this.callPlugin('feedback', 'getById', tenantId, { id: String(p.id) });
        const f = res.feedback as Record<string, unknown> | null;
        if (!f) return { feedback: null };
        const t = await this.repo.getTenant(tenantId);
        const uid = typeof f.userId === 'string' && UUID_RE.test(f.userId) ? f.userId : null;
        const email = uid ? (await this.repo.getUserById(uid).catch(() => null))?.email ?? null : null;
        return { feedback: this.toFeedbackItem({ ...f, tenantName: t?.name ?? null }, email, true) };
      }),
    );

    await this.bus.respond('core', 'adminUpdateFeedbackStatus', 1, (req) =>
      this.handle(req, async (p) => {
        const tenantId = String(p.tenantId);
        const id = String(p.id);
        const res = await this.callPlugin('feedback', 'updateStatus', tenantId, {
          id,
          status: String(p.status),
          ...(p.resolutionLog !== undefined ? { resolutionLog: p.resolutionLog } : {}),
        });
        await this.repo.insertSuperAdminAudit({
          ...actorOf(p), action: 'feedback.update_status', targetType: 'feedback', targetId: id, tenantId,
          detail: { status: String(p.status) },
        });
        return { feedback: res.feedback ?? null };
      }),
    );

    await this.bus.respond('core', 'adminQueueFeedbackFix', 1, (req) =>
      this.handle(req, async (p) => {
        const tenantId = String(p.tenantId);
        const id = String(p.id);
        const res = await this.callPlugin('feedback', 'queueForFix', tenantId, { id });
        await this.repo.insertSuperAdminAudit({
          ...actorOf(p), action: 'feedback.queue_fix', targetType: 'feedback', targetId: id, tenantId,
        });
        return { queued: res.queued ?? true, feedback: res.feedback ?? null };
      }),
    );

    // --- leads (0031) — the platform's own commercial pipeline --------------
    // `createLead` is reached from a PUBLIC gateway route (no token): the
    // gateway does the validating, anti-spam and throttling, this just writes.
    // The read/update pair is super-admin-only and audited, like every other
    // backoffice mutation.
    await this.bus.respond('core', 'createLead', 1, (req) =>
      this.handle(req, async (p) => ({
        lead: toLeadResponse(await this.repo.insertLead(p.lead as NewLead)),
      })),
    );
    await this.bus.respond('core', 'adminListLeads', 1, (req) =>
      this.handle(req, async (p) => {
        const { leads, total } = await this.repo.listLeads({
          kind: p.kind ? String(p.kind) : undefined,
          status: p.status ? String(p.status) : undefined,
          limit: p.limit !== undefined ? Number(p.limit) : undefined,
          offset: p.offset !== undefined ? Number(p.offset) : undefined,
        });
        return { leads: leads.map(toLeadResponse), total };
      }),
    );
    await this.bus.respond('core', 'adminGetLead', 1, (req) =>
      this.handle(req, async (p) => {
        const row = await this.repo.getLead(String(p.id));
        return { lead: row ? toLeadResponse(row) : null };
      }),
    );
    await this.bus.respond('core', 'adminUpdateLead', 1, (req) =>
      this.handle(req, async (p) => {
        const id = String(p.id);
        const lead = await this.repo.updateLead(id, {
          ...(p.status !== undefined ? { status: String(p.status) } : {}),
          ...(p.notes !== undefined ? { notes: p.notes === null ? null : String(p.notes) } : {}),
        });
        await this.repo.insertSuperAdminAudit({
          ...actorOf(p), action: 'lead.update', targetType: 'lead', targetId: id, tenantId: null,
          // No lead PII in the audit detail — the status transition is the fact
          // worth recording, the prospect's name is not.
          detail: { ...(p.status !== undefined ? { status: String(p.status) } : {}), notesChanged: p.notes !== undefined },
        });
        return { lead: toLeadResponse(lead) };
      }),
    );

    // --- subscription change requests (0043) --------------------------------
    // A school files a request; a super admin approves it, and the APPROVAL is
    // what moves the tier. Nothing a tenant can call moves it.
    await this.bus.respond('core', 'createSubscriptionRequest', 1, (req) =>
      this.handle(req, async (p) => ({
        // req.tenantId, not a payload field: the requesting school is the one
        // whose token reached the gateway, never one the body names.
        request: toSubscriptionRequest(
          await this.repo.insertSubscriptionRequest({
            tenantId: req.tenantId,
            requestedTier: String(p.requestedTier),
            message: p.message === undefined ? null : String(p.message),
            requestedBy: p.requestedBy ? String(p.requestedBy) : null,
          }),
        ),
      })),
    );
    await this.bus.respond('core', 'listSubscriptionRequests', 1, (req) =>
      this.handle(req, async () => {
        const { requests } = await this.repo.listSubscriptionRequests({ tenantId: req.tenantId });
        return { requests: requests.map(toSubscriptionRequest) };
      }),
    );
    await this.bus.respond('core', 'cancelSubscriptionRequest', 1, (req) =>
      this.handle(req, async (p) => {
        const row = await this.repo.cancelSubscriptionRequest(String(p.id), req.tenantId);
        if (!row) throw new Error('no pending request with that id was found');
        return { request: toSubscriptionRequest(row) };
      }),
    );
    await this.bus.respond('core', 'adminListSubscriptionRequests', 1, (req) =>
      this.handle(req, async (p) => {
        const { requests, total } = await this.repo.listSubscriptionRequests({
          status: p.status ? String(p.status) : undefined,
          limit: p.limit !== undefined ? Number(p.limit) : undefined,
          offset: p.offset !== undefined ? Number(p.offset) : undefined,
        });
        return { requests: requests.map(toSubscriptionRequest), total };
      }),
    );
    await this.bus.respond('core', 'adminReviewSubscriptionRequest', 1, (req) =>
      this.handle(req, async (p) => {
        const a = actorOf(p);
        const id = String(p.id);
        const approve = String(p.action) === 'approve';
        // The tier moves ONLY after the row flips out of `pending` — that UPDATE
        // is the concurrency guard (see reviewSubscriptionRequest), so two
        // owners racing on the same request cannot apply the plan twice.
        const row = await this.repo.reviewSubscriptionRequest(id, {
          status: approve ? 'approved' : 'rejected',
          reviewedBy: a.actorUserId,
          note: p.note === undefined ? null : String(p.note),
        });
        if (!row) throw new Error('no pending request with that id was found');
        if (approve) {
          // Cache invalidation happens inside the repo (single write path), so
          // the school's feature gate reflects the new tier immediately.
          await this.repo.updateSubscription(
            row.tenant_id, row.requested_tier as SubscriptionTier, a.actorUserId ?? undefined,
          );
        }
        await this.repo.insertSuperAdminAudit({
          ...a,
          action: approve ? 'subscription_request.approve' : 'subscription_request.reject',
          targetType: 'subscription_request', targetId: id, tenantId: row.tenant_id,
          detail: { from: row.current_tier, to: row.requested_tier, applied: approve },
        });
        return { request: toSubscriptionRequest(row) };
      }),
    );

    // --- CMS (0033) — editorial administration of the platform's site -------
    // Reads are used by BOTH the public site (published only, no token) and the
    // editor (drafts included, guarded at the gateway). Core does not decide
    // which — it answers the filter it is given, and the gateway pins
    // `status: 'published'` on the public route so a draft can never leak.
    await this.bus.respond('core', 'listCmsDocuments', 1, (req) =>
      this.handle(req, async (p) => ({
        documents: (
          await this.repo.listCmsDocuments({
            kind: p.kind ? String(p.kind) : undefined,
            locale: p.locale ? String(p.locale) : undefined,
            slug: p.slug ? String(p.slug) : undefined,
            status: p.status ? String(p.status) : undefined,
          })
        ).map(toCmsDocument),
      })),
    );
    await this.bus.respond('core', 'getCmsDocument', 1, (req) =>
      this.handle(req, async (p) => {
        const row = p.id
          ? await this.repo.getCmsDocument(String(p.id))
          : await this.repo.getCmsDocumentBySlug(String(p.kind), String(p.slug), String(p.locale ?? 'fr'));
        return { document: row ? toCmsDocument(row) : null };
      }),
    );
    await this.bus.respond('core', 'createCmsDocument', 1, (req) =>
      this.handle(req, async (p) => {
        const doc = await this.repo.insertCmsDocument(p.document as NewCmsDocument, actorOf(p).actorEmail);
        await this.auditCms(p, 'cms.create', doc.id, { kind: doc.kind, slug: doc.slug, locale: doc.locale });
        return { document: toCmsDocument(doc) };
      }),
    );
    await this.bus.respond('core', 'updateCmsDocument', 1, (req) =>
      this.handle(req, async (p) => {
        const doc = await this.repo.updateCmsDocument(
          String(p.id),
          p.patch as Record<string, never>,
          p.note ? String(p.note) : null,
          actorOf(p).actorEmail,
        );
        await this.auditCms(p, 'cms.update', doc.id, { kind: doc.kind, slug: doc.slug, version: doc.version });
        return { document: toCmsDocument(doc) };
      }),
    );
    await this.bus.respond('core', 'setCmsDocumentStatus', 1, (req) =>
      this.handle(req, async (p) => {
        const status = String(p.status);
        const doc = await this.repo.setCmsDocumentStatus(String(p.id), status, actorOf(p).actorEmail);
        await this.auditCms(p, `cms.${status === 'published' ? 'publish' : 'unpublish'}`, doc.id, {
          kind: doc.kind, slug: doc.slug, locale: doc.locale,
        });
        return { document: toCmsDocument(doc) };
      }),
    );
    await this.bus.respond('core', 'deleteCmsDocument', 1, (req) =>
      this.handle(req, async (p) => {
        const id = String(p.id);
        await this.repo.deleteCmsDocument(id);
        await this.auditCms(p, 'cms.delete', id, {});
        return { deleted: true };
      }),
    );
    await this.bus.respond('core', 'listCmsRevisions', 1, (req) =>
      this.handle(req, async (p) => ({
        revisions: (await this.repo.listCmsRevisions(String(p.documentId))).map(toCmsRevision),
      })),
    );
    await this.bus.respond('core', 'restoreCmsRevision', 1, (req) =>
      this.handle(req, async (p) => {
        const doc = await this.repo.restoreCmsRevision(String(p.documentId), Number(p.version), actorOf(p).actorEmail);
        await this.auditCms(p, 'cms.restore', doc.id, { version: Number(p.version) });
        return { document: toCmsDocument(doc) };
      }),
    );
    await this.bus.respond('core', 'listCmsMedia', 1, (req) =>
      this.handle(req, async (p) => ({
        media: (await this.repo.listCmsMedia(p.withData === true)).map((m) => toCmsMedia(m, p.withData === true)),
      })),
    );
    await this.bus.respond('core', 'getCmsMedia', 1, (req) =>
      this.handle(req, async (p) => {
        const m = await this.repo.getCmsMedia(String(p.id));
        return { media: m ? toCmsMedia(m, true) : null };
      }),
    );
    await this.bus.respond('core', 'createCmsMedia', 1, (req) =>
      this.handle(req, async (p) => {
        const m = await this.repo.insertCmsMedia({
          filename: String(p.filename),
          mimeType: String(p.mimeType),
          dataUri: String(p.dataUri),
          alt: String(p.alt),
          sizeBytes: Number(p.sizeBytes ?? 0),
          uploadedBy: actorOf(p).actorEmail,
        });
        await this.auditCms(p, 'cms.media.upload', m.id, { filename: m.filename, sizeBytes: m.size_bytes });
        return { media: toCmsMedia(m, false) };
      }),
    );
    await this.bus.respond('core', 'deleteCmsMedia', 1, (req) =>
      this.handle(req, async (p) => {
        const id = String(p.id);
        await this.repo.deleteCmsMedia(id);
        await this.auditCms(p, 'cms.media.delete', id, {});
        return { deleted: true };
      }),
    );

    // --- site analytics (0034, §16) -----------------------------------------
    // recordSiteEvents is reached from a PUBLIC route and is deliberately
    // unaudited: it is high-volume telemetry, not an administrative action.
    await this.bus.respond('core', 'recordSiteEvents', 1, (req) =>
      this.handle(req, async (p) => ({
        recorded: await this.repo.insertSiteEvents((p.events as never[]) ?? []),
      })),
    );
    await this.bus.respond('core', 'siteAnalytics', 1, (req) =>
      this.handle(req, async (p) => {
        const to = String(p.to ?? localDay());
        const from = String(p.from ?? localDay(-30));
        const raw = await this.repo.siteAnalytics(from, to);
        const demoRequests = raw.submissions.find((s) => s.form === 'demo')?.c ?? 0;
        const contactRequests = raw.submissions.find((s) => s.form === 'contact')?.c ?? 0;
        const conversions = raw.submissions.reduce((n, s) => n + s.c, 0);
        return {
          summary: {
            from,
            to,
            visitors: raw.visitors,
            pageViews: raw.pageViews,
            sources: raw.sources,
            demoRequests,
            contactRequests,
            // Rounded to one decimal: a conversion rate quoted to six places
            // implies a precision the sample size does not have.
            conversionRate: raw.visitors > 0 ? Math.round((conversions / raw.visitors) * 1000) / 10 : 0,
            topPages: raw.topPages,
            campaigns: raw.campaigns,
            events: raw.events,
            languages: raw.languages,
            countries: raw.countries,
            formAbandonments: raw.formAbandonments,
          } satisfies SiteAnalyticsSummary,
        };
      }),
    );

    // --- platform administration profiles (§9) -------------------------------
    await this.bus.respond('core', 'setAdminProfile', 1, (req) =>
      this.handle(req, async (p) => {
        const userId = String(p.userId);
        const profile = p.profile === null || p.profile === undefined ? null : String(p.profile);
        await this.repo.setAdminProfile(userId, profile);
        await this.repo.insertSuperAdminAudit({
          ...actorOf(p), action: 'admin.set_profile', targetType: 'user', targetId: userId, tenantId: null,
          detail: { profile },
        });
        return { ok: true };
      }),
    );

    // Account photo and cover (feedback #737). Read by name: a field this
    // handler does not copy is dropped on the bus.
    const stored = (value: unknown): string | null => (isStoredStudentPhoto(value) ? value.trim() : null);
    await this.bus.respond('core', 'getUserAppearance', 1, (req) =>
      this.handle(req, async (p) => {
        const row = await this.repo.getUserAppearance(String(p.userId ?? ''));
        if (!row) return { appearance: null };
        return { appearance: { avatar: stored(row.avatar), avatarThumb: stored(row.avatar_thumb), cover: stored(row.cover) } };
      }),
    );
    await this.bus.respond('core', 'setUserAppearance', 1, (req) =>
      this.handle(req, async (p) => {
        const userId = String(p.userId ?? '');
        const patch: { photo?: string | null; thumbnail?: string | null; cover?: string | null } = {};
        if (p.clearPhoto === true) {
          patch.photo = null;
          patch.thumbnail = null;
        } else if (typeof p.photo === 'string' && typeof p.thumbnail === 'string') {
          patch.photo = p.photo;
          patch.thumbnail = p.thumbnail;
        }
        if (p.clearCover === true) patch.cover = null;
        else if (typeof p.cover === 'string') patch.cover = p.cover;
        await this.repo.setUserAppearance(userId, patch);
        const row = await this.repo.getUserAppearance(userId);
        return {
          appearance: row
            ? { avatar: stored(row.avatar), avatarThumb: stored(row.avatar_thumb), cover: stored(row.cover) }
            : null,
        };
      }),
    );

    this.log.info('control-plane RPC responders registered', { operations: 99 });
  }

  /**
   * Call a business plugin over the bus for a SPECIFIC tenant (not the ambient
   * one). This is a runtime bus message, not a code import, so it doesn't breach
   * the core↔plugin boundary — it's the same decoupling the gateway uses. Used by
   * the cross-tenant backoffice feedback RPCs to reach each tenant's `feedback`
   * plugin.
   */
  private async callPlugin(
    plugin: string,
    operation: string,
    tenantId: string,
    payload: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const res = await this.bus.request({ targetPlugin: plugin, operation, version: 1, tenantId, source: 'core', payload });
    if (!res.ok) throw new Error(res.error?.message ?? `${plugin}.${operation} failed`);
    return res.payload ?? {};
  }

  /** Map a `feedback` plugin row to the AdminFeedbackItem wire shape. */
  private toFeedbackItem(
    f: Record<string, unknown>,
    reporterEmail: string | null,
    includeScreenshot: boolean,
  ): Record<string, unknown> {
    return {
      id: String(f.id),
      tenantId: String(f.tenantId),
      tenantName: (f.tenantName as string | null) ?? null,
      type: String(f.type),
      description: String(f.description ?? ''),
      pageUrl: (f.pageUrl as string | null) ?? null,
      hasScreenshot: Boolean(f.screenshotUrl),
      ...(includeScreenshot ? { screenshotUrl: (f.screenshotUrl as string | null) ?? null } : {}),
      status: String(f.status),
      resolutionLog: (f.resolutionLog as string | null) ?? null,
      reporterUserId: typeof f.userId === 'string' ? f.userId : null,
      reporterEmail,
      createdAt: toIso(f.createdAt),
      updatedAt: toIso(f.updatedAt),
    };
  }

  /**
   * Record a CMS action in the platform audit trail. Editorial changes are
   * administrative actions on a public-facing site — «traçabilité des actions
   * sensibles» (§9) covers them, and "who unpublished the offers page" is
   * exactly the question that gets asked afterwards.
   */
  private async auditCms(
    p: Record<string, unknown>,
    action: string,
    targetId: string,
    detail: Record<string, unknown>,
  ): Promise<void> {
    await this.repo.insertSuperAdminAudit({
      ...actorOf(p), action, targetType: 'cms', targetId, tenantId: null, detail,
    });
  }

  /** Uniform envelope + error handling for every responder. */
  private async handle(
    req: RequestEnvelope,
    fn: (payload: Record<string, unknown>) => Promise<Record<string, unknown>>,
  ): Promise<ResponseEnvelope> {
    try {
      const payload = await fn(req.payload);
      return { id: uuid(), correlationId: req.correlationId, ok: true, payload };
    } catch (err) {
      return {
        id: uuid(),
        correlationId: req.correlationId,
        ok: false,
        error: { code: 'CONTROL_PLANE_RPC_ERROR', message: (err as Error).message },
      };
    }
  }
}
