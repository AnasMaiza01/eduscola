import { Injectable } from '@nestjs/common';
import { Database } from '../database/database.service';
import { ControlPlaneRepo } from '../control-plane/control-plane.repo';
import { PluginRuntime } from '../plugins/plugin-runtime.service';
import { TenantCacheService } from '../cache/cache.service';
import { TenantConnectionPoolService } from '../database/tenant-connection-pool.service';
import { TenantSettingsService } from '../config/tenant-settings.service';
import { YearSchemaService } from './year-schema.service';
import { LoggerService } from '@eduscola/bus';
import { encryptField } from '@eduscola/contracts';

/**
 * Tenant provisioning — the birth of an isolated tenant. Creating a tenant
 * creates a dedicated Postgres schema; that physical boundary IS the isolation.
 * Teardown drops the schema, which makes right-to-erasure a single operation.
 */
@Injectable()
export class ProvisioningService {
  private readonly log;

  constructor(
    private readonly db: Database,
    private readonly repo: ControlPlaneRepo,
    private readonly runtime: PluginRuntime,
    private readonly cache: TenantCacheService,
    private readonly pools: TenantConnectionPoolService,
    private readonly settings: TenantSettingsService,
    private readonly yearSchemas: YearSchemaService,
    logger: LoggerService,
  ) {
    this.log = logger.forComponent('provisioning');
  }

  async provisionTenant(id: string, name: string): Promise<{ id: string; schema: string }> {
    const schema = this.db.schemaFor(id); // validates the id shape
    await this.db.withClient(async (client) => {
      await client.query(`CREATE SCHEMA IF NOT EXISTS "${schema}"`);
    });
    await this.repo.insertTenant(id, name, schema);
    // Seed the four default RBAC roles (Admin/Manager/Teacher/Student) for the
    // new tenant. Idempotent, so a re-provision or boot-time re-seed is safe.
    await this.repo.seedDefaultRoles(id);
    this.log.info('tenant provisioned', { tenantId: id, schema });
    return { id, schema };
  }

