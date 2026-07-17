import { Injectable, OnModuleInit } from '@nestjs/common';
import { RequestEnvelope, ResponseEnvelope, SubscriptionTier } from '@eduscola/contracts';
import { EventBus, LoggerService } from '@eduscola/bus';
import { v4 as uuid } from 'uuid';
import { ControlPlaneRepo } from './control-plane.repo';
import { ProvisioningService } from '../tenancy/provisioning.service';
import { CACHE_TTL, TenantCacheService } from '../cache/cache.service';
import { TeamsProvisioningService } from '../teams/teams-provisioning.service';

/**
 * Control-plane RPC surface (microservices seam).
 *
 * Exposes the exact ControlPlaneRepo methods the gateway needs — user + tenant
 * lookups/writes — as RPC operations over the bus, under the synthetic plugin
 * id "core". The gateway calls these instead of importing ControlPlaneRepo, so
 * it never touches the database and the two services stay independently
 * deployable. Same repo, same data shapes as a direct call.
 *
 *   core.getUserByEmail(email)                  → { user }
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
    logger: LoggerService,
  ) {
    this.log = logger.forComponent('control-plane-rpc');
  }

  async onModuleInit(): Promise<void> {
    await this.bus.respond('core', 'getUserByEmail', 1, (req) =>
      this.handle(req, async (p) => ({ user: await this.repo.getUserByEmail(String(p.email)) })),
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
        await this.repo.insertUser(String(p.id), String(p.email), String(p.passwordHash), String(p.tenantId));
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
      this.handle(req, async (p) => ({ user: await this.repo.getUserBySso(String(p.provider), String(p.ssoId)) })),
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
        this.teams.provisionInBackground(String(p.userId));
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
    await this.bus.respond('core', 'createRole', 1, (req) =>
      this.handle(req, async (p) => ({
        role: await this.repo.createRole(req.tenantId, String(p.name), p.description != null ? String(p.description) : null),
      })),
    );
    await this.bus.respond('core', 'updateRole', 1, (req) =>
      this.handle(req, async (p) => ({
        role: await this.repo.updateRole(req.tenantId, String(p.id), {
          name: p.name !== undefined ? String(p.name) : undefined,
          description: p.description !== undefined ? (p.description === null ? null : String(p.description)) : undefined,
          permissions:
            p.permissions !== undefined ? (p.permissions === null ? null : (p.permissions as string[])) : undefined,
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
        tenant: await this.repo.updateTenantBranding(req.tenantId, {
          logoUrl: p.logoUrl !== undefined ? (p.logoUrl === null ? null : String(p.logoUrl)) : undefined,
          faviconUrl: p.faviconUrl !== undefined ? (p.faviconUrl === null ? null : String(p.faviconUrl)) : undefined,
        }),
      })),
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
    await this.bus.respond('core', 'health', 1, (req) =>
      this.handle(req, async () => ({ db: (await this.repo.ping()) ? 'ok' : 'down' })),
    );

    this.log.info('control-plane RPC responders registered', { operations: 28 });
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
