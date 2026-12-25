import { Injectable } from '@nestjs/common';
import { EventBus } from '@eduscola/bus';
import {
  BackupAction,
  AiCompleteRpcStatus,
  AiErrorCode,
  ListTenantsDto,
  ListTenantsResult,
  TenantResponse,
  TenantUsageResponse,
  ListAllUsersDto,
  ListUsersResult,
  UserResponse,
  SystemStatsResponse,
  ServiceStatus,
  ListAuditDto,
  ListAuditResult,
  ListFeedbackDto,
  ListFeedbackResult,
  AdminFeedbackItem,
  RolePermissions,
  LeadResponse,
  ListLeadsResult,
  CmsDocument,
  CmsRevision,
  CmsMedia,
  SiteAnalyticsSummary,
  SubscriptionRequestResponse,
  PluginMarketplacePlugin,
  DataExport,
  YearCopyResult,
  RegistrationAdminRow,
  RegistrationPlans,
  RegistrationView,
} from '@eduscola/contracts';

/** The acting platform owner, attributed on every audited backoffice write. */
export interface AdminActor {
  userId: string;
  email: string;
}
/** The acting operator, in the shape every audited core RPC expects. */
function actorPayload(actor: AdminActor): { actorUserId: string; actorEmail: string } {
  return { actorUserId: actor.userId, actorEmail: actor.email };
}

/** A status filter ('active' | 'suspended') → the boolean the core RPC wants. */
function suspendedFilter(status?: string): boolean | undefined {
  return status === 'suspended' ? true : status === 'active' ? false : undefined;
}

/**
 * The gateway's window into the CORE service. Every user/tenant lookup that used
 * to be a direct ControlPlaneRepo (database) call is now an RPC over the bus, so
 * the gateway holds NO database connection and imports NO core code — the two
 * services are independently deployable and talk only over the transport.
 *
 * Method names + return shapes mirror ControlPlaneRepo exactly, so the auth code
 * that consumes this is unchanged apart from the dependency it injects.
 */

/** Result of a tenant-scoped suspend/unsuspend (mirrors control-plane.rpc.ts's toSuspendResult). */
export interface SuspendResult {
  id: string;
  isSuspended: boolean;
  suspendedAt: string | null;
  suspendedReason: string | null;
}

/** Read-only per-table stats for the tenant's own schema (mirrors ControlPlaneRepo.getTenantDatabaseStatus). */
export interface TenantDatabaseStatus {
  schema: string;
  tableCount: number;
  totalSizeBytes: number;
  tables: {
    name: string;
    rowCount: number;
    totalSizeBytes: number;
    indexSizeBytes: number;
    indexCount: number;
    seqScans: number;
    idxScans: number;
  }[];
}

/** Row shape returned by the core users table (mirrors core's UserRow). */
export interface UserRecord {
  id: string;
  email: string;
  password_hash: string;
  /** The school this record was read FOR (home school, or the membership's — 0036). */
  tenant_id: string | null;
  /** The account's HOME school, whichever school it was read for. */
  home_tenant_id?: string | null;
  role_id: string | null;
  role: string | null; // role NAME in tenant_id, resolved by core's LEFT JOIN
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
  /** Super Admin backoffice (0022): platform-owner flag + suspension state. */
  is_super_admin?: boolean;
  is_suspended?: boolean;
  suspended_at?: string | null;
  suspended_reason?: string | null;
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
  /** View/write feature grants; null = unrestricted. Normalized by core on read. */
  permissions: RolePermissions | null;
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
  /** Sign-in branding (0029). Colours are NOT NULL in the DB, but stay optional
   *  here so a row read before the migration ran still type-checks. */
  primary_color?: string | null;
  secondary_color?: string | null;
  login_background?: string | null;
  /** Selected predefined theme id (0030); null = default / own colours. */
  theme?: string | null;
  /** Whether generated documents carry the logo (0047). NOT NULL in the DB, DEFAULT true; optional here for a pre-migration row. */
  show_logo_on_documents?: boolean;
  /** Student-name order in grade lists (0049): 'last' (default) | 'first'. Optional for a pre-migration row. */
  student_name_order?: string;
  /** Tier — needed to CLAMP the selected theme to what the tenant may use. */
  subscription_tier?: string | null;
  /** Super Admin backoffice (0022): tenant suspension kill-switch. */
  is_suspended?: boolean;
  /** Tenant soft-delete (0035): set → the organization is in its undo window. */
  deleted_at?: string | null;
  delete_expires_at?: string | null;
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