  /**
   * Self-service tenant creation: provision a brand-new organization AND its first
   * Admin user in one flow. Atomic by COMPENSATION — a Postgres schema can't be
   * created inside a rollback-able transaction, so on ANY failure we deprovision
   * the tenant (drop schema + delete the tenant row, which cascades roles,
   * entitlements, installations and the user). No partial state is left behind.
   *
   * `tenantCode` becomes the tenant id + schema slug (t_<code>) + JWT tenantId —
   * the same identifier model the existing tenants use. Password hashing stays in
   * the gateway; this receives the already-hashed value.
   */
  async createTenantWithAdmin(params: {
    tenantName: string;
    tenantCode: string;
    email: string;
    passwordHash: string;
    userId: string;
    userFullName?: string;
    timezone?: string;
    // --- Enhanced registration (all optional; omitted by the minimal payload) ---
    phone?: string;
    orgType?: string;
    country?: string;
    language?: string;
    contactPerson?: string;
    /** When the wizard recorded consent. Undefined = never asked, stored NULL. */
    termsAcceptedAt?: string;
    privacyAcceptedAt?: string;
    /** `attachedExisting` tells the caller the email already had an account and
     *  was ENROLLED here — so it must not present a new password as this
     *  person's credentials. */
  }): Promise<{ tenantId: string; userId: string; role: string; attachedExisting: boolean }> {
    const code = params.tenantCode.trim().toLowerCase();
    this.db.schemaFor(code); // validates the code shape up front → throws on a bad code

    // Fail-fast uniqueness check BEFORE provisioning anything (no rollback needed).
    if (await this.repo.getTenant(code)) throw new Error(`a school with code "${code}" already exists`);

    // An email that already has an account is NOT a conflict any more (0036):
    // the same person may own or be enrolled in several schools. We ENROL the
    // existing account as this school's Admin instead of creating a second one —
    // which is why nothing below touches their password, name or consent. Those
    // belong to the person, not to this school, and the caller supplied them for
    // an account that turns out to already exist.
    const existing = await this.repo.getUserByEmail(params.email);

    try {
      // 1. tenant row + dedicated schema + the four default roles. Timezone
      //    resolution: explicit request value > config/tenant-overrides.yml for
      //    this code > config/tenant-defaults.yml > 'UTC'.
      await this.provisionTenant(code, params.tenantName.trim());
      // The organization profile lands in one UPDATE alongside the timezone.
      // COALESCE-free on purpose: this row was just created, so a NULL here is
      // "the wizard didn't ask", not "don't overwrite".
      await this.db.controlQuery(
        `UPDATE tenants
            SET timezone = $1, org_type = $2, country = $3, language = $4, contact_person = $5
          WHERE id = $6`,
        [
          params.timezone ?? this.settings.timezoneFor(code),
          params.orgType ?? null,
          params.country ?? null,
          params.language ?? null,
          // Contact person is PII (passthrough unless ENCRYPTION_AT_REST=true).
          params.contactPerson ? encryptField(params.contactPerson) : null,
          code,
        ],
      );

      // 2. enable every registered plugin for the new tenant — this runs each
      //    plugin's migrations INTO t_<code>, so the org is usable immediately.
      for (const manifest of this.runtime.registeredPlugins()) {
        await this.repo.grantEntitlement(code, manifest.entitlement);
        await this.runtime.enableForTenant(code, manifest.id);
      }

      // 3. the admin account. Either it already exists — in which case we only
      //    ENROL it here, leaving the person's credentials and profile alone —
      //    or we create it bound to the new tenant (crypto done gateway-side).
      const userId = existing?.id ?? params.userId;
      if (existing) {
        await this.repo.addMembership(existing.id, code, null);
      } else {
        await this.repo.insertUser(userId, params.email, params.passwordHash, code);
        const created = await this.repo.getUserById(userId);
        if (!created) throw new Error('user creation failed');
        // Personal details from the wizard. full_name and phone are PII — encrypt
        // at rest (no-op passthrough unless ENCRYPTION_AT_REST=true). The consent
        // timestamps say WHEN the boxes were ticked; NULL = never accepted.
        await this.db.controlQuery(
          `UPDATE users
              SET full_name = $1, phone = $2, terms_accepted_at = $3, privacy_accepted_at = $4
            WHERE id = $5`,
          [
            params.userFullName ? encryptField(params.userFullName) : null,
            params.phone ? encryptField(params.phone) : null,
            params.termsAcceptedAt ?? null,
            params.privacyAcceptedAt ?? null,
            userId,
          ],
        );
      }

      // 4. make them the Admin OF THIS SCHOOL (role seeded in step 1). For an
      //    enrolled account this grants Admin here only — their role in every
      //    other school is untouched.
      await this.repo.assignRoleByName(code, userId, 'Admin');

      this.log.info('tenant + admin created (self-service)', {
        tenantId: code,
        userId,
        attachedExisting: Boolean(existing),
      });
      return { tenantId: code, userId, role: 'Admin', attachedExisting: Boolean(existing) };
    } catch (err) {
      this.log.error('tenant creation failed — rolling back', { tenantId: code, error: (err as Error).message });
      await this.deprovisionTenant(code).catch((e) =>
        this.log.error('rollback failed', { tenantId: code, error: (e as Error).message }),
      );
      throw err;
    }
  }

