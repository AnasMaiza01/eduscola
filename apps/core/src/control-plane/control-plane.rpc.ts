import { Injectable, OnModuleInit } from '@nestjs/common';
import { RequestEnvelope, ResponseEnvelope } from '@eduscola/contracts';
import { EventBus, LoggerService } from '@eduscola/bus';
import { v4 as uuid } from 'uuid';
import { ControlPlaneRepo } from './control-plane.repo';
import { ProvisioningService } from '../tenancy/provisioning.service';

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
    await this.bus.respond('core', 'getTenantById', 1, (req) =>
      this.handle(req, async (p) => ({ tenant: await this.repo.getTenant(String(p.id)) })),
    );
    await this.bus.respond('core', 'insertUser', 1, (req) =>
      this.handle(req, async (p) => {
        await this.repo.insertUser(String(p.id), String(p.email), String(p.passwordHash), String(p.tenantId));
        return {};
      }),
    );
    // Self-service registration: create a NEW organization + its first Admin user,
    // atomically (rolls back on any failure). Control-plane op (tenant doesn't
    // exist yet), so the request tenantId is the 'platform' routing placeholder.
    await this.bus.respond('core', 'createTenantWithAdmin', 1, (req) =>
      this.handle(req, async (p) =>
        this.provisioning.createTenantWithAdmin({
          tenantName: String(p.tenantName),
          tenantCode: String(p.tenantCode),
          email: String(p.email),
          passwordHash: String(p.passwordHash),
          userId: String(p.userId),
          userFullName: p.userFullName != null ? String(p.userFullName) : undefined,
          timezone: p.timezone != null ? String(p.timezone) : undefined,
        }),
      ),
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
      this.handle(req, async () => ({ tenant: await this.repo.getTenant(req.tenantId) })),
    );
    await this.bus.respond('core', 'updateTenantBranding', 1, (req) =>
      this.handle(req, async (p) => ({
        tenant: await this.repo.updateTenantBranding(req.tenantId, {
          logoUrl: p.logoUrl !== undefined ? (p.logoUrl === null ? null : String(p.logoUrl)) : undefined,
          faviconUrl: p.faviconUrl !== undefined ? (p.faviconUrl === null ? null : String(p.faviconUrl)) : undefined,
        }),
      })),
    );

    this.log.info('control-plane RPC responders registered', { operations: 14 });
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