  /** The account an address has IN ONE SCHOOL (one account per school — see auth/school-account.ts). */
  async getAccount(email: string, tenantId: string): Promise<UserRecord | null> {
    return ((await this.call('getAccount', { email, tenantId })).user as UserRecord | null) ?? null;
  }
  /** The accounts of an address in ALL schools, for a request that names none. Never show the result. */
  async listAccountsByEmail(email: string): Promise<UserRecord[]> {
    return ((await this.call('listAccountsByEmail', { email })).users as UserRecord[]) ?? [];
  }
  async getUserById(id: string): Promise<UserRecord | null> {
    return ((await this.call('getUserById', { id })).user as UserRecord | null) ?? null;
  }
  async getTenant(id: string): Promise<TenantRecord | null> {
    return ((await this.call('getTenantById', { id })).tenant as TenantRecord | null) ?? null;
  }
  async insertUser(
    id: string,
    email: string,
    passwordHash: string,
    tenantId: string,
    fullName?: string | null,
  ): Promise<void> {
    await this.call('insertUser', { id, email, passwordHash, tenantId, fullName: fullName ?? null });
  }
  /** Rotate a user's password hash (control-plane). Returns false if id unknown. */
  async updateUserPassword(id: string, passwordHash: string): Promise<boolean> {
    return Boolean((await this.call('updateUserPassword', { id, passwordHash })).updated);
  }

  /**
   * Read an account as a member of ONE school: same record, but `role` is the
   * role held THERE. Null when they are not a member, so a caller that forgets
   * to check fails closed rather than granting the home school's role.
   */
  async getUserForTenant(userId: string, tenantId: string): Promise<UserRecord | null> {
    return ((await this.call('getUserForTenant', { userId, tenantId })).user as UserRecord | null) ?? null;
  }
  async marketplacePlugins(tenantId: string): Promise<PluginMarketplacePlugin[]> {
    return ((await this.callTenant('marketplaceList', tenantId, {})).plugins as PluginMarketplacePlugin[]) ?? [];
  }
  async marketplaceLifecycle(
    tenantId: string,
    operation: 'install' | 'activate' | 'deactivate' | 'configure' | 'update' | 'uninstall',
    pluginId: string,
    actor: AdminActor,
    configuration?: Record<string, unknown>,
  ): Promise<void> {
    const operationNames = {
      install: 'marketplaceInstall',
      activate: 'marketplaceActivate',
      deactivate: 'marketplaceDeactivate',
      configure: 'marketplaceConfigure',
      update: 'marketplaceUpdate',
      uninstall: 'marketplaceUninstall',
    } as const;
    await this.callTenant( operationNames[operation], tenantId, {
      pluginId,
      actorUserId: actor.userId,
      actorEmail: actor.email,
      ...(operation === 'configure' ? { configuration } : {}),
    });
  }
  /** Dispatch an email through core's MailService (Brevo/SMTP/log). Returns whether transported. */
  async sendMail(mail: {
    to: string; subject: string; text: string; html?: string; replyTo?: string;
    /** The school the mail is sent for (tenant code): its name/logo head the mail and sign it. Omit for platform mail. */
    schoolCode?: string;
    /** Language of the signature/footer ('fr' default) — set 'en' when the body is English. */
    lang?: 'fr' | 'en';
    /** Send as given, with no shared layout or signature (internal notifications). */
    plain?: boolean;
  }): Promise<boolean> {
    return Boolean((await this.call('sendMail', { ...mail })).transported);
  }

  // --- CMS (0033) + site analytics (0034) ----------------------------------
  // Every CMS write carries the acting operator so core can attribute both the
  // revision and the platform audit entry. Reads take no actor.

