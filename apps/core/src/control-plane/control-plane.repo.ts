import { Injectable } from '@nestjs/common';
import {
  PluginManifest,
  DEFAULT_ROLE_NAMES,
  DEFAULT_ROLE_PERMISSIONS,
  RolePermissions,
  normalizeRolePermissions,
  SubscriptionTier,
  TIER_LIMITS,
  FEATURES_MAP,
  encryptField,
  decryptField,
  TECHNICAL_ACTION_PATTERNS,
  TECHNICAL_ENTITY_PATTERNS,
  BillingEffect,
  billingAccess,
  billingGraceDays,
  featuresForAccess,
  type BillingAccessMode,
} from '@eduscola/contracts';
import { v4 as uuid } from 'uuid';
import { Database } from '../database/database.service';
import { CACHE_TTL, TenantCacheService } from '../cache/cache.service';

export interface TenantRow {
  id: string;
  name: string;
  schema_name: string;
  status: string;
  /** White-label branding (data: URIs); null until an Admin uploads one. */
  logo_url: string | null;
  favicon_url: string | null;
  /** Sign-in palette. NOT NULL with the EduScola defaults, so always readable. */
  primary_color: string;
  secondary_color: string;
  /** Sign-in background image (data: URI); null until an Admin uploads one. */
  login_background: string | null;
  /** Selected predefined theme id (0030); null = default / own branding colours. */
  theme: string | null;
  /** Subscription tier + usage caps (null cap = unlimited / enterprise). */
  subscription_tier: SubscriptionTier;
  max_students: number | null;
  max_teachers: number | null;
  max_classes: number | null;
  subscription_expires_at: string | null;
  /**
   * Organization profile captured by the registration wizard (see 0020). All
   * null for orgs created before it, or through the minimal payload — null
   * means "never asked", not "unknown".
   */
  org_type: string | null;
  country: string | null;
  language: string | null;
  /** Contact person is PII — encrypted at rest, decrypted by mapTenant(). */
  contact_person: string | null;
  created_at: string;
  timezone: string;
  /** Super Admin backoffice (0022): tenant suspension + subscription provenance. */
  is_suspended: boolean;
  suspended_at: string | null;
  suspended_reason: string | null;
  subscription_updated_at: string | null;
  subscription_updated_by: string | null;
  /** Stripe linkage. Absent until migration 0063 has been applied. */
  stripe_customer_id?: string | null;
  stripe_subscription_id?: string | null;
  stripe_price_id?: string | null;
  stripe_status?: string | null;
  stripe_interval?: string | null;
  stripe_cancel_at_period_end?: boolean | null;
  /** Tenant soft-delete (0035): NULL until an operator deletes the organization. */
  deleted_at: string | null;
  delete_expires_at: string | null;
  deleted_by: string | null;
}
export interface PluginRow {
  id: string;
  name: string;
  version: string;
  manifest: PluginManifest;
}
export interface PluginInstallationRow {
  tenant_id: string;
  plugin_id: string;
  status: 'installed' | 'enabled' | 'disabled' | 'failed' | 'uninstalled';
  installed_version: string | null;
  installed_at: string | null;
  updated_at: string | null;
  has_configuration: boolean;
  last_error: string | null;
}
export interface UserRow {
  id: string;
  email: string;
  password_hash: string;
  /**
   * The school this row was read FOR: the home school from a plain user read,
   * the membership's school from getUserForTenant/listUsers (0036).
   */
  tenant_id: string | null;
  /** users.tenant_id — the account's HOME school, whichever school it was read for. */
  home_tenant_id?: string | null;
  role_id: string | null;
  /** Role NAME in `tenant_id`, resolved by a LEFT JOIN on roles (null if unassigned). */
  role: string | null;
  /** Email verification state (see 0015 migration). */
  email_verified: boolean;
  /** MFA state (see 0016). The secret itself is fetched separately (sensitive). */
  mfa_enabled: boolean;
  /** Tokens issued before this instant are rejected (log-out-everywhere). */
  sessions_valid_after: string | null;
  /** Optional display name (self-service registration). */
  full_name: string | null;
  /** Microsoft Teams provisioning state (see 0018). */
  teams_status: 'pending' | 'active' | 'failed';
  teams_aad_id: string | null;
  teams_error: string | null;
  teams_provisioned_at: string | null;
  /** Phone is PII — encrypted at rest, decrypted by mapUser() (see 0020). */
  phone: string | null;
  /** Consent timestamps (null = not accepted). See 0020. */
  terms_accepted_at: string | null;
  privacy_accepted_at: string | null;
  created_at: string;
  /** Super Admin backoffice (0022): platform-owner flag + user suspension. */
  is_super_admin: boolean;
  is_suspended: boolean;
  suspended_at: string | null;
  suspended_reason: string | null;
  /**
   * Platform administration profile (§9, 0033). NULL = unrestricted, which is
   * every super admin predating this column — additive by construction.
   */
  admin_profile: string | null;
}

/** A row of the cross-tenant super-admin audit trail (control_plane, 0022). */
export interface SuperAdminAuditRow {
  /** BIGSERIAL — pg returns bigint as a string. */
  id: string;
  actor_user_id: string | null;
  actor_email: string | null;
  action: string;
  target_type: string | null;
  target_id: string | null;
  tenant_id: string | null;
  detail: Record<string, unknown> | null;
  created_at: string;
}

/**
 * A row of `leads` (0031) — the platform's own commercial pipeline, fed by the
 * marketing site's contact and demo-request forms. `name`/`phone` come back
 * DECRYPTED (mapLead); every other column is stored verbatim.
 */
export interface LeadRow {
  /** BIGSERIAL — pg returns bigint as a string. */
  id: string;
  kind: string;
  name: string;
  email: string;
  phone: string | null;
  organization: string | null;
  job_title: string | null;
  country: string | null;
  message: string | null;
  /** Demo-qualification answers; `{}` for a contact-form lead. */
  details: Record<string, unknown>;
  utm_source: string | null;
  utm_medium: string | null;
  utm_campaign: string | null;
  utm_term: string | null;
  utm_content: string | null;
  page_url: string | null;
  status: string;
  notes: string | null;
  consent_at: string | null;
  created_at: string;
  updated_at: string;
}

/** What the gateway hands `insertLead` — validated CreateLeadDto, minus anti-spam. */
export interface NewLead {
  kind: string;
  name: string;
  email: string;
  phone?: string | null;
  organization?: string | null;
  jobTitle?: string | null;
  country?: string | null;
  message?: string | null;
  details?: Record<string, unknown>;
  utm?: { source?: string; medium?: string; campaign?: string; term?: string; content?: string };
  pageUrl?: string | null;
  /** True = the visitor ticked the privacy notice; stamped server-side. */
  consent?: boolean;
}

/**
 * A row of `subscription_requests` (0043) — a school asking the platform owner
 * to change its tier. `tenant_name`, `requested_by_email` and
 * `reviewed_by_email` are JOINED for display, not stored on the row.
 */
export interface SubscriptionRequestRow {
  id: string;
  tenant_id: string;
  tenant_name?: string | null;
  current_tier: string;
  requested_tier: string;
  status: string;
  message: string | null;
  requested_by: string | null;
  requested_by_email?: string | null;
  requested_at: string;
  reviewed_by: string | null;
  reviewed_by_email?: string | null;
  reviewed_at: string | null;
  review_note: string | null;
}

/** A row of `cms_documents` (0033). See packages/contracts/src/cms.ts. */
export interface CmsDocumentRow {
  id: string;
  kind: string;
  slug: string;
  locale: string;
  title: string;
  data: Record<string, unknown>;
  seo: Record<string, unknown>;
  status: string;
  position: number;
  version: number;
  published_at: string | null;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
}

/** What `insertCmsDocument` takes — a validated CreateCmsDocumentDto. */
export interface NewCmsDocument {
  kind: string;
  slug: string;
  locale: string;
  title: string;
  data?: Record<string, unknown>;
  seo?: Record<string, unknown>;
  position?: number;
}

/** A row of `cms_revisions` — one per save, append-only. */
export interface CmsRevisionRow {
  id: string;
  document_id: string;
  version: number;
  title: string;
  data: Record<string, unknown>;
  seo: Record<string, unknown>;
  status: string;
  note: string | null;
  author_email: string | null;
  created_at: string;
}

/** A row of `cms_media`. `data_uri` is '' on list reads (see listCmsMedia). */
export interface CmsMediaRow {
  id: string;
  filename: string;
  mime_type: string;
  data_uri: string;
  alt: string;
  size_bytes: number;
  uploaded_by: string | null;
  created_at: string;
}

/** One analytics event as handed to `insertSiteEvents`. */
export interface NewSiteEvent {
  event: string;
  path?: string | null;
  referrer?: string | null;
  utmSource?: string | null;
  utmMedium?: string | null;
  utmCampaign?: string | null;
  language?: string | null;
  country?: string | null;
  visitId?: string | null;
  meta?: Record<string, string>;
}

/** The raw aggregates behind the §16 dashboard, before ratios are computed. */
export interface SiteAnalyticsRaw {
  visitors: number;
  pageViews: number;
  sources: { source: string; visitors: number }[];
  submissions: { form: string; c: number }[];
  topPages: { path: string; views: number }[];
  campaigns: { campaign: string; visitors: number; conversions: number }[];
  events: { event: string; count: number }[];
  languages: { language: string; visitors: number }[];
  countries: { country: string; visitors: number }[];
  formAbandonments: number;
}

/** A trusted device entry stored in users.trusted_devices (JSONB array). */
export interface TrustedDevice {
  id: string;
  label?: string;
  fp: string;
  lastSeen: string;
}
export interface RoleRow {
  id: string;
  tenant_id: string;
  name: string;
  description: string | null;
  is_default: boolean;
  /** View/write feature grants; null = unrestricted. Always normalized on read. */
  permissions: RolePermissions | null;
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
  // contact_person is PII, encrypted at rest when ENCRYPTION_AT_REST=true —
  // decrypt on the way out (passthrough for plaintext values), mirroring mapUser.
  private static mapTenant(row: TenantRow): TenantRow {
    return { ...row, contact_person: (decryptField(row.contact_person) as string | null) ?? null };
  }
  async getTenant(id: string): Promise<TenantRow | null> {
    const rows = await this.db.controlQuery<TenantRow>(`SELECT * FROM tenants WHERE id=$1`, [id]);
    return rows[0] ? ControlPlaneRepo.mapTenant(rows[0]) : null;
  }
  async listTenants(): Promise<TenantRow[]> {
    const rows = await this.db.controlQuery<TenantRow>(`SELECT * FROM tenants ORDER BY created_at`);
    return rows.map(ControlPlaneRepo.mapTenant);
  }

  /** How many accounts exist. Local first-run setup is open only while this is zero. */
  async countAccounts(): Promise<number> {
    const rows = await this.db.controlQuery<{ n: number }>(`SELECT count(*)::int AS n FROM users`);
    return rows[0]?.n ?? 0;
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
    patch: {
      logoUrl?: string | null;
      faviconUrl?: string | null;
      primaryColor?: string | null;
      secondaryColor?: string | null;
      loginBackground?: string | null;
      showLogoOnDocuments?: boolean;
      studentNameOrder?: 'first' | 'last';
    },
  ): Promise<TenantRow> {
    const rows = await this.db.controlQuery<TenantRow>(
      // The colours are NOT NULL, so a `null` in the patch means "restore the
      // default palette" rather than "store NULL" — COALESCE does that.
      `UPDATE tenants
          SET logo_url                = CASE WHEN $2::boolean THEN $3 ELSE logo_url END,
              favicon_url             = CASE WHEN $4::boolean THEN $5 ELSE favicon_url END,
              primary_color           = CASE WHEN $6::boolean THEN COALESCE($7, '#0A66E0') ELSE primary_color END,
              secondary_color         = CASE WHEN $8::boolean THEN COALESCE($9, '#06B6D4') ELSE secondary_color END,
              login_background        = CASE WHEN $10::boolean THEN $11 ELSE login_background END,
              show_logo_on_documents  = CASE WHEN $12::boolean THEN $13 ELSE show_logo_on_documents END,
              student_name_order      = CASE WHEN $14::boolean THEN $15 ELSE student_name_order END
        WHERE id = $1
      RETURNING *`,
      [
        tenantId,
        patch.logoUrl !== undefined,
        patch.logoUrl ?? null,
        patch.faviconUrl !== undefined,
        patch.faviconUrl ?? null,
        patch.primaryColor !== undefined,
        patch.primaryColor ?? null,
        patch.secondaryColor !== undefined,
        patch.secondaryColor ?? null,
        patch.loginBackground !== undefined,
        patch.loginBackground ?? null,
        patch.showLogoOnDocuments !== undefined,
        patch.showLogoOnDocuments ?? true,
        patch.studentNameOrder !== undefined,
        patch.studentNameOrder ?? 'last',
      ],
    );
    if (!rows[0]) throw new Error('school not found');
    // Invalidate HERE, at the single write path, so both RPC and in-process
    // callers flush the cached tenant row.
    this.cache.invalidateAll(tenantId);
    return rows[0];
  }

  /**
   * Set the tenant's selected theme id (see contracts/theme.ts). Stored as-is;
   * the tier gate + id→colours resolution live in the gateway, so a passed id is
   * assumed already validated. `null` clears back to the default theme.
   */
  async updateTheme(tenantId: string, themeId: string | null): Promise<TenantRow> {
    const rows = await this.db.controlQuery<TenantRow>(
      `UPDATE tenants SET theme = $2 WHERE id = $1 RETURNING *`,
      [tenantId, themeId],
    );
    if (!rows[0]) throw new Error('school not found');
    // Branding/theme is served through the cached tenant row → flush it so the
    // next read (and the sign-in page) sees the new theme immediately.
    this.cache.invalidateAll(tenantId);
    return ControlPlaneRepo.mapTenant(rows[0]);
  }