  /**
   * Self-service school creation for an account that ALREADY EXISTS — the
   * in-app "create another school" path (POST /auth/schools).
   *
   * Standing up a school never required the platform owner's permission
   * (`/auth/register` has always done it for a brand-new account), and asking
   * a super admin to create a SECOND one for someone who is already a customer
   * made no sense. This is the same provisioning, entered from a signed-in
   * session instead of a signup form.
   *
   * The account is identified by ID from the caller's own JWT — never by an
   * email in the body. `createTenantWithAdmin` looks accounts up by email
   * because a signup form is all it has; here the session already proves who
   * this is, so there is no lookup to get wrong and nothing to impersonate.
   *
   * Nothing about the person is touched — no password, name, phone or consent.
   * Those belong to the account, not to this school (same rule as enrolling an
   * existing email during registration).
   */
  async createSchoolForUser(params: {
    userId: string;
    tenantName: string;
    tenantCode: string;
    orgType?: string;
    country?: string;
    language?: string;
    timezone?: string;
  }): Promise<{ tenantId: string; role: string }> {
    const code = params.tenantCode.trim().toLowerCase();
    this.db.schemaFor(code); // validates the code shape up front → throws on a bad code

    const user = await this.repo.getUserById(params.userId);
    if (!user) throw new Error('account not found');
    if (await this.repo.getTenant(code)) throw new Error(`a school with code "${code}" already exists`);

    try {
      await this.provisionTenant(code, params.tenantName.trim());
      await this.db.controlQuery(
        `UPDATE tenants SET timezone = $1, org_type = $2, country = $3, language = $4 WHERE id = $5`,
        [
          params.timezone ?? this.settings.timezoneFor(code),
          params.orgType ?? null,
          params.country ?? null,
          params.language ?? null,
          code,
        ],
      );
      for (const manifest of this.runtime.registeredPlugins()) {
        await this.repo.grantEntitlement(code, manifest.entitlement);
        await this.runtime.enableForTenant(code, manifest.id);
      }
      // Membership + Admin here only. Their role in every other school — and
      // which school is their HOME — is untouched: this is an additional
      // school, not a move.
      await this.repo.addMembership(params.userId, code, null);
      await this.repo.assignRoleByName(code, params.userId, 'Admin');
      this.log.info('school created by existing account (self-service)', { tenantId: code, userId: params.userId });
      return { tenantId: code, role: 'Admin' };
    } catch (err) {
      // Same compensation as createTenantWithAdmin — a Postgres schema cannot be
      // created inside a rollback-able transaction, so failure means tearing the
      // half-built school back down rather than leaving it behind.
      this.log.error('school creation failed — rolling back', { tenantId: code, error: (err as Error).message });
      await this.deprovisionTenant(code).catch((e) =>
        this.log.error('rollback failed', { tenantId: code, error: (e as Error).message }),
      );
      throw err;
    }
  }

  /** Irreversible teardown — drops the tenant's entire schema (GDPR erasure). */
  async deprovisionTenant(id: string): Promise<void> {
    const schema = this.db.schemaFor(id);
    // A split tenant also owns one schema per academic year.
    await this.yearSchemas.dropAll(id);
    await this.db.withClient(async (client) => {
      await client.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    });
    // Dropping the schema must also clear that tenant's migration ledger, so a
    // future re-provision re-applies migrations against the fresh schema.
    await this.db.controlQuery(`DELETE FROM migration_ledger WHERE scope=$1`, [id]);
    await this.db.controlQuery(`DELETE FROM tenants WHERE id=$1`, [id]); // cascades installations + entitlements
    // Stale metadata (subscription/config) must not outlive the tenant, and a
    // deleted tenant's dedicated pool (if pooling is on) must be drained.
    this.cache.invalidateAll(id);
    await this.pools.close(id);
    this.log.warn('tenant deprovisioned (schema dropped)', { tenantId: id, schema });
  }

  /**
   * The daily purge half of tenant soft-delete (0035). Every tenant whose
   * 15-day undo window has passed is erased IRREVERSIBLY: schema dropped, row
   * deleted (cascading roles/users/entitlements/installations). Each purge is
   * audited FIRST (while the row still exists) so the trail can say which
   * organization, who deleted it and when — then the row is gone.
   *
   * Idempotent + safe to run on every boot: no expired tenant → no-op.
   */
  async purgeExpiredTenants(): Promise<{ purged: number }> {
    const expired = await this.repo.listExpiredTenants();
    for (const t of expired) {
      await this.repo.insertSuperAdminAudit({
        actorUserId: t.deleted_by,
        action: 'tenant.purge',
        targetType: 'tenant',
        targetId: t.id,
        tenantId: t.id,
        detail: { name: t.name, deletedAt: t.deleted_at },
      });
      await this.deprovisionTenant(t.id);
    }
    if (expired.length > 0) {
      this.log.warn('purged expired soft-deleted tenants', { count: expired.length });
    }
    return { purged: expired.length };
  }
}