  async listCmsDocuments(q: { kind?: string; locale?: string; slug?: string; status?: string }): Promise<CmsDocument[]> {
    return ((await this.call('listCmsDocuments', { ...q })).documents as CmsDocument[]) ?? [];
  }
  async getCmsDocument(sel: { id?: string; kind?: string; slug?: string; locale?: string }): Promise<CmsDocument | null> {
    return ((await this.call('getCmsDocument', { ...sel })).document as CmsDocument | null) ?? null;
  }
  async createCmsDocument(document: Record<string, unknown>, actor: AdminActor): Promise<CmsDocument> {
    return (await this.call('createCmsDocument', { document, ...actorPayload(actor) })).document as CmsDocument;
  }
  async updateCmsDocument(
    id: string,
    patch: Record<string, unknown>,
    note: string | undefined,
    actor: AdminActor,
  ): Promise<CmsDocument> {
    return (await this.call('updateCmsDocument', { id, patch, note: note ?? null, ...actorPayload(actor) })).document as CmsDocument;
  }
  async setCmsDocumentStatus(id: string, status: string, actor: AdminActor): Promise<CmsDocument> {
    return (await this.call('setCmsDocumentStatus', { id, status, ...actorPayload(actor) })).document as CmsDocument;
  }
  async deleteCmsDocument(id: string, actor: AdminActor): Promise<void> {
    await this.call('deleteCmsDocument', { id, ...actorPayload(actor) });
  }
  async listCmsRevisions(documentId: string): Promise<CmsRevision[]> {
    return ((await this.call('listCmsRevisions', { documentId })).revisions as CmsRevision[]) ?? [];
  }
  async restoreCmsRevision(documentId: string, version: number, actor: AdminActor): Promise<CmsDocument> {
    return (await this.call('restoreCmsRevision', { documentId, version, ...actorPayload(actor) })).document as CmsDocument;
  }
  async listCmsMedia(withData = false): Promise<CmsMedia[]> {
    return ((await this.call('listCmsMedia', { withData })).media as CmsMedia[]) ?? [];
  }
  async getCmsMedia(id: string): Promise<CmsMedia | null> {
    return ((await this.call('getCmsMedia', { id })).media as CmsMedia | null) ?? null;
  }
  async createCmsMedia(m: Record<string, unknown>, actor: AdminActor): Promise<CmsMedia> {
    return (await this.call('createCmsMedia', { ...m, ...actorPayload(actor) })).media as CmsMedia;
  }
  async deleteCmsMedia(id: string, actor: AdminActor): Promise<void> {
    await this.call('deleteCmsMedia', { id, ...actorPayload(actor) });
  }

  /** PUBLIC telemetry — no actor, deliberately unaudited (see the RPC). */
  async recordSiteEvents(events: Record<string, unknown>[]): Promise<number> {
    return Number((await this.call('recordSiteEvents', { events })).recorded ?? 0);
  }
  async siteAnalytics(from?: string, to?: string): Promise<SiteAnalyticsSummary> {
    return (await this.call('siteAnalytics', { from, to })).summary as SiteAnalyticsSummary;
  }
  async setAdminProfile(userId: string, profile: string | null, actor: AdminActor): Promise<void> {
    await this.call('setAdminProfile', { userId, profile, ...actorPayload(actor) });
  }

  async getUserAppearance(userId: string): Promise<{ avatar: string | null; avatarThumb: string | null; cover: string | null } | null> {
    return ((await this.call('getUserAppearance', { userId })).appearance as { avatar: string | null; avatarThumb: string | null; cover: string | null } | null) ?? null;
  }

  async setUserAppearance(
    userId: string,
    patch: { photo?: string; thumbnail?: string; cover?: string; clearPhoto?: boolean; clearCover?: boolean },
  ): Promise<{ avatar: string | null; avatarThumb: string | null; cover: string | null } | null> {
    return ((await this.call('setUserAppearance', { userId, ...patch })).appearance as { avatar: string | null; avatarThumb: string | null; cover: string | null } | null) ?? null;
  }

  // --- leads (0031) — the platform's own commercial pipeline ----------------
  // createLead is called from a PUBLIC route; the reads/writes below are
  // super-admin-only (AdminLeadsController) and audited by core.

  async createLead(lead: Record<string, unknown>): Promise<LeadResponse> {
    return (await this.call('createLead', { lead })).lead as LeadResponse;
  }
  async adminListLeads(q: { kind?: string; status?: string; limit?: number; offset?: number }): Promise<ListLeadsResult> {
    return (await this.call('adminListLeads', { ...q })) as unknown as ListLeadsResult;
  }
  async adminGetLead(id: string): Promise<LeadResponse | null> {
    return ((await this.call('adminGetLead', { id })).lead as LeadResponse | null) ?? null;
  }
  async adminUpdateLead(
    id: string,
    patch: { status?: string; notes?: string | null },
    actor: AdminActor,
  ): Promise<LeadResponse> {
    return (
      await this.call('adminUpdateLead', {
        id,
        ...(patch.status !== undefined ? { status: patch.status } : {}),
        ...(patch.notes !== undefined ? { notes: patch.notes } : {}),
        actorUserId: actor.userId,
        actorEmail: actor.email,
      })
    ).lead as LeadResponse;
  }

  // --- Super Admin backoffice (0022) — cross-tenant platform operations -----
  // Reads take no actor; every WRITE passes the acting super admin so core can
  // attribute the super_admin_audit trail it writes atomically with the change.