  // --- subscriptions (control-plane, per-tenant) ---------------------------

  /** The tenant's tier + limits + unlocked feature list. */
  async getSubscription(tenantId: string): Promise<{
    tier: SubscriptionTier;
    features: string[];
    pluginFeatures: string[];
    enabledPluginFeatures: string[];
    enabledPlugins: string[];
    limits: { maxStudents: number | null; maxTeachers: number | null; maxClasses: number | null };
    expiresAt: string | null;
    billing: {
      status: string | null;
      interval: 'month' | 'year' | null;
      cancelAtPeriodEnd: boolean;
      linked: boolean;
      access: BillingAccessMode;
    };
  }> {
    const t = await this.getTenant(tenantId);
    if (!t) throw new Error('school not found');
    const tier = (t.subscription_tier ?? 'starter') as SubscriptionTier;
    const [featureRows, enabledPluginRows] = await Promise.all([
      this.db.controlQuery<{ feature: string; enabled: boolean }>(
        `SELECT feature,
                COALESCE(bool_or(i.status = 'enabled'), false) AS enabled
           FROM plugins p
           LEFT JOIN plugin_installations i ON i.plugin_id=p.id AND i.tenant_id=$1
          CROSS JOIN LATERAL jsonb_array_elements_text(
            COALESCE(
              p.manifest->'marketplace'->'features',
              jsonb_build_array(COALESCE(p.manifest->'marketplace'->>'subscriptionFeature', p.manifest->>'entitlement'))
            )
          ) AS declared(feature)
          GROUP BY feature`,
        [tenantId],
      ),
      this.db.controlQuery<{ plugin_id: string }>(
        `SELECT plugin_id FROM plugin_installations WHERE tenant_id=$1 AND status='enabled'`,
        [tenantId],
      ),
    ]);
    const knownTierFeatures = new Set(Object.values(FEATURES_MAP).flat());
    const pluginRows = featureRows.filter((row) => knownTierFeatures.has(row.feature));
    const access = this.accessFor(t);
    return {
      tier,
      features: featuresForAccess(tier, access),
      pluginFeatures: [...new Set(pluginRows.map((row) => row.feature))],
      enabledPluginFeatures: [...new Set(pluginRows.filter((row) => row.enabled).map((row) => row.feature))],
      enabledPlugins: enabledPluginRows.map((row) => row.plugin_id),
      limits: { maxStudents: t.max_students, maxTeachers: t.max_teachers, maxClasses: t.max_classes },
      expiresAt: t.subscription_expires_at,
      billing: {
        status: t.stripe_status ?? null,
        interval: t.stripe_interval === 'month' || t.stripe_interval === 'year' ? t.stripe_interval : null,
        cancelAtPeriodEnd: t.stripe_cancel_at_period_end === true,
        linked: Boolean(t.stripe_customer_id),
        access,
      },
    };
  }

  /** Paid entitlements. Legacy schools (no Stripe customer) keep the tier they already have. */
  private accessFor(t: { stripe_customer_id?: string | null; stripe_status?: string | null; subscription_expires_at?: string | null } | null): BillingAccessMode {
    return billingAccess({
      linked: Boolean(t?.stripe_customer_id),
      status: t?.stripe_status ?? null,
      expiresAt: t?.subscription_expires_at ?? null,
      nowMs: Date.now(),
      graceDays: billingGraceDays(process.env),
    });
  }

  /**
   * Set a tenant's tier; the usage limits are reset to that tier's defaults.
   * A null cap (enterprise students) is written as SQL NULL. This never deletes
   * students, teachers or classes, including when the school already exceeds
   * the destination cap.
   * `updatedBy` (a super-admin user id) is recorded for provenance when the
   * change comes from the backoffice; it stays null for a tenant's own
   * self-service tier change.
   */
  async updateSubscription(tenantId: string, tier: SubscriptionTier, updatedBy?: string): Promise<TenantRow> {
    const limits = TIER_LIMITS[tier];
    const rows = await this.db.controlQuery<TenantRow>(
      `UPDATE tenants
          SET subscription_tier = $2, max_students = $3, max_teachers = $4, max_classes = $5,
              subscription_updated_at = now(), subscription_updated_by = $6
        WHERE id = $1
      RETURNING *`,
      [tenantId, tier, limits.maxStudents, limits.maxTeachers, limits.maxClasses, updatedBy ?? null],
    );
    if (!rows[0]) throw new Error('school not found');
    // Tier changes what getSubscription/checkFeature return — flush the
    // tenant's cache at the write path (covers RPC AND direct repo callers,
    // e.g. the e2e suites and seed scripts).
    this.cache.invalidateAll(tenantId);
    return rows[0];
  }

  async findTenantIdByStripeCustomer(customerId: string): Promise<string | null> {
    const rows = await this.db.controlQuery<{ id: string }>(
      `SELECT id FROM tenants WHERE stripe_customer_id = $1`,
      [customerId],
    );
    return rows[0]?.id ?? null;
  }

  /**
   * First delivery inserts `processing` and returns `new`. A finished event
   * returns `done`. A second delivery that arrives while the first is still
   * running returns `processing` so the caller can ask Stripe to retry.
   */
  async claimStripeEvent(id: string, type: string): Promise<'new' | 'done' | 'processing'> {
    const inserted = await this.db.controlQuery<{ id: string }>(
      `INSERT INTO stripe_events (id, type, status) VALUES ($1, $2, 'processing')
       ON CONFLICT (id) DO NOTHING
       RETURNING id`,
      [id, type],
    );
    if (inserted[0]) return 'new';
    const rows = await this.db.controlQuery<{ status: string }>(
      `SELECT status FROM stripe_events WHERE id = $1`,
      [id],
    );
    return rows[0]?.status === 'done' ? 'done' : 'processing';
  }

  async finishStripeEvent(id: string): Promise<void> {
    await this.db.controlQuery(`UPDATE stripe_events SET status = 'done' WHERE id = $1`, [id]);
  }

  async releaseStripeEvent(id: string): Promise<void> {
    await this.db.controlQuery(`DELETE FROM stripe_events WHERE id = $1 AND status = 'processing'`, [id]);
  }

  /** Link a Stripe customer. A school that already has a different customer is left unchanged. */
  async rememberStripeCustomer(tenantId: string, customerId: string): Promise<boolean> {
    const rows = await this.db.controlQuery<{ id: string }>(
      `UPDATE tenants SET stripe_customer_id = $2 WHERE id = $1 AND (stripe_customer_id IS NULL OR stripe_customer_id = $2) RETURNING id`,
      [tenantId, customerId],
    );
    if (rows[0]) {
      this.cache.invalidateAll(tenantId);
      return true;
    }
    const existing = await this.db.controlQuery<{ id: string }>(`SELECT id FROM tenants WHERE id = $1`, [tenantId]);
    return Boolean(existing[0]);
  }

  async setStripeStatus(tenantId: string, status: string): Promise<void> {
    const rows = await this.db.controlQuery<{ id: string }>(
      `UPDATE tenants SET stripe_status = $2 WHERE id = $1 AND stripe_status IS DISTINCT FROM 'canceled' RETURNING id`,
      [tenantId, status],
    );
    if (rows[0]) this.cache.invalidateAll(tenantId);
  }

  /**
   * Apply a verified Stripe decision. A tier change writes that tier's caps,
   * including SQL NULL for an unlimited cap, and does not delete students,
   * teachers or classes. A null tier only records the billing status.
   */
  async applyStripeBilling(
    tenantId: string,
    effect: BillingEffect,
    customerId: string | null,
    subscriptionId: string | null,
    eventCreated: number | null = null,
  ): Promise<'applied' | 'stale' | 'duplicate'> {
    const limits = effect.tier ? TIER_LIMITS[effect.tier] : null;
    const rows = await this.db.controlQuery<{ id: string }>(
      `UPDATE tenants
          SET subscription_tier = COALESCE($2, subscription_tier),
              max_students = CASE WHEN $2::text IS NULL THEN max_students ELSE $3 END,
              max_teachers = CASE WHEN $2::text IS NULL THEN max_teachers ELSE $4 END,
              max_classes = CASE WHEN $2::text IS NULL THEN max_classes ELSE $5 END,
              subscription_expires_at = CASE
                WHEN $6::timestamptz IS NOT NULL THEN $6::timestamptz
                WHEN $2::text IS NULL THEN subscription_expires_at
                ELSE NULL
              END,
              subscription_updated_at = now(),
              stripe_event_created = CASE WHEN $14::bigint IS NULL THEN stripe_event_created ELSE $14 END,
              stripe_customer_id = COALESCE($7, stripe_customer_id),
              stripe_subscription_id = CASE WHEN $8::boolean THEN NULL ELSE COALESCE($9, stripe_subscription_id) END,
              stripe_price_id = CASE WHEN $8::boolean THEN NULL ELSE COALESCE($10, stripe_price_id) END,
              stripe_status = $11,
              stripe_interval = CASE WHEN $8::boolean THEN NULL ELSE COALESCE($12, stripe_interval) END,
              stripe_cancel_at_period_end = $13
        WHERE id = $1
          AND ($14::bigint IS NULL OR stripe_event_created IS NULL OR stripe_event_created <= $14)
          AND (
            $8::boolean
            OR $9::text IS NULL
            OR stripe_subscription_id IS NULL
            OR stripe_subscription_id = $9
            OR COALESCE(stripe_status, '') NOT IN ('active', 'trialing', 'past_due', 'unpaid', 'paused')
          )
      RETURNING id`,
      [
        tenantId,
        effect.tier,
        limits?.maxStudents ?? null,
        limits?.maxTeachers ?? null,
        limits?.maxClasses ?? null,
        effect.expiresAt,
        customerId,
        effect.clearSubscription,
        subscriptionId,
        effect.priceId,
        effect.status,
        effect.interval,
        effect.cancelAtPeriodEnd,
        eventCreated,
      ],
    );
    if (!rows[0]) {
      const existing = await this.db.controlQuery<{
        id: string;
        stripe_subscription_id: string | null;
        stripe_status: string | null;
      }>(`SELECT id, stripe_subscription_id, stripe_status FROM tenants WHERE id = $1`, [tenantId]);
      const row = existing[0];
      if (!row) throw new Error('school not found');
      const incoming = effect.clearSubscription ? null : subscriptionId;
      const otherLive =
        Boolean(incoming) &&
        Boolean(row.stripe_subscription_id) &&
        row.stripe_subscription_id !== incoming &&
        ['active', 'trialing', 'past_due', 'unpaid', 'paused'].includes(row.stripe_status ?? '');
      return otherLive ? 'duplicate' : 'stale';
    }
    this.cache.invalidateAll(tenantId);
    return 'applied';
  }

  /**
   * One Checkout at a time for a school. The advisory lock is held on this
   * connection and released before the connection returns to the pool.
   * Reads and the customer link use the same connection.
   */
  async withStripeCheckoutLock<T>(
    tenantId: string,
    fn: (ctx: {
      load: () => Promise<TenantRow | null>;
      linkCustomer: (customerId: string) => Promise<boolean>;
    }) => Promise<T>,
  ): Promise<T> {
    return this.db.withSessionClient(async (client) => {
      await this.db.setControlSearchPath(client);
      await client.query(`SELECT pg_advisory_lock(hashtext('stripe-checkout'), hashtext($1))`, [tenantId]);
      try {
        const load = async () => {
          const rows = await this.db.queryControlClient<TenantRow>(client, `SELECT * FROM tenants WHERE id = $1`, [tenantId]);
          return rows[0] ? ControlPlaneRepo.mapTenant(rows[0]) : null;
        };
        const linkCustomer = async (customerId: string) => {
          const rows = await this.db.queryControlClient<{ id: string }>(
            client,
            `UPDATE tenants SET stripe_customer_id = $2 WHERE id = $1 AND (stripe_customer_id IS NULL OR stripe_customer_id = $2) RETURNING id`,
            [tenantId, customerId],
          );
          if (rows[0]) {
            this.cache.invalidateAll(tenantId);
            return true;
          }
          const existing = await this.db.queryControlClient<{ id: string }>(client, `SELECT id FROM tenants WHERE id = $1`, [tenantId]);
          return Boolean(existing[0]);
        };
        return await fn({ load, linkCustomer });
      } finally {
        await client.query(`SELECT pg_advisory_unlock(hashtext('stripe-checkout'), hashtext($1))`, [tenantId]);
      }
    });
  }

  /** Whether `feature` is unlocked. Restricted mode keeps read and export only. Academic rows stay. */
  async checkFeature(tenantId: string, feature: string): Promise<boolean> {
    const t = await this.getTenant(tenantId);
    const tier = (t?.subscription_tier ?? 'starter') as SubscriptionTier;
    return featuresForAccess(tier, this.accessFor(t)).includes(feature);
  }