  async adminListTenants(q: ListTenantsDto): Promise<ListTenantsResult> {
    return (await this.call('adminListTenants', {
      search: q.search, status: q.status, tier: q.tier, limit: q.limit, offset: q.offset,
    })) as unknown as ListTenantsResult;
  }
  async adminGetTenant(id: string): Promise<TenantResponse | null> {
    return ((await this.call('adminGetTenant', { id })).tenant as TenantResponse | null) ?? null;
  }
  async adminSuspendTenant(id: string, reason: string | undefined, actor: AdminActor): Promise<TenantResponse> {
    return (await this.call('adminSuspendTenant', { id, reason, actorUserId: actor.userId, actorEmail: actor.email }))
      .tenant as TenantResponse;
  }
  async adminUnsuspendTenant(id: string, actor: AdminActor): Promise<TenantResponse> {
    return (await this.call('adminUnsuspendTenant', { id, actorUserId: actor.userId, actorEmail: actor.email }))
      .tenant as TenantResponse;
  }
  async adminUpdateTenantSubscription(id: string, tier: string, actor: AdminActor): Promise<TenantResponse> {
    return (await this.call('adminUpdateTenantSubscription', {
      id, tier, actorUserId: actor.userId, actorEmail: actor.email,
    })).tenant as TenantResponse;
  }
  /** Soft-delete a tenant: 15-day undo window opens (0035). Audited by core. */
  async adminDeleteTenant(id: string, actor: AdminActor): Promise<{ id: string; deletedAt: string; deleteExpiresAt: string }> {
    return (await this.call('adminDeleteTenant', { id, actorUserId: actor.userId, actorEmail: actor.email }))
      .tenant as { id: string; deletedAt: string; deleteExpiresAt: string };
  }
  /** Restore a soft-deleted tenant inside its window. 410 Gone once purged. */
  async adminRestoreTenant(id: string, actor: AdminActor): Promise<{ id: string; restoredAt: string }> {
    return (await this.call('adminRestoreTenant', { id, actorUserId: actor.userId, actorEmail: actor.email }))
      .tenant as { id: string; restoredAt: string };
  }
  /** Provision a brand-new org + its first Admin as a super admin. The password
   *  hash (never the plaintext) crosses the bus; core audits the action. */
  async adminCreateTenant(
    input: {
      tenantName: string;
      tenantCode: string;
      email: string;
      passwordHash: string;
      userId: string;
      userFullName?: string;
      timezone?: string;
      phone?: string;
      orgType?: string;
      country?: string;
      language?: string;
      contactPerson?: string;
    },
    actor: AdminActor,
  ): Promise<{ tenantId: string; userId: string; role: string }> {
    return (await this.call('adminCreateTenant', {
      ...input, actorUserId: actor.userId, actorEmail: actor.email,
    })) as unknown as { tenantId: string; userId: string; role: string };
  }
  async adminGetTenantUsage(id: string): Promise<TenantUsageResponse> {
    return (await this.call('adminGetTenantUsage', { id })).usage as TenantUsageResponse;
  }

  async adminListUsers(q: ListAllUsersDto): Promise<ListUsersResult> {
    return (await this.call('adminListUsers', {
      search: q.search, tenantId: q.tenantId, suspended: suspendedFilter(q.status), limit: q.limit, offset: q.offset,
    })) as unknown as ListUsersResult;
  }
  async adminGetUser(id: string): Promise<UserResponse | null> {
    return ((await this.call('adminGetUser', { id })).user as UserResponse | null) ?? null;
  }
  async adminSuspendUser(id: string, reason: string | undefined, actor: AdminActor): Promise<UserResponse> {
    return (await this.call('adminSuspendUser', { id, reason, actorUserId: actor.userId, actorEmail: actor.email }))
      .user as UserResponse;
  }
  async adminUnsuspendUser(id: string, actor: AdminActor): Promise<UserResponse> {
    return (await this.call('adminUnsuspendUser', { id, actorUserId: actor.userId, actorEmail: actor.email }))
      .user as UserResponse;
  }
  /** Store an already-hashed temp password (plaintext never crosses the bus). */
  async adminResetUserPassword(id: string, passwordHash: string, actor: AdminActor): Promise<{ ok: boolean; email: string }> {
    const r = await this.call('adminResetUserPassword', {
      id, passwordHash, actorUserId: actor.userId, actorEmail: actor.email,
    });
    return { ok: Boolean(r.ok), email: String(r.email ?? '') };
  }

  /** Core's view of health: DB reachability + configured optional transports. */
  async getSystemHealth(): Promise<{ database: ServiceStatus; nats: ServiceStatus; redis?: ServiceStatus }> {
    return (await this.call('getSystemHealth', {})).health as {
      database: ServiceStatus;
      nats: ServiceStatus;
      redis?: ServiceStatus;
    };
  }
  /** Whether core has an AI provider configured (no call is made, nothing is billed). */
  async aiStatus(): Promise<{ configured: boolean; provider: string | null; model: string | null }> {
    const p = await this.call('aiStatus', {});
    return { configured: p.configured === true, provider: (p.provider as string | null) ?? null, model: (p.model as string | null) ?? null };
  }
  /**
   * Ask the platform's language model on behalf of the PLATFORM (no school): the
   * call is logged in ai_usage with no tenant. Never throws for a missing key or
   * a provider failure — the status says which.
   */
  async aiCompleteForPlatform(req: { feature: 'admin-assistant'; system: string; prompt: string; userId: string }): Promise<{ status: AiCompleteRpcStatus; text: string }> {
    const p = await this.call('aiComplete', { feature: req.feature, system: req.system, prompt: req.prompt, userId: req.userId });
    return { status: p.status as AiCompleteRpcStatus, text: typeof p.text === 'string' ? p.text : '' };
  }
  /**
   * Structured AI answer for ONE school (metered and capped in core under
   * `feature`, `data-import` unless named). Never throws for a provider state:
   * `status` is 'ok' or the AiError code ('rate_limited', 'cap_exceeded',
   * 'not_configured', …).
   */
  async aiExtractForTenant(
    tenantId: string,
    req: {
      system: string;
      prompt: string;
      tool: { name: string; description: string; inputSchema: Record<string, unknown> };
      userId?: string | null;
      maxTokens?: number;
      feature?: 'data-import' | 'document-fill';
    },
  ): Promise<{ status: 'ok' | AiErrorCode; input: Record<string, unknown> | null }> {
    const p = await this.callTenant('aiExtract', tenantId, {
      feature: req.feature ?? 'data-import', system: req.system, prompt: req.prompt, tool: req.tool, userId: req.userId ?? null, maxTokens: req.maxTokens,
    });
    return { status: p.status as 'ok' | AiErrorCode, input: (p.input as Record<string, unknown> | null) ?? null };
  }
  async adminGetSystemStats(): Promise<SystemStatsResponse> {
    return (await this.call('adminGetSystemStats', {})).stats as SystemStatsResponse;
  }
  async adminGetAuditLogs(q: ListAuditDto): Promise<ListAuditResult> {
    return (await this.call('adminGetAuditLogs', { limit: q.limit, offset: q.offset, excludeTechnical: q.excludeTechnical, actor: q.actor, action: q.action, target: q.target, from: q.from, to: q.to })) as unknown as ListAuditResult;
  }

  /** Audit an operator's backup request; it is only passed on once this succeeded. */
  async adminAuditBackupAction(action: BackupAction, actor: AdminActor): Promise<void> {
    await this.call('adminAuditBackupAction', { action, actorUserId: actor.userId, actorEmail: actor.email });
  }