  /** Count rows in one of the tenant's schema tables (0 if the table is absent). */
  private async countTenant(tenantId: string, table: string): Promise<number> {
    try {
      const rows = await this.db.tenantQueryForTenant<{ c: number }>(tenantId, `SELECT count(*)::int AS c FROM ${table}`);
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
    if (!t) throw new Error('school not found');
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
  async listPluginInstallations(tenantId: string): Promise<PluginInstallationRow[]> {
    const rows = await this.db.controlQuery<PluginInstallationRow>(
      `SELECT tenant_id, plugin_id, status, installed_version, installed_at, updated_at,
              (configuration IS NOT NULL AND configuration <> '') AS has_configuration, last_error
         FROM plugin_installations WHERE tenant_id=$1 ORDER BY plugin_id`,
      [tenantId],
    );
    return rows.map((row) => ({ ...row, has_configuration: Boolean(row.has_configuration) }));
  }
  async getPluginInstallation(tenantId: string, pluginId: string): Promise<PluginInstallationRow | null> {
    return (await this.listPluginInstallations(tenantId)).find((row) => row.plugin_id === pluginId) ?? null;
  }
  async getPluginConfiguration(tenantId: string, pluginId: string): Promise<Record<string, unknown>> {
    const rows = await this.db.controlQuery<{ configuration: string | null }>(
      `SELECT configuration FROM plugin_installations
        WHERE tenant_id=$1 AND plugin_id=$2 AND status IN ('installed','enabled','disabled')`,
      [tenantId, pluginId],
    );
    if (!rows[0]?.configuration) return {};
    const parsed: unknown = JSON.parse(decryptField(rows[0].configuration) ?? '{}');
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error(`Stored configuration for plugin "${pluginId}" is not a JSON object`);
    }
    return parsed as Record<string, unknown>;
  }
  async installPlugin(tenantId: string, pluginId: string, version: string): Promise<void> {
    await this.db.controlQuery(
      `INSERT INTO plugin_installations
         (tenant_id, plugin_id, status, installed_version, installed_at, updated_at, last_error)
       VALUES ($1,$2,'installed',$3,now(),now(),NULL)
       ON CONFLICT (tenant_id, plugin_id) DO UPDATE SET
         status='installed', installed_version=EXCLUDED.installed_version,
         installed_at=now(), updated_at=now(), last_error=NULL`,
      [tenantId, pluginId, version],
    );
    this.cache.invalidateAll(tenantId);
  }
  async setPluginInstallationStatus(
    tenantId: string,
    pluginId: string,
    status: PluginInstallationRow['status'],
  ): Promise<void> {
    const rows = await this.db.controlQuery(
      `UPDATE plugin_installations SET status=$3, updated_at=now(), last_error=NULL
        WHERE tenant_id=$1 AND plugin_id=$2 RETURNING plugin_id`,
      [tenantId, pluginId, status],
    );
    if (rows.length === 0) throw new Error(`Plugin "${pluginId}" is not installed for tenant "${tenantId}"`);
    this.cache.invalidateAll(tenantId);
  }
  async updatePluginInstallationVersion(tenantId: string, pluginId: string, version: string): Promise<void> {
    const rows = await this.db.controlQuery(
      `UPDATE plugin_installations
          SET installed_version=$3, updated_at=now(), last_error=NULL
        WHERE tenant_id=$1 AND plugin_id=$2 AND status IN ('installed','enabled','disabled') RETURNING plugin_id`,
      [tenantId, pluginId, version],
    );
    if (rows.length === 0) throw new Error(`Plugin "${pluginId}" is not installed for tenant "${tenantId}"`);
  }
  async setPluginConfiguration(tenantId: string, pluginId: string, configuration: Record<string, unknown>): Promise<void> {
    const ciphertext = encryptField(JSON.stringify(configuration));
    const rows = await this.db.controlQuery(
      `UPDATE plugin_installations
          SET configuration=$3, updated_at=now(), last_error=NULL
        WHERE tenant_id=$1 AND plugin_id=$2 AND status IN ('installed','enabled','disabled') RETURNING plugin_id`,
      [tenantId, pluginId, ciphertext],
    );
    if (rows.length === 0) throw new Error(`Plugin "${pluginId}" is not installed for tenant "${tenantId}"`);
  }
  async recordPluginLifecycleFailure(tenantId: string, pluginId: string, message: string): Promise<void> {
    await this.db.controlQuery(
      `INSERT INTO plugin_installations
         (tenant_id, plugin_id, status, installed_at, updated_at, last_error)
       VALUES ($1,$2,'failed',now(),now(),$3)
       ON CONFLICT (tenant_id, plugin_id) DO UPDATE SET
         status=CASE WHEN plugin_installations.status='enabled' THEN 'enabled' ELSE 'failed' END,
         updated_at=now(), last_error=EXCLUDED.last_error`,
      [tenantId, pluginId, message.slice(0, 1000)],
    );
    this.cache.invalidateAll(tenantId);
  }
  async withPluginLifecycleLock<T>(tenantId: string, pluginId: string, fn: () => Promise<T>): Promise<T> {
    const key = `${tenantId}:${pluginId}`;
    return this.db.withSessionClient(async (client) => {
      await client.query(`SELECT pg_advisory_lock(hashtext('plugin-lifecycle'), hashtext($1))`, [key]);
      try {
        return await fn();
      } finally {
        await client.query(`SELECT pg_advisory_unlock(hashtext('plugin-lifecycle'), hashtext($1))`, [key]);
      }
    });
  }
  async hasInstalledDependents(tenantId: string, pluginId: string): Promise<boolean> {
    const rows = await this.db.controlQuery(
      `SELECT 1 FROM plugin_installations dependent
         JOIN plugins p ON p.id=dependent.plugin_id
        WHERE dependent.tenant_id=$1
          AND dependent.status IN ('installed','enabled','disabled')
          AND p.manifest->'dependencies' ? $2
        LIMIT 1`,
      [tenantId, pluginId],
    );
    return rows.length > 0;
  }
  async recordPluginLifecycleOperation(
    params: {
      tenantId: string;
      pluginId: string;
      operation: 'install' | 'activate' | 'deactivate' | 'configure' | 'update' | 'uninstall';
      status: 'succeeded' | 'failed';
      actorUserId?: string | null;
      actorEmail?: string | null;
      detail?: string | null;
    },
  ): Promise<void> {
    await this.db.controlQuery(
      `INSERT INTO plugin_lifecycle_operations
         (id, tenant_id, plugin_id, operation, status, actor_user_id, actor_email, detail)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [
        uuid(),
        params.tenantId,
        params.pluginId,
        params.operation,
        params.status,
        params.actorUserId ?? null,
        params.actorEmail ?? null,
        params.detail?.slice(0, 1000) ?? null,
      ],
    );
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
      `INSERT INTO plugin_installations (tenant_id, plugin_id, status, installed_version, installed_at, updated_at, enabled_at)
       SELECT $1,$2,'enabled',p.version,now(),now(),now() FROM plugins p WHERE p.id=$2
       ON CONFLICT (tenant_id, plugin_id) DO UPDATE SET
         status='enabled', enabled_at=now(), installed_version=COALESCE(plugin_installations.installed_version, EXCLUDED.installed_version),
         installed_at=COALESCE(plugin_installations.installed_at, now()), updated_at=now(), last_error=NULL`,
      [tenantId, pluginId],
    );
    this.cache.invalidateAll(tenantId);
  }
  async disablePlugin(tenantId: string, pluginId: string): Promise<void> {
    await this.db.controlQuery(
      `UPDATE plugin_installations SET status='disabled' WHERE tenant_id=$1 AND plugin_id=$2`,
      [tenantId, pluginId],
    );
    this.cache.invalidateAll(tenantId);
  }
  async isEnabled(tenantId: string, pluginId: string): Promise<boolean> {
    // Read on every bus request (plugin runtime guard): cached per tenant, flushed
    // by every installation status write above (installPlugin, setPluginInstallationStatus,
    // recordPluginLifecycleFailure, enablePlugin, disablePlugin all invalidateAll).
    return this.cache.getOrSet(tenantId, `plugin-enabled:${pluginId}`, CACHE_TTL.pluginEnabled, async () => {
      const rows = await this.db.controlQuery(
        `SELECT 1 FROM plugin_installations WHERE tenant_id=$1 AND plugin_id=$2 AND status='enabled'`,
        [tenantId, pluginId],
      );
      return rows.length > 0;
    });
  }
  async enabledTenantsFor(pluginId: string): Promise<string[]> {
    const rows = await this.db.controlQuery<{ tenant_id: string }>(
      `SELECT tenant_id FROM plugin_installations WHERE plugin_id=$1 AND status='enabled'`,
      [pluginId],
    );
    return rows.map((r) => r.tenant_id);
  }

  // --- users (one account per school, 0062) ---------------------------------
  // Accounts live in the control plane, and each belongs to ONE school
  // (tenant_id, mirrored by its single user_tenants row). The same e-mail may
  // have an account in every school: an e-mail alone names nobody, so a lookup
  // by e-mail always says in which school.
  async insertUser(
    id: string,
    email: string,
    passwordHash: string,
    tenantId: string,
    fullName?: string | null,
  ): Promise<void> {
    // full_name is PII → encrypt at rest like everywhere else (passthrough when
    // ENCRYPTION_AT_REST is off). Omitted (undefined) keeps the legacy 4-arg
    // callers writing a NULL name exactly as before.
    const rows = await this.db.controlQuery<{ id: string }>(
      `INSERT INTO users (id, email, password_hash, tenant_id, full_name) VALUES ($1,$2,$3,$4,$5)
       ON CONFLICT (email, tenant_id) DO NOTHING
       RETURNING id`,
      [id, email, passwordHash, tenantId, fullName ? encryptField(fullName) : null],
    );
    // The address already has an account in this school → nothing was inserted.
    if (rows.length === 0) return;
    await this.addMembership(id, tenantId, null);
  }
  /** Every users column the app reads, EXCEPT tenant_id and the role — those
   *  depend on which school the row is being read for (home vs a membership). */
  private static readonly USER_COLUMNS =
    `u.id, u.email, u.password_hash, u.email_verified,
            u.mfa_enabled, u.sessions_valid_after, u.full_name, u.teams_status,
            u.teams_aad_id, u.teams_error, u.teams_provisioned_at, u.phone,
            u.terms_accepted_at, u.privacy_accepted_at, u.created_at,
            u.is_super_admin, u.is_suspended, u.suspended_at, u.suspended_reason,
            u.admin_profile`;
  // The role NAME is resolved by a LEFT JOIN so a login can stamp it into the JWT.
  private static readonly USER_SELECT =
    `SELECT ${ControlPlaneRepo.USER_COLUMNS}, u.tenant_id, u.tenant_id AS home_tenant_id,
            u.role_id, r.name AS role
       FROM users u LEFT JOIN roles r ON r.id = u.role_id`;
  /**
   * The same row shape read THROUGH a membership: identical user columns, but
   * tenant_id and role_id/role are the SCHOOL BEING READ and the role held
   * there — because a person's role is per school. Every read of "who is in
   * this tenant / what may they do here" must use this one; USER_SELECT answers
   * only for the home school.
   *
   * tenant_id being the membership's school (not u.tenant_id) is load-bearing:
   * this row is what a login mints the JWT from, so returning the home school
   * here would sign someone into the wrong tenant. The home school is still
   * available as home_tenant_id.
   */
  private static readonly MEMBER_SELECT =
    `SELECT ${ControlPlaneRepo.USER_COLUMNS}, m.tenant_id, u.tenant_id AS home_tenant_id,
            m.role_id, r.name AS role
       FROM user_tenants m
       JOIN users u ON u.id = m.user_id
       LEFT JOIN roles r ON r.id = m.role_id`;
  // full_name and phone are PII, encrypted at rest when ENCRYPTION_AT_REST=true —
  // decrypt on the way out (passthrough for plaintext values).
  private static mapUser(row: UserRow): UserRow {
    return {
      ...row,
      full_name: (decryptField(row.full_name) as string | null) ?? null,
      phone: (decryptField(row.phone) as string | null) ?? null,
    };
  }
  /** The account an address has IN ONE SCHOOL. Null when it has none there, whatever it has elsewhere. */
  async getAccount(email: string, tenantId: string): Promise<UserRow | null> {
    const rows = await this.db.controlQuery<UserRow>(
      `${ControlPlaneRepo.MEMBER_SELECT} WHERE u.email=$1 AND m.tenant_id=$2`,
      [email, tenantId],
    );
    return rows[0] ? ControlPlaneRepo.mapUser(rows[0]) : null;
  }
  /**
   * Every account of an address, in all schools: only for a request that names no
   * school (a sign-in or forgotten password on the main site). The platform owner's
   * account first, then the oldest. Never show the result to a school.
   */
  async listAccountsByEmail(email: string): Promise<UserRow[]> {
    const rows = await this.db.controlQuery<UserRow>(
      `${ControlPlaneRepo.USER_SELECT} WHERE u.email=$1 ORDER BY u.is_super_admin DESC, u.created_at, u.id LIMIT 20`,
      [email],
    );
    return rows.map((r) => ControlPlaneRepo.mapUser(r));
  }
  /** First of listAccountsByEmail: for scripts and test suites, where an address has one account. */
  async getUserByEmail(email: string): Promise<UserRow | null> {
    return (await this.listAccountsByEmail(email))[0] ?? null;
  }
  async getUserById(id: string): Promise<UserRow | null> {
    const rows = await this.db.controlQuery<UserRow>(`${ControlPlaneRepo.USER_SELECT} WHERE u.id=$1`, [id]);
    return rows[0] ? ControlPlaneRepo.mapUser(rows[0]) : null;
  }
  /** Resolve many users in ONE query (e.g. feedback reporters for search/display). */
  async getUsersByIds(ids: string[]): Promise<UserRow[]> {
    if (ids.length === 0) return [];
    const rows = await this.db.controlQuery<UserRow>(
      `${ControlPlaneRepo.USER_SELECT} WHERE u.id = ANY($1::uuid[])`,
      [ids],
    );
    return rows.map((r) => ControlPlaneRepo.mapUser(r));
  }
  /**
   * All of a tenant's user accounts (admin user-management listing) — everyone
   * with a MEMBERSHIP here, whether this is their home school or one they were
   * added to. The role is the one they hold IN THIS SCHOOL.
   */
  async listUsers(tenantId: string): Promise<UserRow[]> {
    const rows = await this.db.controlQuery<UserRow>(
      `${ControlPlaneRepo.MEMBER_SELECT} WHERE m.tenant_id=$1 ORDER BY u.created_at`,
      [tenantId],
    );
    return rows.map((r) => ControlPlaneRepo.mapUser(r));
  }

  // --- the school an account belongs to (0036, one per account since 0062) ---

  /**
   * Read an account AS A MEMBER of one school: the user columns with the role
   * they hold there. Returns null when they are not a member — which is what
   * makes a login for the wrong school fail closed.
   */
  async getUserForTenant(userId: string, tenantId: string): Promise<UserRow | null> {
    const rows = await this.db.controlQuery<UserRow>(
      `${ControlPlaneRepo.MEMBER_SELECT} WHERE m.user_id=$1 AND m.tenant_id=$2`,
      [userId, tenantId],
    );
    return rows[0] ? ControlPlaneRepo.mapUser(rows[0]) : null;
  }

  /** Is this account a member of this school? (fail-closed membership check) */
  async isMember(userId: string, tenantId: string): Promise<boolean> {
    const rows = await this.db.controlQuery<{ user_id: string }>(
      `SELECT user_id FROM user_tenants WHERE user_id=$1 AND tenant_id=$2`,
      [userId, tenantId],
    );
    return rows.length > 0;
  }

  /**
   * Write an account's membership row: its school and the role held there. A role
   * may only come from THAT school's roles. Naming a school other than the
   * account's own fails on user_tenants_one_school_key: an account is never shared.
   */
  async addMembership(userId: string, tenantId: string, roleId: string | null): Promise<void> {
    if (roleId !== null) {
      const role = await this.getRoleById(tenantId, roleId);
      if (!role) throw new Error('role not found');
    }
    await this.db.controlQuery(
      `INSERT INTO user_tenants (user_id, tenant_id, role_id) VALUES ($1,$2,$3)
       ON CONFLICT (user_id, tenant_id) DO UPDATE SET role_id = EXCLUDED.role_id`,
      [userId, tenantId, roleId],
    );
    // Keep the home school's legacy columns in step, so every reader that still
    // goes through users.role_id (JWT minting for the home school, role counts)
    // sees the same answer as the membership.
    await this.db.controlQuery(`UPDATE users SET role_id=$1 WHERE id=$2 AND tenant_id=$3`, [
      roleId,
      userId,
      tenantId,
    ]);
  }

  /**
   * A separate account for the same person in a school they are creating: they start
   * with the password, two-step sign-in and profile they have now, and from then on
   * the two accounts have nothing in common. Never the platform-owner flag.
   */
  async copyAccountToSchool(sourceId: string, id: string, tenantId: string): Promise<void> {
    await this.db.controlQuery(
      `INSERT INTO users (id, tenant_id, email, password_hash, full_name, phone, email_verified, email_verified_at,
                          mfa_secret, mfa_enabled, mfa_recovery_codes, terms_accepted_at, privacy_accepted_at,
                          avatar, avatar_thumb, cover)
       SELECT $2, $3, email, password_hash, full_name, phone, email_verified, email_verified_at,
              mfa_secret, mfa_enabled, mfa_recovery_codes, terms_accepted_at, privacy_accepted_at,
              avatar, avatar_thumb, cover
         FROM users WHERE id = $1`,
      [sourceId, id, tenantId],
    );
    await this.addMembership(id, tenantId, null);
  }

  // --- Super Admin backoffice (0022) ---------------------------------------
  // Cross-tenant reads/writes for the platform-owner control panel. Every
  // mutating method here has a matching audit write in the RPC layer so an
  // action can never be applied without a trail.

  /** Like USER_SELECT but also joins the tenant name (for the cross-tenant list). */
  private static readonly ADMIN_USER_SELECT =
    `SELECT u.id, u.email, u.password_hash, u.tenant_id, u.role_id, u.email_verified,
            u.mfa_enabled, u.sessions_valid_after, u.full_name, u.teams_status,
            u.teams_aad_id, u.teams_error, u.teams_provisioned_at, u.phone,
            u.terms_accepted_at, u.privacy_accepted_at, u.created_at,
            u.is_super_admin, u.is_suspended, u.suspended_at, u.suspended_reason,
            u.admin_profile,
            (SELECT count(*)::int FROM user_tenants m WHERE m.user_id = u.id) AS school_count,
            r.name AS role, t.name AS tenant_name
       FROM users u
       LEFT JOIN roles r ON r.id = u.role_id
       LEFT JOIN tenants t ON t.id = u.tenant_id`;

  /** Set/clear the platform-owner flag. Used ONLY by the bootstrap script. */
  async setSuperAdmin(userId: string, isSuperAdmin: boolean): Promise<boolean> {
    const rows = await this.db.controlQuery<{ id: string }>(
      `UPDATE users SET is_super_admin=$2 WHERE id=$1 RETURNING id`,
      [userId, isSuperAdmin],
    );
    return rows.length > 0;
  }

  /**
   * Paginated cross-tenant tenant list with search/status/tier filters and a
   * per-tenant user count. `search` matches id (code) or name. NOTE: search on
   * name is a plain ILIKE — if ENCRYPTION_AT_REST encrypts other fields it does
   * not affect tenants.name, which is not encrypted.
   */
  async listTenantsForAdmin(opts: {
    search?: string;
    /** Lifecycle filter. 'active'/'suspended' exclude a deleted organisation; 'deleted' = pending undo or purge. */
    status?: 'active' | 'suspended' | 'deleted';
    tier?: string;
    limit: number;
    offset: number;
  }): Promise<{ rows: Array<TenantRow & { user_count: number }>; total: number }> {
    // The id is matched on its hyphen form too: people type "iteam-university", the id is iteam_university.
    const where = `WHERE ($1::text IS NULL OR t.id ILIKE '%'||replace($1, '-', '_')||'%' OR t.name ILIKE '%'||$1||'%')
                     AND ($2::text IS NULL
                          OR ($2 = 'deleted'   AND t.deleted_at IS NOT NULL)
                          OR ($2 = 'active'    AND t.deleted_at IS NULL AND NOT t.is_suspended)
                          OR ($2 = 'suspended' AND t.deleted_at IS NULL AND t.is_suspended))
                     AND ($3::text IS NULL OR t.subscription_tier = $3)`;
    const filter = [opts.search ?? null, opts.status ?? null, opts.tier ?? null];
    const rows = await this.db.controlQuery<TenantRow & { user_count: number }>(
      `SELECT t.*, (SELECT count(*)::int FROM user_tenants m WHERE m.tenant_id = t.id) AS user_count
         FROM tenants t ${where}
        ORDER BY t.created_at DESC
        LIMIT $4 OFFSET $5`,
      [...filter, opts.limit, opts.offset],
    );
    const totalRows = await this.db.controlQuery<{ c: number }>(
      `SELECT count(*)::int AS c FROM tenants t ${where}`,
      filter,
    );
    return {
      rows: rows.map((r) => ({ ...ControlPlaneRepo.mapTenant(r), user_count: r.user_count })),
      total: totalRows[0]?.c ?? 0,
    };
  }

  /**
   * On-disk size of each tenant's data, in bytes: every table (with its
   * indexes and TOAST, where uploaded files live as bytea) in the tenant's
   * schema plus its per-academic-year schemas, which hold their own rows as
   * INHERITS children, so nothing is counted twice. A tenant whose schema is
   * gone (purged) is absent from the map. Read from the catalogue on every
   * call: sizes change constantly and are never cached.
   */
  async tenantDatabaseSizes(tenantIds: string[]): Promise<Map<string, number>> {
    if (tenantIds.length === 0) return new Map();
    const rows = await this.db.controlQuery<{ tenant_id: string; bytes: string }>(
      `WITH s AS (
         SELECT id AS tenant_id, schema_name FROM tenants WHERE id = ANY($1::text[])
         UNION
         SELECT tenant_id, schema_name FROM tenant_year_schemas WHERE tenant_id = ANY($1::text[])
       )
       SELECT s.tenant_id, COALESCE(sum(pg_total_relation_size(c.oid)), 0)::bigint AS bytes
         FROM s
         JOIN pg_namespace n ON n.nspname = s.schema_name
         LEFT JOIN pg_class c ON c.relnamespace = n.oid AND c.relkind IN ('r', 'm')
        GROUP BY s.tenant_id`,
      [tenantIds],
    );
    return new Map(rows.map((r) => [r.tenant_id, Number(r.bytes)]));
  }

  /**
   * Cheap control-plane user count for a single tenant (list/detail badge).
   * Counts MEMBERS (0036): someone enrolled here from another home school still
   * occupies one of this school's accounts.
   */
  async countUsersInTenant(tenantId: string): Promise<number> {
    const rows = await this.db.controlQuery<{ c: number }>(
      `SELECT count(*)::int AS c FROM user_tenants WHERE tenant_id=$1`,
      [tenantId],
    );
    return rows[0]?.c ?? 0;
  }

  async suspendTenant(tenantId: string, reason: string | null): Promise<TenantRow> {
    const rows = await this.db.controlQuery<TenantRow>(
      `UPDATE tenants SET is_suspended = true, suspended_at = now(), suspended_reason = $2
         WHERE id = $1 RETURNING *`,
      [tenantId, reason],
    );
    if (!rows[0]) throw new Error('client not found');
    this.cache.invalidateAll(tenantId); // suspension is read via the cached tenant row
    return ControlPlaneRepo.mapTenant(rows[0]);
  }

  async unsuspendTenant(tenantId: string): Promise<TenantRow> {
    const rows = await this.db.controlQuery<TenantRow>(
      `UPDATE tenants SET is_suspended = false, suspended_at = NULL, suspended_reason = NULL
         WHERE id = $1 RETURNING *`,
      [tenantId],
    );
    if (!rows[0]) throw new Error('client not found');
    this.cache.invalidateAll(tenantId);
    return ControlPlaneRepo.mapTenant(rows[0]);
  }

  // --- tenant soft-delete (0035) ---------------------------------------------
  // The 15-day undo window: DELETE sets the timestamps, RESTORE clears them,
  // and the daily purge job permanently drops the schema + row once the window
  // has passed. The cached tenant row is flushed on every transition so the
  // gateway's per-request deleted-tenant guard sees the new state immediately.

  /** Soft-delete a tenant: stamps deleted_at + delete_expires_at (now + 15 days).
   *  Idempotent — deleting an already-deleted tenant is a no-op returning the
   *  row as-is. The purger never leaves a row behind, so a found row is always
   *  within (or before) its window; one that has slipped past its window is
   *  still returned unchanged, the cron catches it next run. */
  async softDeleteTenant(tenantId: string, deletedBy: string | null): Promise<TenantRow> {
    const rows = await this.db.controlQuery<TenantRow>(
      `UPDATE tenants
          SET deleted_at = COALESCE(deleted_at, now()),
              delete_expires_at = COALESCE(delete_expires_at, now() + interval '15 days'),
              deleted_by = COALESCE(deleted_by, $2)
        WHERE id = $1
      RETURNING *`,
      [tenantId, deletedBy],
    );
    if (!rows[0]) throw new Error('client not found');
    this.cache.invalidateAll(tenantId);
    return ControlPlaneRepo.mapTenant(rows[0]);
  }

  /**
   * Restore a soft-deleted tenant within its 15-day window. Throws when the
   * window has already passed (the daily purge has not run yet but the tenant is
   * semantically gone) so the gateway can answer 410 Gone. Idempotent — restoring
   * a live tenant returns it unchanged.
   */
  async restoreTenant(tenantId: string): Promise<TenantRow> {
    const row = await this.getTenant(tenantId);
    if (!row) throw new Error('client not found');
    if (row.deleted_at && row.delete_expires_at && new Date(row.delete_expires_at).getTime() < Date.now()) {
      throw new Error('client permanently deleted');
    }
    const rows = await this.db.controlQuery<TenantRow>(
      `UPDATE tenants SET deleted_at = NULL, delete_expires_at = NULL, deleted_by = NULL
        WHERE id = $1 RETURNING *`,
      [tenantId],
    );
    if (!rows[0]) throw new Error('client not found');
    this.cache.invalidateAll(tenantId);
    return ControlPlaneRepo.mapTenant(rows[0]);
  }

  /** Tenants whose 15-day undo window has passed — the daily purge candidates. */
  async listExpiredTenants(): Promise<Array<{ id: string; name: string; deleted_by: string | null; deleted_at: string }>> {
    return this.db.controlQuery(
      `SELECT id, name, deleted_by, deleted_at FROM tenants
        WHERE deleted_at IS NOT NULL AND delete_expires_at IS NOT NULL AND delete_expires_at < now()
        ORDER BY delete_expires_at`,
    );
  }

  /** Usage snapshot: control-plane user count + tenant-schema academic counts. */
  async getTenantUsageData(tenantId: string): Promise<{
    userCount: number;
    studentCount: number;
    teacherCount: number;
    classCount: number;
    tier: SubscriptionTier;
    limits: { maxStudents: number | null; maxTeachers: number | null; maxClasses: number | null };
  }> {
    const t = await this.getTenant(tenantId);
    if (!t) throw new Error('client not found');
    const [userRows, studentCount, teacherCount, classCount] = await Promise.all([
      this.db.controlQuery<{ c: number }>(`SELECT count(*)::int AS c FROM user_tenants WHERE tenant_id=$1`, [tenantId]),
      this.countTenant(tenantId, 'students__student'),
      this.countTenant(tenantId, 'teachers__teacher'),
      this.countTenant(tenantId, 'classes__class'),
    ]);
    return {
      userCount: userRows[0]?.c ?? 0,
      studentCount,
      teacherCount,
      classCount,
      tier: (t.subscription_tier ?? 'starter') as SubscriptionTier,
      limits: { maxStudents: t.max_students, maxTeachers: t.max_teachers, maxClasses: t.max_classes },
    };
  }

  /**
   * Read-only database status for the CALLING tenant's own schema only.
   * Every predicate below is `= current_schema()`/`= current_schema()`'s oid —
   * tenantQueryForTenant() already pins search_path to that one schema before this runs,
   * so there is no client-suppliable value anywhere in the query text and no
   * way to see another tenant's tables. No new plugin/entitlement needed —
   * same "read-only usage count" exception as getTenantUsageData() above.
   */
  async getTenantDatabaseStatus(tenantId: string): Promise<{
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
  }> {
    const rows = await this.db.tenantQueryForTenant<{
      table_name: string;
      row_count: number;
      total_size_bytes: number;
      index_size_bytes: number;
      index_count: number;
      seq_scan: number;
      idx_scan: number;
    }>(
      tenantId,
      `SELECT
         s.relname AS table_name,
         coalesce(s.n_live_tup, 0)::bigint AS row_count,
         pg_total_relation_size(c.oid)::bigint AS total_size_bytes,
         pg_indexes_size(c.oid)::bigint AS index_size_bytes,
         (SELECT count(*)::int FROM pg_indexes i WHERE i.schemaname = s.schemaname AND i.tablename = s.relname) AS index_count,
         coalesce(s.seq_scan, 0)::bigint AS seq_scan,
         coalesce(s.idx_scan, 0)::bigint AS idx_scan
       FROM pg_stat_user_tables s
       JOIN pg_class c ON c.relname = s.relname
         AND c.relnamespace = (SELECT oid FROM pg_namespace WHERE nspname = current_schema())
       WHERE s.schemaname = current_schema()
       ORDER BY total_size_bytes DESC`,
    );
    const tables = rows.map((r) => ({
      name: r.table_name,
      rowCount: Number(r.row_count),
      totalSizeBytes: Number(r.total_size_bytes),
      indexSizeBytes: Number(r.index_size_bytes),
      indexCount: r.index_count,
      seqScans: Number(r.seq_scan),
      idxScans: Number(r.idx_scan),
    }));
    return {
      schema: `t_${tenantId}`,
      tableCount: tables.length,
      totalSizeBytes: tables.reduce((sum, t) => sum + t.totalSizeBytes, 0),
      tables,
    };
  }

  /** One admin-shaped user row (includes tenant name); null if absent. */
  /** Every school an account belongs to, home school first, for the backoffice user page. */
  async listMembershipsForAdmin(
    userId: string,
  ): Promise<Array<{ tenant_id: string; tenant_name: string; role: string | null; is_home: boolean; created_at: string | Date }>> {
    return this.db.controlQuery(
      `SELECT m.tenant_id, t.name AS tenant_name, r.name AS role,
              (u.tenant_id = m.tenant_id) AS is_home, m.created_at
         FROM user_tenants m
         JOIN users u   ON u.id = m.user_id
         JOIN tenants t ON t.id = m.tenant_id
         LEFT JOIN roles r ON r.id = m.role_id
        WHERE m.user_id = $1
        ORDER BY is_home DESC, t.name`,
      [userId],
    );
  }

  async getUserForAdmin(id: string): Promise<(UserRow & { tenant_name: string | null; school_count?: number }) | null> {
    const rows = await this.db.controlQuery<UserRow & { tenant_name: string | null; school_count?: number }>(
      `${ControlPlaneRepo.ADMIN_USER_SELECT} WHERE u.id=$1`,
      [id],
    );
    return rows[0]
      ? { ...ControlPlaneRepo.mapUser(rows[0]), tenant_name: rows[0].tenant_name, school_count: rows[0].school_count }
      : null;
  }

  /**
   * Paginated cross-tenant user list. `search` matches email (always plaintext)
   * or full_name; when ENCRYPTION_AT_REST encrypts full_name, name search won't
   * match ciphertext — email search still works.
   */
  async listUsersForAdmin(opts: {
    search?: string;
    tenantId?: string;
    suspended?: boolean | null;
    limit: number;
    offset: number;
  }): Promise<{ rows: Array<UserRow & { tenant_name: string | null; school_count?: number }>; total: number }> {
    // Filtering by tenant matches MEMBERSHIP (0036), so a person enrolled here
    // from another home school appears in this school's list. tenant_name still
    // names their HOME school — that is the account's own school, not a claim
    // about the filter.
    const where = `WHERE ($1::text IS NULL OR u.email ILIKE '%'||$1||'%' OR u.full_name ILIKE '%'||$1||'%')
                     AND ($2::text IS NULL OR EXISTS (
                           SELECT 1 FROM user_tenants m WHERE m.user_id = u.id AND m.tenant_id = $2))
                     AND ($3::boolean IS NULL OR u.is_suspended = $3)`;
    const filter = [opts.search ?? null, opts.tenantId ?? null, opts.suspended ?? null];
    const rows = await this.db.controlQuery<UserRow & { tenant_name: string | null; school_count?: number }>(
      `${ControlPlaneRepo.ADMIN_USER_SELECT} ${where} ORDER BY u.created_at DESC LIMIT $4 OFFSET $5`,
      [...filter, opts.limit, opts.offset],
    );
    const totalRows = await this.db.controlQuery<{ c: number }>(
      `SELECT count(*)::int AS c FROM users u ${where}`,
      filter,
    );
    return {
      rows: rows.map((r) => ({ ...ControlPlaneRepo.mapUser(r), tenant_name: r.tenant_name, school_count: r.school_count })),
      total: totalRows[0]?.c ?? 0,
    };
  }

  async suspendUser(userId: string, reason: string | null): Promise<(UserRow & { tenant_name: string | null })> {
    // Also invalidates every active session (sessions_valid_after = now) so the
    // user is locked out immediately, not merely blocked at next login.
    const rows = await this.db.controlQuery<{ id: string }>(
      `UPDATE users SET is_suspended = true, suspended_at = now(), suspended_reason = $2,
              sessions_valid_after = now()
         WHERE id = $1 RETURNING id`,
      [userId, reason],
    );
    if (!rows[0]) throw new Error('user not found');
    return (await this.getUserForAdmin(userId))!;
  }

  async unsuspendUser(userId: string): Promise<(UserRow & { tenant_name: string | null })> {
    const rows = await this.db.controlQuery<{ id: string }>(
      `UPDATE users SET is_suspended = false, suspended_at = NULL, suspended_reason = NULL
         WHERE id = $1 RETURNING id`,
      [userId],
    );
    if (!rows[0]) throw new Error('user not found');
    return (await this.getUserForAdmin(userId))!;
  }

  /** Platform totals for the backoffice dashboard. */
  async getSystemStats(): Promise<{
    totalTenants: number;
    suspendedTenants: number;
    totalUsers: number;
    suspendedUsers: number;
    superAdmins: number;
    tenantsByTier: Record<string, number>;
  }> {
    const [tenantAgg, userAgg, tierRows] = await Promise.all([
      this.db.controlQuery<{ total: number; suspended: number }>(
        `SELECT count(*)::int AS total, count(*) FILTER (WHERE is_suspended)::int AS suspended FROM tenants`,
      ),
      this.db.controlQuery<{ total: number; suspended: number; supers: number }>(
        `SELECT count(*)::int AS total,
                count(*) FILTER (WHERE is_suspended)::int AS suspended,
                count(*) FILTER (WHERE is_super_admin)::int AS supers
           FROM users`,
      ),
      this.db.controlQuery<{ subscription_tier: string; c: number }>(
        `SELECT subscription_tier, count(*)::int AS c FROM tenants GROUP BY subscription_tier`,
      ),
    ]);
    const tenantsByTier: Record<string, number> = {};
    for (const r of tierRows) tenantsByTier[r.subscription_tier] = r.c;
    return {
      totalTenants: tenantAgg[0]?.total ?? 0,
      suspendedTenants: tenantAgg[0]?.suspended ?? 0,
      totalUsers: userAgg[0]?.total ?? 0,
      suspendedUsers: userAgg[0]?.suspended ?? 0,
      superAdmins: userAgg[0]?.supers ?? 0,
      tenantsByTier,
    };
  }

  /** Append a super-admin audit row. `detail` MUST never contain secrets. */
  async insertSuperAdminAudit(entry: {
    actorUserId?: string | null;
    actorEmail?: string | null;
    action: string;
    targetType?: string | null;
    targetId?: string | null;
    tenantId?: string | null;
    detail?: Record<string, unknown> | null;
  }): Promise<void> {
    await this.db.controlQuery(
      `INSERT INTO super_admin_audit
         (actor_user_id, actor_email, action, target_type, target_id, tenant_id, detail)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [
        entry.actorUserId ?? null,
        entry.actorEmail ?? null,
        entry.action,
        entry.targetType ?? null,
        entry.targetId ?? null,
        entry.tenantId ?? null,
        entry.detail ? JSON.stringify(entry.detail) : null,
      ],
    );
  }

  async listSuperAdminAudit(
    limit: number,
    offset: number,
    excludeTechnical = true,
    filters: { actor?: string; action?: string; target?: string; from?: string; to?: string } = {},
  ): Promise<{ rows: SuperAdminAuditRow[]; total: number }> {
    const params: unknown[] = [];
    const conds: string[] = [];
    // "contains" match with the user's own %, _ and \ taken literally.
    const contains = (v: string) => `%${v.replace(/[\\%_]/g, '\\$&')}%`;
    if (filters.actor) {
      params.push(contains(filters.actor));
      conds.push(`actor_email ILIKE $${params.length}`);
    }
    if (filters.action) {
      params.push(contains(filters.action));
      conds.push(`action ILIKE $${params.length}`);
    }
    if (filters.target) {
      params.push(contains(filters.target));
      conds.push(`(target_type ILIKE $${params.length} OR target_id ILIKE $${params.length})`);
    }
    if (filters.from) {
      params.push(filters.from);
      conds.push(`created_at >= $${params.length}::date`);
    }
    if (filters.to) {
      params.push(filters.to);
      conds.push(`created_at < ($${params.length}::date + INTERVAL '1 day')`);
    }
    if (excludeTechnical) {
      const tech: string[] = [];
      for (const p of TECHNICAL_ACTION_PATTERNS) {
        params.push(p);
        tech.push(`action ILIKE $${params.length}`);
      }
      for (const p of TECHNICAL_ENTITY_PATTERNS) {
        params.push(p);
        tech.push(`target_type ILIKE $${params.length}`);
      }
      conds.push(`NOT (${tech.join(' OR ')})`);
    }
    params.push(limit, offset);
    const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
    const rows = await this.db.controlQuery<SuperAdminAuditRow>(
      `SELECT id, actor_user_id, actor_email, action, target_type, target_id, tenant_id, detail, created_at
         FROM super_admin_audit ${where} ORDER BY created_at DESC, id DESC LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params,
    );
    const totalRows = await this.db.controlQuery<{ c: number }>(
      `SELECT count(*)::int AS c FROM super_admin_audit ${where}`,
      params.slice(0, params.length - 2),
    );
    return { rows, total: totalRows[0]?.c ?? 0 };
  }

  // --- Teams provisioning (0018) --------------------------------------------
  /**
   * Record the outcome of a provisioning attempt. The AAD object id is only
   * ever added, never cleared (COALESCE) — a later transient failure must not
   * lose the link to the already-created Azure AD account.
   */
  async setTeamsStatus(
    userId: string,
    status: 'pending' | 'active' | 'failed',
    extra: { aadId?: string | null; error?: string | null } = {},
  ): Promise<void> {
    await this.db.controlQuery(
      `UPDATE users
          SET teams_status = $2,
              teams_aad_id = COALESCE($3, teams_aad_id),
              teams_error  = $4,
              teams_provisioned_at = CASE WHEN $2 = 'active' THEN now() ELSE teams_provisioned_at END
        WHERE id = $1`,
      [userId, status, extra.aadId ?? null, extra.error ?? null],
    );
  }
  /**
   * Rotate a user's password hash and log out ALL existing sessions atomically
   * (sessions_valid_after = now), so a leaked old token is dead the moment the
   * password changes. Returns false if no such user id.
   */
  async updateUserPassword(id: string, passwordHash: string): Promise<boolean> {
    const rows = await this.db.controlQuery<{ id: string }>(
      `UPDATE users SET password_hash=$1, sessions_valid_after=now() WHERE id=$2 RETURNING id`,
      [passwordHash, id],
    );
    return rows.length > 0;
  }

  // --- email verification (0015) -------------------------------------------
  // Tokens are opaque, single-use, and unique. A new token overwrites any prior
  // one for the same user (re-request = rotate), and verifying clears it.

  /** Store a fresh verification token + its expiry for a user; marks unverified. */
  async setVerificationToken(userId: string, token: string, expiresAt: Date): Promise<void> {
    await this.db.controlQuery(
      `UPDATE users
          SET verification_token = $2,
              verification_token_expires_at = $3,
              email_verified = false,
              email_verified_at = NULL
        WHERE id = $1`,
      [userId, token, expiresAt.toISOString()],
    );
  }

  /**
   * Redeem a verification token. Returns:
   *   'verified' — token was valid + unexpired; the user is now verified (cleared).
   *   'expired'  — token exists but its 24h window has passed.
   *   'invalid'  — no such token (never issued, already used, or wrong).
   * The user's email is returned on success so the caller can confirm which
   * account was activated.
   */
  async verifyEmailByToken(token: string): Promise<{ result: 'verified' | 'expired' | 'invalid'; email?: string }> {
    const rows = await this.db.controlQuery<{ id: string; email: string; expired: boolean }>(
      `SELECT id, email, (verification_token_expires_at < now()) AS expired
         FROM users WHERE verification_token = $1`,
      [token],
    );
    const row = rows[0];
    if (!row) return { result: 'invalid' };
    if (row.expired) return { result: 'expired', email: row.email };
    await this.db.controlQuery(
      `UPDATE users
          SET email_verified = true,
              email_verified_at = now(),
              verification_token = NULL,
              verification_token_expires_at = NULL
        WHERE id = $1`,
      [row.id],
    );
    return { result: 'verified', email: row.email };
  }

  // --- self-service password reset (0032) ----------------------------------
  // The caller passes the token ALREADY HASHED (sha256). This repo never sees
  // the value that was emailed, which is the point: the column is a verifier,
  // not a credential store. See the 0032 migration for the reasoning.

  /**
   * Store a fresh reset verifier + expiry. Rotating replaces any prior token,
   * so requesting a second reset invalidates the first link.
   *
   * `reset_requested_at` is written for throttling and is NOT cleared on use —
   * it records when a reset was last ASKED FOR, which is what a rate limiter
   * needs to see even after a successful redemption.
   */
  async setResetToken(userId: string, tokenHash: string, expiresAt: Date): Promise<void> {
    await this.db.controlQuery(
      `UPDATE users
          SET reset_token = $2,
              reset_token_expires_at = $3,
              reset_requested_at = now()
        WHERE id = $1`,
      [userId, tokenHash, expiresAt.toISOString()],
    );
  }

  /**
   * Look up a pending reset by its verifier. Returns the account plus whether
   * the window has passed, so the caller can distinguish "expired" (ask for a
   * new link) from "invalid" (nothing to say) in the UI.
   */
  async getUserByResetToken(tokenHash: string): Promise<{ id: string; email: string; tenant_id: string | null; expired: boolean } | null> {
    const rows = await this.db.controlQuery<{ id: string; email: string; tenant_id: string | null; expired: boolean }>(
      `SELECT id, email, tenant_id, (reset_token_expires_at < now()) AS expired
         FROM users WHERE reset_token = $1`,
      [tokenHash],
    );
    return rows[0] ?? null;
  }

  /** Clear a pending reset, making the token strictly single-use. */
  async clearResetToken(userId: string): Promise<void> {
    await this.db.controlQuery(
      `UPDATE users SET reset_token = NULL, reset_token_expires_at = NULL WHERE id = $1`,
      [userId],
    );
  }

  /** When this account last REQUESTED a reset — the per-account throttle input. */
  async getResetRequestedAt(userId: string): Promise<string | null> {
    const rows = await this.db.controlQuery<{ reset_requested_at: string | null }>(
      `SELECT reset_requested_at FROM users WHERE id = $1`,
      [userId],
    );
    return rows[0]?.reset_requested_at ?? null;
  }

  // --- MFA + sessions (0016) -----------------------------------------------
  // The TOTP secret is encrypted at rest with the field cipher (no-op when
  // ENCRYPTION_AT_REST is off). Recovery codes arrive already Argon2id-hashed
  // from the gateway (crypto stays gateway-side).

  /** Store a freshly generated TOTP secret (pending verification; not yet enabled). */
  async setMfaSecret(userId: string, secret: string): Promise<void> {
    await this.db.controlQuery(`UPDATE users SET mfa_secret = $2 WHERE id = $1`, [userId, encryptField(secret)]);
  }
  /** The decrypted TOTP secret, or null if none set. */
  async getMfaSecret(userId: string): Promise<string | null> {
    const rows = await this.db.controlQuery<{ mfa_secret: string | null }>(
      `SELECT mfa_secret FROM users WHERE id = $1`,
      [userId],
    );
    return (decryptField(rows[0]?.mfa_secret) as string | null) ?? null;
  }
  /** Turn MFA on and store the (hashed) recovery codes. */
  async enableMfa(userId: string, recoveryHashes: string[]): Promise<void> {
    await this.db.controlQuery(`UPDATE users SET mfa_enabled = true, mfa_recovery_codes = $2 WHERE id = $1`, [
      userId,
      recoveryHashes,
    ]);
  }
  /** Turn MFA off and wipe the secret + recovery codes. */
  async disableMfa(userId: string): Promise<void> {
    await this.db.controlQuery(
      `UPDATE users SET mfa_enabled = false, mfa_secret = NULL, mfa_recovery_codes = NULL WHERE id = $1`,
      [userId],
    );
  }
  /** The stored (hashed) recovery codes, or [] if none. */
  async getRecoveryHashes(userId: string): Promise<string[]> {
    const rows = await this.db.controlQuery<{ mfa_recovery_codes: string[] | null }>(
      `SELECT mfa_recovery_codes FROM users WHERE id = $1`,
      [userId],
    );
    return rows[0]?.mfa_recovery_codes ?? [];
  }
  /** Replace the recovery-code set (used to remove a code once consumed). */
  async setRecoveryHashes(userId: string, hashes: string[]): Promise<void> {
    await this.db.controlQuery(`UPDATE users SET mfa_recovery_codes = $2 WHERE id = $1`, [userId, hashes]);
  }

  async getTrustedDevices(userId: string): Promise<TrustedDevice[]> {
    const rows = await this.db.controlQuery<{ trusted_devices: TrustedDevice[] | null }>(
      `SELECT trusted_devices FROM users WHERE id = $1`,
      [userId],
    );
    return rows[0]?.trusted_devices ?? [];
  }
  async setTrustedDevices(userId: string, devices: TrustedDevice[]): Promise<void> {
    await this.db.controlQuery(`UPDATE users SET trusted_devices = $2::jsonb WHERE id = $1`, [
      userId,
      JSON.stringify(devices),
    ]);
  }

  /** Log out every existing session for a user (stamp the cut-off = now). */
  async invalidateSessions(userId: string): Promise<void> {
    await this.db.controlQuery(`UPDATE users SET sessions_valid_after = now() WHERE id = $1`, [userId]);
  }

  // --- SSO identity (0017) -------------------------------------------------
  // Column is chosen from a fixed allow-list (never interpolated from input).

  private static ssoColumn(provider: string): 'google_id' | 'microsoft_id' {
    if (provider === 'google') return 'google_id';
    if (provider === 'microsoft') return 'microsoft_id';
    throw new Error(`unknown SSO provider: ${provider}`);
  }

  /** The account linked to a provider's external id in one school; with no school named, the first one (see listAccountsByEmail). */
  async getUserBySso(provider: string, ssoId: string, tenantId: string | null = null): Promise<UserRow | null> {
    const col = ControlPlaneRepo.ssoColumn(provider);
    const rows = await this.db.controlQuery<UserRow>(
      `${ControlPlaneRepo.USER_SELECT} WHERE u.${col} = $1 AND ($2::text IS NULL OR u.tenant_id = $2)
       ORDER BY u.is_super_admin DESC, u.created_at, u.id LIMIT 1`,
      [ssoId, tenantId],
    );
    return rows[0] ? ControlPlaneRepo.mapUser(rows[0]) : null;
  }

  /** Link a provider's external id onto an existing account. */
  async setSsoId(userId: string, provider: string, ssoId: string): Promise<void> {
    const col = ControlPlaneRepo.ssoColumn(provider);
    await this.db.controlQuery(`UPDATE users SET ${col} = $2 WHERE id = $1`, [userId, ssoId]);
  }

  /**
   * Auto-create an account from an SSO profile: bound to `tenantId`, email marked
   * verified (the provider vouches for it), with the given (random, unusable)
   * password hash and the provider's external id linked.
   */
  async createSsoUser(
    id: string,
    email: string,
    passwordHash: string,
    tenantId: string,
    provider: string,
    ssoId: string,
  ): Promise<void> {
    const col = ControlPlaneRepo.ssoColumn(provider);
    await this.db.controlQuery(
      `INSERT INTO users (id, email, password_hash, tenant_id, email_verified, email_verified_at, ${col})
       VALUES ($1,$2,$3,$4,true,now(),$5)
       ON CONFLICT (email, tenant_id) DO NOTHING`,
      [id, email, passwordHash, tenantId, ssoId],
    );
    if (await this.getUserById(id)) await this.addMembership(id, tenantId, null);
  }

  // --- roles (RBAC) --------------------------------------------------------
  // Roles are control-plane + tenant-scoped. `name` is unique per tenant. The
  // four DEFAULT_ROLE_NAMES are seeded per tenant with is_default=true and cannot
  // be deleted via the API.

  /**
   * Seed the system roles for a tenant with their default view/write grants.
   * Idempotent (ON CONFLICT DO NOTHING) — re-seeding an existing tenant never
   * clobbers permissions an Admin may have customised. Admin/Manager seed with
   * NULL permissions (unrestricted); Teacher/Parent/Student get sensible presets.
   */
  async seedDefaultRoles(tenantId: string): Promise<void> {
    for (const name of DEFAULT_ROLE_NAMES) {
      const preset = DEFAULT_ROLE_PERMISSIONS[name] ?? null;
      await this.db.controlQuery(
        `INSERT INTO roles (id, tenant_id, name, is_default, permissions)
         VALUES ($1,$2,$3,true,$4::jsonb)
         ON CONFLICT (tenant_id, name) DO NOTHING`,
        [uuid(), tenantId, name, preset === null ? null : JSON.stringify(preset)],
      );
    }
    this.cache.invalidateAll(tenantId);
  }

  /** Coerce a raw DB row's `permissions` (JSONB) into the canonical shape. */
  private static hydrateRole<T extends { permissions: unknown }>(row: T): T {
    row.permissions = normalizeRolePermissions(row.permissions) as T['permissions'];
    return row;
  }

  // Every role read carries userCount (users assigned) — resolved server-side so
  // the gateway gets it "over the bus" without a second round-trip. Counted over
  // MEMBERSHIPS (0036), not users.role_id: someone whose home is another school
  // still holds a role here, and deleteRole refuses on a non-zero count, so
  // counting only home users would let a role in use be deleted out from under
  // them.
  private static readonly ROLE_SELECT =
    `SELECT r.id, r.tenant_id, r.name, r.description, r.is_default, r.permissions,
            (SELECT count(*)::int FROM user_tenants m WHERE m.role_id = r.id) AS user_count,
            r.created_at, r.updated_at
       FROM roles r`;

  async listRoles(tenantId: string, search?: string): Promise<RoleRow[]> {
    const params: unknown[] = [tenantId];
    let where = 'WHERE r.tenant_id = $1';
    if (search) {
      params.push(`%${search}%`);
      where += ` AND (r.name ILIKE $${params.length} OR r.description ILIKE $${params.length})`;
    }
    const rows = await this.db.controlQuery<RoleRow>(
      `${ControlPlaneRepo.ROLE_SELECT} ${where} ORDER BY r.is_default DESC, r.name ASC`,
      params,
    );
    return rows.map((r) => ControlPlaneRepo.hydrateRole(r));
  }
  async getRoleById(tenantId: string, id: string): Promise<RoleRow | null> {
    const rows = await this.db.controlQuery<RoleRow>(
      `${ControlPlaneRepo.ROLE_SELECT} WHERE r.tenant_id=$1 AND r.id=$2`,
      [tenantId, id],
    );
    return rows[0] ? ControlPlaneRepo.hydrateRole(rows[0]) : null;
  }
  /**
   * Just a role's normalized permissions — what FeatureGuard checks on EVERY
   * non-Admin request. getRoleByName also counts the role's members (a scan of
   * user_tenants: 2 163 rows for "Student" at one school) that the guard never
   * reads. Cached per tenant; every role write below flushes the tenant
   * (createRole, updateRole, deleteRole, seedDefaultRoles), and the short TTL
   * bounds a write made by another process.
   */
  async getRolePermissionsByName(tenantId: string, name: string): Promise<{ found: boolean; permissions: RolePermissions | null }> {
    return this.cache.getOrSet(tenantId, `role-perms:${name}`, CACHE_TTL.rolePermissions, async () => {
      const rows = await this.db.controlQuery<{ permissions: unknown }>(
        `SELECT permissions FROM roles WHERE tenant_id=$1 AND name=$2`,
        [tenantId, name],
      );
      return rows[0] ? { found: true, permissions: normalizeRolePermissions(rows[0].permissions) } : { found: false, permissions: null };
    });
  }

  async getRoleByName(tenantId: string, name: string): Promise<RoleRow | null> {
    const rows = await this.db.controlQuery<RoleRow>(
      `${ControlPlaneRepo.ROLE_SELECT} WHERE r.tenant_id=$1 AND r.name=$2`,
      [tenantId, name],
    );
    return rows[0] ? ControlPlaneRepo.hydrateRole(rows[0]) : null;
  }

  async createRole(
    tenantId: string,
    name: string,
    description: string | null,
    permissions: RolePermissions | string[] | null = null,
  ): Promise<RoleRow> {
    if (await this.getRoleByName(tenantId, name)) {
      throw new Error(`a role named "${name}" already exists`);
    }
    const id = uuid();
    // Grants go in with the row: a create-then-PATCH left the role UNRESTRICTED
    // (NULL) in between, and for good if the PATCH never came.
    const permValue = permissions === null ? null : normalizeRolePermissions(permissions);
    await this.db.controlQuery(
      `INSERT INTO roles (id, tenant_id, name, description, permissions) VALUES ($1,$2,$3,$4,$5::jsonb)`,
      [id, tenantId, name, description, permValue === null ? null : JSON.stringify(permValue)],
    );
    this.cache.invalidateAll(tenantId);
    return (await this.getRoleById(tenantId, id))!;
  }

  async updateRole(
    tenantId: string,
    id: string,
    patch: { name?: string; description?: string | null; permissions?: RolePermissions | string[] | null },
  ): Promise<RoleRow> {
    // Renaming to a name already used by ANOTHER role in this tenant → conflict.
    if (patch.name !== undefined) {
      const clash = await this.getRoleByName(tenantId, patch.name);
      if (clash && clash.id !== id) throw new Error(`a role named "${patch.name}" already exists`);
    }
    // is_default is deliberately NOT updatable here — the flag is protected.
    // permissions: $6::boolean flags "provided", $7 is the JSONB value (null =
    // unrestricted). Any incoming shape (object or legacy array) is normalized to
    // the canonical { view, write } before it is stored.
    const permProvided = patch.permissions !== undefined;
    const permValue = permProvided ? normalizeRolePermissions(patch.permissions) : null;
    const rows = await this.db.controlQuery<{ id: string }>(
      `UPDATE roles
          SET name        = COALESCE($3, name),
              description = CASE WHEN $4::boolean THEN $5 ELSE description END,
              permissions = CASE WHEN $6::boolean THEN $7::jsonb ELSE permissions END,
              updated_at  = now()
        WHERE tenant_id=$1 AND id=$2
      RETURNING id`,
      [
        tenantId, id, patch.name ?? null,
        patch.description !== undefined, patch.description ?? null,
        permProvided, permValue === null ? null : JSON.stringify(permValue),
      ],
    );
    if (!rows[0]) throw new Error('role not found');
    this.cache.invalidateAll(tenantId);
    return (await this.getRoleById(tenantId, id))!;
  }

  async deleteRole(tenantId: string, id: string): Promise<void> {
    const role = await this.getRoleById(tenantId, id);
    if (!role) throw new Error('role not found');
    if (role.is_default) throw new Error('default system roles cannot be deleted');
    if (role.user_count > 0) throw new Error('role is assigned to users and cannot be deleted');
    await this.db.controlQuery(`DELETE FROM roles WHERE tenant_id=$1 AND id=$2`, [tenantId, id]);
    this.cache.invalidateAll(tenantId);
  }

  /**
   * Assign (or clear, with roleId=null) a user's role IN ONE SCHOOL. The user
   * must be a member of that school and the role must belong to it, so an Admin
   * can never reach an account outside their own tenant — the membership check
   * is what replaces the old `user.tenant_id !== tenantId` guard now that an
   * account can belong to several schools.
   */
  async assignRole(tenantId: string, userId: string, roleId: string | null): Promise<void> {
    if (!(await this.isMember(userId, tenantId))) throw new Error('user not found');
    await this.addMembership(userId, tenantId, roleId);
  }

  /** Convenience for seeding: assign a user the tenant's role of a given name (best-effort). */
  async assignRoleByName(tenantId: string, userId: string, roleName: string): Promise<void> {
    const role = await this.getRoleByName(tenantId, roleName);
    if (role) await this.assignRole(tenantId, userId, role.id);
  }

  // --- leads (platform commercial pipeline, 0031) --------------------------
  // The marketing site's contact + demo forms. Control-plane, tenant-free: see
  // the header of packages/contracts/src/lead.ts for why these are not the
  // per-tenant `contact` plugin.

  /**
   * `name` and `phone` are PII and are encrypted at rest exactly like
   * users.full_name (passthrough when ENCRYPTION_AT_REST is off). `email` is
   * NOT — it is the delivery key for the confirmation mail and the field sales
   * search on, the same trade-off users.email already makes.
   */
  private static mapLead(row: LeadRow): LeadRow {
    return {
      ...row,
      name: (decryptField(row.name) as string | null) ?? '',
      phone: (decryptField(row.phone) as string | null) ?? null,
    };
  }

  async insertLead(lead: NewLead): Promise<LeadRow> {
    const rows = await this.db.controlQuery<LeadRow>(
      `INSERT INTO leads (kind, name, email, phone, organization, job_title, country, message,
                          details, utm_source, utm_medium, utm_campaign, utm_term, utm_content,
                          page_url, consent_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10,$11,$12,$13,$14,$15,$16)
       RETURNING *`,
      [
        lead.kind,
        encryptField(lead.name),
        lead.email,
        lead.phone ? encryptField(lead.phone) : null,
        lead.organization ?? null,
        lead.jobTitle ?? null,
        lead.country ?? null,
        lead.message ?? null,
        JSON.stringify(lead.details ?? {}),
        lead.utm?.source ?? null,
        lead.utm?.medium ?? null,
        lead.utm?.campaign ?? null,
        lead.utm?.term ?? null,
        lead.utm?.content ?? null,
        lead.pageUrl ?? null,
        // Server-stamped, never the client's clock — same rule as the
        // registration consents (see 0020 / RegisterSchema).
        lead.consent ? new Date().toISOString() : null,
      ],
    );
    return ControlPlaneRepo.mapLead(rows[0]);
  }

  async listLeads(filter: { kind?: string; status?: string; limit?: number; offset?: number } = {}): Promise<{
    leads: LeadRow[];
    total: number;
  }> {
    const where: string[] = [];
    const params: unknown[] = [];
    if (filter.kind) { params.push(filter.kind); where.push(`kind = $${params.length}`); }
    if (filter.status) { params.push(filter.status); where.push(`status = $${params.length}`); }
    const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
    // Page bounds are parameterised like every other value in this repo — the
    // hygiene rule is absolute, and "it's a clamped number" is how the first
    // interpolated value always gets in.
    const paged = [...params, Math.min(Math.max(filter.limit ?? 50, 1), 200), Math.max(filter.offset ?? 0, 0)];
    const rows = await this.db.controlQuery<LeadRow>(
      `SELECT * FROM leads ${clause} ORDER BY created_at DESC, id DESC
        LIMIT $${paged.length - 1} OFFSET $${paged.length}`,
      paged,
    );
    const totalRows = await this.db.controlQuery<{ c: number }>(
      `SELECT count(*)::int AS c FROM leads ${clause}`,
      params,
    );
    return { leads: rows.map(ControlPlaneRepo.mapLead), total: totalRows[0]?.c ?? 0 };
  }

  async getLead(id: string): Promise<LeadRow | null> {
    const rows = await this.db.controlQuery<LeadRow>(`SELECT * FROM leads WHERE id = $1`, [id]);
    return rows[0] ? ControlPlaneRepo.mapLead(rows[0]) : null;
  }

  // --- subscription change requests (0043) --------------------------------
  // A school asks to move tiers; a super admin approves, and the APPROVAL is
  // what applies it. See packages/contracts/src/subscription-request.ts.

  /** The joined shape every read below returns — display names, not stored columns. */
  private static readonly SUB_REQUEST_SELECT = `
    SELECT r.*, t.name AS tenant_name, ru.email AS requested_by_email, vu.email AS reviewed_by_email
      FROM subscription_requests r
      LEFT JOIN tenants t ON t.id = r.tenant_id
      LEFT JOIN users ru ON ru.id = r.requested_by
      LEFT JOIN users vu ON vu.id = r.reviewed_by`;

  /**
   * File a request. `currentTier` is read HERE from the live tenant row rather
   * than accepted from the caller — the record must not be able to claim the
   * school was on a tier it never held.
   *
   * A second open request is refused by the partial unique index (0043); the
   * pre-check exists to turn that into a readable message instead of a
   * constraint violation, and the index is what actually makes it true under
   * two concurrent submissions.
   */
  async insertSubscriptionRequest(params: {
    tenantId: string;
    requestedTier: string;
    message?: string | null;
    requestedBy?: string | null;
  }): Promise<SubscriptionRequestRow> {
    const tenant = await this.getTenant(params.tenantId);
    if (!tenant) throw new Error(`tenant "${params.tenantId}" not found`);
    const currentTier = tenant.subscription_tier ?? 'starter';
    if (currentTier === params.requestedTier) {
      throw new Error('this organization is already on that plan');
    }
    const open = await this.db.controlQuery<{ id: string }>(
      `SELECT id FROM subscription_requests WHERE tenant_id = $1 AND status = 'pending'`,
      [params.tenantId],
    );
    if (open[0]) throw new Error('a plan change request is already pending for this organization');

    const rows = await this.db.controlQuery<{ id: string }>(
      `INSERT INTO subscription_requests (id, tenant_id, current_tier, requested_tier, message, requested_by)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
      [uuid(), params.tenantId, currentTier, params.requestedTier, params.message ?? null, params.requestedBy ?? null],
    );
    const created = await this.getSubscriptionRequest(rows[0].id);
    if (!created) throw new Error('subscription request creation failed');
    return created;
  }

  async getSubscriptionRequest(id: string): Promise<SubscriptionRequestRow | null> {
    const rows = await this.db.controlQuery<SubscriptionRequestRow>(
      `${ControlPlaneRepo.SUB_REQUEST_SELECT} WHERE r.id = $1`,
      [id],
    );
    return rows[0] ?? null;
  }

  /**
   * One list for both readers. The gateway pins `tenantId` on the tenant-facing
   * route, so a school can only ever see its own — the filter is not optional
   * there, exactly like the public CMS route pinning `status: 'published'`.
   */
  async listSubscriptionRequests(filter: {
    tenantId?: string;
    status?: string;
    limit?: number;
    offset?: number;
  } = {}): Promise<{ requests: SubscriptionRequestRow[]; total: number }> {
    const where: string[] = [];
    const params: unknown[] = [];
    if (filter.tenantId) { params.push(filter.tenantId); where.push(`r.tenant_id = $${params.length}`); }
    if (filter.status) { params.push(filter.status); where.push(`r.status = $${params.length}`); }
    const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
    // Pending first, then newest — an owner opening this page wants the queue,
    // not the archive, and the archive is what fills up over time.
    const paged = [...params, Math.min(Math.max(filter.limit ?? 50, 1), 200), Math.max(filter.offset ?? 0, 0)];
    const rows = await this.db.controlQuery<SubscriptionRequestRow>(
      `${ControlPlaneRepo.SUB_REQUEST_SELECT} ${clause}
        ORDER BY (r.status = 'pending') DESC, r.requested_at DESC
        LIMIT $${paged.length - 1} OFFSET $${paged.length}`,
      paged,
    );
    const totalRows = await this.db.controlQuery<{ c: number }>(
      `SELECT count(*)::int AS c FROM subscription_requests r ${clause}`,
      params,
    );
    return { requests: rows, total: totalRows[0]?.c ?? 0 };
  }

  /**
   * Approve or reject. The `status = 'pending'` in the WHERE clause is the
   * guard: two super admins reviewing the same request race, and the loser
   * updates zero rows and is told so, rather than overwriting the first
   * decision (and, on approve, applying a tier twice).
   *
   * Applying the tier is the CALLER's job (control-plane.rpc), which does it
   * only after this returns a row — so a rejected or already-reviewed request
   * can never move a tenant's plan.
   */
  async reviewSubscriptionRequest(
    id: string,
    review: { status: 'approved' | 'rejected'; reviewedBy?: string | null; note?: string | null },
  ): Promise<SubscriptionRequestRow | null> {
    const rows = await this.db.controlQuery<{ id: string }>(
      `UPDATE subscription_requests
          SET status = $2, reviewed_by = $3, reviewed_at = now(), review_note = $4
        WHERE id = $1 AND status = 'pending'
        RETURNING id`,
      [id, review.status, review.reviewedBy ?? null, review.note ?? null],
    );
    if (!rows[0]) return null;
    return this.getSubscriptionRequest(id);
  }

  /**
   * Withdraw an open request. Scoped by tenant as well as id so one school can
   * never cancel another's — the id alone is guessable enough to matter.
   */
  async cancelSubscriptionRequest(id: string, tenantId: string): Promise<SubscriptionRequestRow | null> {
    const rows = await this.db.controlQuery<{ id: string }>(
      `UPDATE subscription_requests SET status = 'cancelled', reviewed_at = now()
        WHERE id = $1 AND tenant_id = $2 AND status = 'pending'
        RETURNING id`,
      [id, tenantId],
    );
    if (!rows[0]) return null;
    return this.getSubscriptionRequest(id);
  }

  // --- CMS (0033) — editorial administration of the platform's own site ----
  // Draft/publish, per-locale documents, append-only revisions and a media
  // library. See packages/contracts/src/cms.ts for why this is one table.

  /**
   * Read documents. `status` narrows to published (what the public site reads)
   * or draft; omitting it returns both, which is what the editor needs.
   */
  async listCmsDocuments(filter: {
    kind?: string;
    locale?: string;
    slug?: string;
    status?: string;
  } = {}): Promise<CmsDocumentRow[]> {
    const where: string[] = [];
    const params: unknown[] = [];
    for (const [col, val] of [['kind', filter.kind], ['locale', filter.locale], ['slug', filter.slug], ['status', filter.status]] as const) {
      if (val) { params.push(val); where.push(`${col} = $${params.length}`); }
    }
    const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
    return this.db.controlQuery<CmsDocumentRow>(
      `SELECT * FROM cms_documents ${clause} ORDER BY kind, position, slug`,
      params,
    );
  }

  async getCmsDocument(id: string): Promise<CmsDocumentRow | null> {
    const rows = await this.db.controlQuery<CmsDocumentRow>(`SELECT * FROM cms_documents WHERE id = $1`, [id]);
    return rows[0] ?? null;
  }

  async getCmsDocumentBySlug(kind: string, slug: string, locale: string): Promise<CmsDocumentRow | null> {
    const rows = await this.db.controlQuery<CmsDocumentRow>(
      `SELECT * FROM cms_documents WHERE kind = $1 AND slug = $2 AND locale = $3`,
      [kind, slug, locale],
    );
    return rows[0] ?? null;
  }

  /** Create a document. Always starts as a DRAFT — publishing is a separate act. */
  async insertCmsDocument(doc: NewCmsDocument, authorEmail: string | null): Promise<CmsDocumentRow> {
    const rows = await this.db.controlQuery<CmsDocumentRow>(
      `INSERT INTO cms_documents (kind, slug, locale, title, data, seo, position, updated_by)
       VALUES ($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7,$8)
       RETURNING *`,
      [doc.kind, doc.slug, doc.locale, doc.title, JSON.stringify(doc.data ?? {}), JSON.stringify(doc.seo ?? {}), doc.position ?? 0, authorEmail],
    );
    await this.insertCmsRevision(rows[0], 'created', authorEmail);
    return rows[0];
  }

  /**
   * Save an edit. Bumps `version` and appends a revision in the SAME
   * transaction-shaped sequence — history that can silently miss a save is not
   * history, and §10 requires it.
   *
   * An edit NEVER changes `status`: editing a published page must not
   * accidentally unpublish it, and publishing is its own explicit operation.
   */
  async updateCmsDocument(
    id: string,
    patch: { title?: string; data?: Record<string, unknown>; seo?: Record<string, unknown>; position?: number },
    note: string | null,
    authorEmail: string | null,
  ): Promise<CmsDocumentRow> {
    const rows = await this.db.controlQuery<CmsDocumentRow>(
      `UPDATE cms_documents
          SET title      = COALESCE($2, title),
              data       = CASE WHEN $3::boolean THEN $4::jsonb ELSE data END,
              seo        = CASE WHEN $5::boolean THEN $6::jsonb ELSE seo END,
              position   = COALESCE($7, position),
              version    = version + 1,
              updated_by = $8,
              updated_at = now()
        WHERE id = $1
      RETURNING *`,
      [
        id,
        patch.title ?? null,
        patch.data !== undefined, JSON.stringify(patch.data ?? {}),
        patch.seo !== undefined, JSON.stringify(patch.seo ?? {}),
        patch.position ?? null,
        authorEmail,
      ],
    );
    if (!rows[0]) throw new Error('document not found');
    await this.insertCmsRevision(rows[0], note, authorEmail);
    return rows[0];
  }

  /** Publish or unpublish. Recorded in the history like any other change. */
  async setCmsDocumentStatus(id: string, status: string, authorEmail: string | null): Promise<CmsDocumentRow> {
    const rows = await this.db.controlQuery<CmsDocumentRow>(
      `UPDATE cms_documents
          SET status       = $2,
              published_at = CASE WHEN $2 = 'published' THEN now() ELSE NULL END,
              version      = version + 1,
              updated_by   = $3,
              updated_at   = now()
        WHERE id = $1
      RETURNING *`,
      [id, status, authorEmail],
    );
    if (!rows[0]) throw new Error('document not found');
    await this.insertCmsRevision(rows[0], status === 'published' ? 'published' : 'unpublished', authorEmail);
    return rows[0];
  }

  async deleteCmsDocument(id: string): Promise<void> {
    const rows = await this.db.controlQuery<{ id: string }>(`DELETE FROM cms_documents WHERE id = $1 RETURNING id`, [id]);
    if (!rows[0]) throw new Error('document not found');
  }

  private async insertCmsRevision(doc: CmsDocumentRow, note: string | null, authorEmail: string | null): Promise<void> {
    await this.db.controlQuery(
      `INSERT INTO cms_revisions (document_id, version, title, data, seo, status, note, author_email)
       VALUES ($1,$2,$3,$4::jsonb,$5::jsonb,$6,$7,$8)`,
      [doc.id, doc.version, doc.title, JSON.stringify(doc.data), JSON.stringify(doc.seo), doc.status, note, authorEmail],
    );
  }

  async listCmsRevisions(documentId: string, limit = 50): Promise<CmsRevisionRow[]> {
    return this.db.controlQuery<CmsRevisionRow>(
      `SELECT * FROM cms_revisions WHERE document_id = $1 ORDER BY version DESC, id DESC LIMIT $2`,
      [documentId, Math.min(Math.max(limit, 1), 200)],
    );
  }

  /** Restore a past revision as a NEW version — history is never rewritten. */
  async restoreCmsRevision(documentId: string, version: number, authorEmail: string | null): Promise<CmsDocumentRow> {
    const rows = await this.db.controlQuery<CmsRevisionRow>(
      `SELECT * FROM cms_revisions WHERE document_id = $1 AND version = $2`,
      [documentId, version],
    );
    const rev = rows[0];
    if (!rev) throw new Error('revision not found');
    return this.updateCmsDocument(
      documentId,
      { title: rev.title, data: rev.data, seo: rev.seo },
      `restored from version ${version}`,
      authorEmail,
    );
  }

  // --- media library -------------------------------------------------------

  /** `withData` is off for lists: a list of 200 base64 images is megabytes. */
  async listCmsMedia(withData = false): Promise<CmsMediaRow[]> {
    const cols = withData
      ? '*'
      : `id, filename, mime_type, alt, size_bytes, uploaded_by, created_at, '' AS data_uri`;
    return this.db.controlQuery<CmsMediaRow>(`SELECT ${cols} FROM cms_media ORDER BY created_at DESC`);
  }

  async getCmsMedia(id: string): Promise<CmsMediaRow | null> {
    const rows = await this.db.controlQuery<CmsMediaRow>(`SELECT * FROM cms_media WHERE id = $1`, [id]);
    return rows[0] ?? null;
  }

  async insertCmsMedia(m: {
    filename: string;
    mimeType: string;
    dataUri: string;
    alt: string;
    sizeBytes: number;
    uploadedBy: string | null;
  }): Promise<CmsMediaRow> {
    const rows = await this.db.controlQuery<CmsMediaRow>(
      `INSERT INTO cms_media (filename, mime_type, data_uri, alt, size_bytes, uploaded_by)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
      [m.filename, m.mimeType, m.dataUri, m.alt, m.sizeBytes, m.uploadedBy],
    );
    return rows[0];
  }

  async deleteCmsMedia(id: string): Promise<void> {
    const rows = await this.db.controlQuery<{ id: string }>(`DELETE FROM cms_media WHERE id = $1 RETURNING id`, [id]);
    if (!rows[0]) throw new Error('media not found');
  }

  // --- site analytics (0034) ----------------------------------------------

  /** Append a batch of events. One statement, so a page's batch is one round trip. */
  async insertSiteEvents(events: NewSiteEvent[]): Promise<number> {
    if (events.length === 0) return 0;
    const cols = 10;
    const values: string[] = [];
    const params: unknown[] = [];
    for (const e of events) {
      const base = params.length;
      values.push(`($${base + 1},$${base + 2},$${base + 3},$${base + 4},$${base + 5},$${base + 6},$${base + 7},$${base + 8},$${base + 9},$${base + 10}::jsonb)`);
      params.push(
        e.event, e.path ?? null, e.referrer ?? null,
        e.utmSource ?? null, e.utmMedium ?? null, e.utmCampaign ?? null,
        e.language ?? null, e.country ?? null, e.visitId ?? null,
        JSON.stringify(e.meta ?? {}),
      );
    }
    void cols;
    await this.db.controlQuery(
      `INSERT INTO site_events (event, path, referrer, utm_source, utm_medium, utm_campaign, language, country, visit_id, meta)
       VALUES ${values.join(',')}`,
      params,
    );
    return events.length;
  }

  /**
   * Every figure the §16 dashboard needs, in one pass.
   *
   * Nine small aggregates rather than one clever query: each is independently
   * readable, and the table is indexed on (event, created_at) so none of them
   * scans. A dashboard that nobody can reason about is a dashboard nobody
   * trusts.
   */
  async siteAnalytics(from: string, to: string): Promise<SiteAnalyticsRaw> {
    const range = [from, to];
    const q = <T>(sql: string, params: unknown[] = range) => this.db.controlQuery<T>(sql, params);
    // `to` is inclusive, so compare against the START of the following day.
    const WHERE = `WHERE created_at >= $1::date AND created_at < ($2::date + interval '1 day')`;

    const [visitors, pageViews, sources, submissions, topPages, campaigns, events, languages, countries, abandons] =
      await Promise.all([
        q<{ c: number }>(`SELECT count(DISTINCT visit_id)::int AS c FROM site_events ${WHERE}`),
        q<{ c: number }>(`SELECT count(*)::int AS c FROM site_events ${WHERE} AND event = 'page_view'`),
        q<{ source: string; visitors: number }>(
          `SELECT COALESCE(NULLIF(utm_source,''), NULLIF(referrer,''), 'direct') AS source,
                  count(DISTINCT visit_id)::int AS visitors
             FROM site_events ${WHERE}
            GROUP BY 1 ORDER BY visitors DESC LIMIT 20`,
        ),
        q<{ form: string; c: number }>(
          `SELECT COALESCE(meta->>'form','unknown') AS form, count(*)::int AS c
             FROM site_events ${WHERE} AND event = 'form_submit'
            GROUP BY 1`,
        ),
        q<{ path: string; views: number }>(
          `SELECT COALESCE(path,'/') AS path, count(*)::int AS views
             FROM site_events ${WHERE} AND event = 'page_view'
            GROUP BY 1 ORDER BY views DESC LIMIT 20`,
        ),
        q<{ campaign: string; visitors: number; conversions: number }>(
          `SELECT utm_campaign AS campaign,
                  count(DISTINCT visit_id)::int AS visitors,
                  count(*) FILTER (WHERE event = 'form_submit')::int AS conversions
             FROM site_events ${WHERE} AND utm_campaign IS NOT NULL AND utm_campaign <> ''
            GROUP BY 1 ORDER BY conversions DESC, visitors DESC LIMIT 20`,
        ),
        q<{ event: string; count: number }>(
          `SELECT event, count(*)::int AS count FROM site_events ${WHERE} GROUP BY 1 ORDER BY count DESC`,
        ),
        q<{ language: string; visitors: number }>(
          `SELECT COALESCE(NULLIF(language,''),'unknown') AS language, count(DISTINCT visit_id)::int AS visitors
             FROM site_events ${WHERE} GROUP BY 1 ORDER BY visitors DESC LIMIT 20`,
        ),
        q<{ country: string; visitors: number }>(
          `SELECT COALESCE(NULLIF(country,''),'unknown') AS country, count(DISTINCT visit_id)::int AS visitors
             FROM site_events ${WHERE} GROUP BY 1 ORDER BY visitors DESC LIMIT 20`,
        ),
        q<{ c: number }>(`SELECT count(*)::int AS c FROM site_events ${WHERE} AND event = 'form_abandon'`),
      ]);

    return {
      visitors: visitors[0]?.c ?? 0,
      pageViews: pageViews[0]?.c ?? 0,
      sources,
      submissions,
      topPages,
      campaigns,
      events,
      languages,
      countries,
      formAbandonments: abandons[0]?.c ?? 0,
    };
  }

  /** Retention: drop events older than the stated window (privacy policy: 12 months). */
  async pruneSiteEvents(olderThanDays = 365): Promise<number> {
    const rows = await this.db.controlQuery<{ id: string }>(
      `DELETE FROM site_events WHERE created_at < now() - ($1 || ' days')::interval RETURNING id`,
      [String(Math.max(olderThanDays, 1))],
    );
    return rows.length;
  }

  // --- platform administration profiles (0033, §9) -------------------------

  async setAdminProfile(userId: string, profile: string | null): Promise<void> {
    await this.db.controlQuery(`UPDATE users SET admin_profile = $2 WHERE id = $1`, [userId, profile]);
  }

  /**
   * Photo and cover, read on their own. They are absent from USER_COLUMNS on
   * purpose: a list of accounts must not carry every portrait.
   */
  async getUserAppearance(userId: string): Promise<{ avatar: string | null; avatar_thumb: string | null; cover: string | null } | null> {
    const rows = await this.db.controlQuery<{ avatar: string | null; avatar_thumb: string | null; cover: string | null }>(
      `SELECT avatar, avatar_thumb, cover FROM users WHERE id = $1`,
      [userId],
    );
    return rows[0] ?? null;
  }

  async setUserAppearance(
    userId: string,
    patch: { photo?: string | null; thumbnail?: string | null; cover?: string | null },
  ): Promise<void> {
    const sets: string[] = [];
    const params: unknown[] = [userId];
    if (patch.photo !== undefined) {
      params.push(patch.photo);
      sets.push(`avatar = $${params.length}`);
    }
    if (patch.thumbnail !== undefined) {
      params.push(patch.thumbnail);
      sets.push(`avatar_thumb = $${params.length}`);
    }
    if (patch.cover !== undefined) {
      params.push(patch.cover);
      sets.push(`cover = $${params.length}`);
    }
    if (!sets.length) return;
    const rows = await this.db.controlQuery<{ id: string }>(
      `UPDATE users SET ${sets.join(', ')} WHERE id = $1 RETURNING id`,
      params,
    );
    if (!rows[0]) throw new Error('user not found');
  }

  async updateLead(id: string, patch: { status?: string; notes?: string | null }): Promise<LeadRow> {
    const rows = await this.db.controlQuery<LeadRow>(
      `UPDATE leads
          SET status     = COALESCE($2, status),
              notes      = CASE WHEN $3::boolean THEN $4 ELSE notes END,
              updated_at = now()
        WHERE id = $1
      RETURNING *`,
      [id, patch.status ?? null, patch.notes !== undefined, patch.notes ?? null],
    );
    if (!rows[0]) throw new Error('lead not found');
    return ControlPlaneRepo.mapLead(rows[0]);
  }
}