  // Cross-tenant feedback triage.
  async adminListFeedback(q: ListFeedbackDto): Promise<ListFeedbackResult> {
    return (await this.call('adminListFeedback', {
      search: q.search, tenantId: q.tenantId, status: q.status, type: q.type, limit: q.limit, offset: q.offset,
    })) as unknown as ListFeedbackResult;
  }
  async adminGetFeedback(tenantId: string, id: string): Promise<AdminFeedbackItem | null> {
    return ((await this.call('adminGetFeedback', { tenantId, id })).feedback as AdminFeedbackItem | null) ?? null;
  }
  async adminUpdateFeedbackStatus(
    tenantId: string,
    id: string,
    status: string,
    resolutionLog: string | null | undefined,
    actor: AdminActor,
  ): Promise<void> {
    await this.call('adminUpdateFeedbackStatus', {
      tenantId, id, status, resolutionLog, actorUserId: actor.userId, actorEmail: actor.email,
    });
  }
  async adminQueueFeedbackFix(tenantId: string, id: string, actor: AdminActor): Promise<{ queued: boolean }> {
    const r = await this.call('adminQueueFeedbackFix', { tenantId, id, actorUserId: actor.userId, actorEmail: actor.email });
    return { queued: Boolean(r.queued) };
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
  async resendVerification(email: string, tenantId: string | null): Promise<{ sent: boolean; alreadyVerified: boolean }> {
    return (await this.call('resendVerification', { email, tenantId })) as { sent: boolean; alreadyVerified: boolean };
  }

  // --- self-service password reset (0032) ----------------------------------
  // Core reports the TRUTH (issued/throttled); answering the HTTP caller
  // generically so the endpoint cannot enumerate accounts is the controller's
  // job — see AuthController.forgotPassword.

  /** Mint + email a reset link. `appUrl` is the origin the link must land on. */
  async requestPasswordReset(
    userId: string,
    appUrl: string,
    schoolName?: string | null,
    schoolCode?: string | null,
  ): Promise<{ issued: boolean; throttled: boolean; sent: boolean }> {
    return (await this.call('requestPasswordReset', { userId, appUrl, schoolName: schoolName ?? null, schoolCode: schoolCode ?? null })) as {
      issued: boolean;
      throttled: boolean;
      sent: boolean;
    };
  }

  /** A set-password link for an account THIS school created (home school only, enforced by core). No mail is sent. */
  async issuePasswordSetupLink(userId: string, tenantId: string, appUrl: string, ttlHours: number): Promise<string> {
    return String((await this.call('issuePasswordSetupLink', { userId, tenantId, appUrl, ttlHours })).link ?? '');
  }

  /**
   * Redeem a reset token and set the new password in ONE operation — validating
   * and writing separately would leave a window where a token is known good but
   * not yet spent. The hash is computed gateway-side; core never sees plaintext.
   */
  async resetPasswordWithToken(
    token: string,
    passwordHash: string,
  ): Promise<{ result: 'ok' | 'expired' | 'invalid'; userId?: string; email?: string }> {
    return (await this.call('resetPasswordWithToken', { token, passwordHash })) as {
      result: 'ok' | 'expired' | 'invalid';
      userId?: string;
      email?: string;
    };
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
  async getUserBySso(provider: string, ssoId: string, tenantId: string | null): Promise<UserRecord | null> {
    return ((await this.call('getUserBySso', { provider, ssoId, tenantId })).user as UserRecord | null) ?? null;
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

  async getSetupStatus(): Promise<{ deployment: string; setupRequired: boolean; completed: boolean }> {
    return (await this.call('getSetupStatus', {})) as { deployment: string; setupRequired: boolean; completed: boolean };
  }

  async completeLocalSetup(params: {
    setupToken: string;
    institutionName: string;
    institutionCode: string;
    adminEmail: string;
    passwordHash: string;
    userId: string;
    adminFullName?: string;
    timezone?: string;
    orgType?: string;
    country?: string;
    language?: string;
  }): Promise<{ tenantId: string; userId: string; role: string }> {
    return (await this.call('completeLocalSetup', { ...params })) as { tenantId: string; userId: string; role: string };
  }

  async downloadStoredObject(token: string): Promise<{ data: string; contentType: string; filename: string }> {
    return (await this.call('downloadStoredObject', { token })) as { data: string; contentType: string; filename: string };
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

  /**
   * In-app self-service: a SIGNED-IN account stands up another school and
   * becomes its Admin, with a separate account there (`userId` in the answer).
   * The caller is named by id — proved by their JWT.
   */
  async createSchoolForUser(params: {
    userId: string;
    tenantName: string;
    tenantCode: string;
    orgType?: string;
    country?: string;
    language?: string;
    timezone?: string;
  }): Promise<{ tenantId: string; userId: string; role: string }> {
    return (await this.call('createSchoolForUser', { ...params })) as unknown as {
      tenantId: string;
      userId: string;
      role: string;
    };
  }

  // --- subscription change requests (0043) ---------------------------------
  // A school asks the platform owner to move tiers. The tenant-facing calls go
  // through callTenant so core scopes them by req.tenantId — the requesting
  // school is the one whose token reached the gateway, never one a body names.

  async createSubscriptionRequest(
    tenantId: string,
    params: { requestedTier: string; message?: string; requestedBy?: string },
  ): Promise<SubscriptionRequestResponse> {
    return (await this.callTenant('createSubscriptionRequest', tenantId, { ...params }))
      .request as SubscriptionRequestResponse;
  }

  async listSubscriptionRequests(tenantId: string): Promise<SubscriptionRequestResponse[]> {
    return ((await this.callTenant('listSubscriptionRequests', tenantId, {}))
      .requests as SubscriptionRequestResponse[]) ?? [];
  }

  async cancelSubscriptionRequest(tenantId: string, id: string): Promise<SubscriptionRequestResponse> {
    return (await this.callTenant('cancelSubscriptionRequest', tenantId, { id }))
      .request as SubscriptionRequestResponse;
  }

  async adminListSubscriptionRequests(q: {
    status?: string;
    limit?: number;
    offset?: number;
  }): Promise<{ requests: SubscriptionRequestResponse[]; total: number }> {
    return (await this.call('adminListSubscriptionRequests', { ...q })) as unknown as {
      requests: SubscriptionRequestResponse[];
      total: number;
    };
  }

  async adminReviewSubscriptionRequest(
    id: string,
    review: { action: string; note?: string },
    actor: AdminActor,
  ): Promise<SubscriptionRequestResponse> {
    return (
      await this.call('adminReviewSubscriptionRequest', { id, ...review, ...actorPayload(actor) })
    ).request as SubscriptionRequestResponse;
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
  /**
   * A role's permissions only (FeatureGuard, every non-Admin request) — core
   * caches it and skips the member count getRoleByName carries. Falls back to
   * getRoleByName if core predates the operation, so the answer never changes.
   */
  async getRolePermissions(tenantId: string, name: string): Promise<{ found: boolean; permissions: RolePermissions | null }> {
    try {
      const res = await this.callTenant('getRolePermissions', tenantId, { name });
      if (res && typeof res.found === 'boolean') return { found: res.found, permissions: (res.permissions as RolePermissions | null) ?? null };
    } catch {
      /* older core: fall through */
    }
    const role = await this.getRoleByName(tenantId, name);
    return { found: !!role, permissions: role?.permissions ?? null };
  }
  async getRoleByName(tenantId: string, name: string): Promise<RoleRecord | null> {
    return ((await this.callTenant('getRoleByName', tenantId, { name })).role as RoleRecord | null) ?? null;
  }
  async createRole(
    tenantId: string,
    name: string,
    description: string | null,
    permissions?: RolePermissions | null,
  ): Promise<RoleRecord> {
    return (await this.callTenant('createRole', tenantId, { name, description, permissions })).role as RoleRecord;
  }
  async updateRole(
    tenantId: string,
    id: string,
    patch: { name?: string; description?: string | null; permissions?: RolePermissions | null },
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
  /** Suspend/unsuspend a user belonging to THIS tenant (home-school-only, enforced in core). */
  async tenantSuspendUser(tenantId: string, id: string, reason: string | undefined): Promise<SuspendResult> {
    return (await this.callTenant('tenantSuspendUser', tenantId, { id, reason })).user as SuspendResult;
  }
  async tenantUnsuspendUser(tenantId: string, id: string): Promise<SuspendResult> {
    return (await this.callTenant('tenantUnsuspendUser', tenantId, { id })).user as SuspendResult;
  }
  /** Read-only database status (tables/sizes/rows) for the tenant's own schema. */
  async getTenantDatabaseStatus(tenantId: string): Promise<TenantDatabaseStatus> {
    return (await this.callTenant('getTenantDatabaseStatus', tenantId, {})).status as TenantDatabaseStatus;
  }
  /** Copy one academic year's rows into another year of this school. Core checks the Admin role again. */
  async copyAcademicYear(
    tenantId: string,
    input: { userId: string; sourceYearId: string; destinationYearId: string; groups: string[] },
  ): Promise<YearCopyResult> {
    return (await this.callTenant('copyAcademicYear', tenantId, { ...input })).result as YearCopyResult;
  }

  // --- full data export — the school is the envelope's tenant, the file belongs to who asked ---
  async startDataExport(tenantId: string, userId: string): Promise<DataExport> {
    return (await this.callTenant('startDataExport', tenantId, { userId })).export as DataExport;
  }
  async getDataExport(tenantId: string, userId: string): Promise<DataExport | null> {
    return ((await this.callTenant('getDataExport', tenantId, { userId })).export as DataExport | null) ?? null;
  }
  async readDataExport(tenantId: string, userId: string, id: string, offset: number): Promise<{ data: Buffer; done: boolean }> {
    const part = await this.callTenant('readDataExport', tenantId, { userId, id, offset });
    return { data: Buffer.from(String(part.data ?? ''), 'base64'), done: part.done === true };
  }

  // --- branding (white-label) — tenant-scoped ------------------------------
  async getTenantBranding(tenantId: string): Promise<TenantRecord | null> {
    return ((await this.callTenant('getTenantBranding', tenantId, {})).tenant as TenantRecord | null) ?? null;
  }
  async updateTenantBranding(
    tenantId: string,
    patch: {
      logoUrl?: string | null;
      faviconUrl?: string | null;
      primaryColor?: string | null;
      secondaryColor?: string | null;
      loginBackground?: string | null;
      showLogoOnDocuments?: boolean;
      studentNameOrder?: 'first' | 'last';
    },
  ): Promise<TenantRecord> {
    return (await this.callTenant('updateTenantBranding', tenantId, patch)).tenant as TenantRecord;
  }
  /**
   * PUBLIC branding by tenant CODE, for the unauthenticated sign-in page. There
   * is no JWT at /login, so this cannot go through the tenant-scoped read above.
   * Returns null when the code names no tenant → the caller answers 404.
   */
  async getPublicBranding(tenantCode: string): Promise<TenantRecord | null> {
    return ((await this.callTenant('getPublicBranding', tenantCode, { tenantCode })).tenant as TenantRecord | null) ?? null;
  }
  /** Set the tenant's selected theme id (Phase 24). `null` clears to default. */
  async updateTenantTheme(tenantId: string, themeId: string | null): Promise<TenantRecord> {
    return (await this.callTenant('updateTenantTheme', tenantId, { themeId })).tenant as TenantRecord;
  }

  // --- subscriptions — tenant-scoped ---------------------------------------
  async getSubscription(tenantId: string): Promise<SubscriptionRecord> {
    return (await this.callTenant('getSubscription', tenantId, {})).subscription as SubscriptionRecord;
  }
  async updateSubscription(tenantId: string, tier: string): Promise<TenantRecord> {
    return (await this.callTenant('updateSubscription', tenantId, { tier })).tenant as TenantRecord;
  }
  async createStripeCheckout(
    tenantId: string,
    input: { tier: string; interval: string; email: string; returnBase: string },
  ): Promise<{ url: string }> {
    return (await this.callTenant('createStripeCheckout', tenantId, { ...input })) as { url: string };
  }
  async createStripePortal(tenantId: string, returnBase: string): Promise<{ url: string }> {
    return (await this.callTenant('createStripePortal', tenantId, { returnBase })) as { url: string };
  }
  // --- paid self-service registration (control plane) ---------------------
  async registrationPlans(): Promise<RegistrationPlans> {
    return (await this.call('registrationPlans', {})) as unknown as RegistrationPlans;
  }
  async registrationCodeAvailable(code: string): Promise<{ available: boolean }> {
    return { available: Boolean((await this.call('registrationCodeAvailable', { code })).available) };
  }
  async registrationCreate(input: {
    tenantName: string;
    orgType: string;
    country: string;
    contactEmail: string;
    phone?: string;
    language: string;
    tenantCode: string;
    timezone?: string;
    adminFullName: string;
    adminEmail: string;
    passwordHash: string;
    tier: string;
    interval: string;
    ipHash?: string;
  }): Promise<{ id: string; accessToken: string; status: string }> {
    return (await this.call('registrationCreate', { ...input })) as { id: string; accessToken: string; status: string };
  }
  async registrationVerifyEmail(token: string): Promise<Record<string, unknown>> {
    return this.call('registrationVerifyEmail', { token });
  }
  async registrationResend(email: string): Promise<void> {
    await this.call('registrationResend', { email });
  }
  async registrationStatus(id: string, accessToken: string): Promise<RegistrationView> {
    return (await this.call('registrationStatus', { id, accessToken })).registration as RegistrationView;
  }
  async registrationCheckout(
    id: string,
    accessToken: string,
    plan: { tier?: string; interval?: string },
  ): Promise<{ url: string }> {
    const res = await this.call('registrationCheckout', { id, accessToken, tier: plan.tier, interval: plan.interval });
    return { url: String(res.url) };
  }
  async adminListRegistrations(q: { status?: string; limit?: number }): Promise<{
    registrations: RegistrationAdminRow[];
    counts: Record<string, number>;
  }> {
    return (await this.call('adminListRegistrations', { status: q.status, limit: q.limit })) as unknown as {
      registrations: RegistrationAdminRow[];
      counts: Record<string, number>;
    };
  }
  async adminRetryRegistration(id: string, actor: AdminActor): Promise<RegistrationAdminRow> {
    return (await this.call('adminRetryRegistration', { id, actorUserId: actor.userId, actorEmail: actor.email }))
      .registration as RegistrationAdminRow;
  }
  async adminCancelRegistration(id: string, actor: AdminActor): Promise<RegistrationAdminRow> {
    return (await this.call('adminCancelRegistration', { id, actorUserId: actor.userId, actorEmail: actor.email }))
      .registration as RegistrationAdminRow;
  }
  async applyStripeWebhook(rawBase64: string, signature: string): Promise<{ received: true }> {
    return (await this.call('applyStripeWebhook', { rawBase64, signature })) as { received: true };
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
  enabledPlugins?: string[];
  limits: { maxStudents: number | null; maxTeachers: number | null; maxClasses: number | null };
  expiresAt: string | null;
  billing?: {
    configured: boolean;
    prices: Record<string, { month: boolean; year: boolean }>;
    status: string | null;
    interval: 'month' | 'year' | null;
    cancelAtPeriodEnd: boolean;
    linked: boolean;
    publishableKey: string | null;
    access?: 'legacy' | 'full' | 'grace' | 'restricted';
  };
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
