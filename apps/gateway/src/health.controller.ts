import { Controller, Get, NotFoundException, Query, UseGuards } from '@nestjs/common';
import { EventBus, RequestContextService } from '@eduscola/bus';
import { AuthGuard } from './auth/auth.guard';
import { CoreClient } from './core-client.service';
import { extractTenantCode } from './middleware/subdomain.tenant.resolver';

const withTimeout = <T>(p: Promise<T>, ms: number): Promise<T> =>
  Promise.race([p, new Promise<T>((_, reject) => setTimeout(() => reject(new Error('timeout')), ms))]);

/**
 * Public health door — no token needed. `ok` stays true whenever the gateway
 * process is up (liveness). `status` reflects readiness: the gateway pings the
 * core service over the bus, which in turn checks the database. This lets a load
 * balancer / orchestrator distinguish "alive" from "ready to serve".
 */
@Controller()
export class HealthController {
  constructor(
    private readonly bus: EventBus,
    private readonly core: CoreClient,
  ) {}

  /**
   * On-demand TLS gate for Caddy: it asks here before issuing a certificate for
   * an unknown host. We allow the apex/api/www (no tenant subdomain) and any host
   * whose subdomain is a REAL tenant; everything else 404s so certs aren't issued
   * for arbitrary hostnames. Public + read-only.
   */
  @Get('internal/tls-check')
  async tlsCheck(@Query('domain') domain?: string) {
    const code = extractTenantCode(domain, undefined);
    if (!code) return { allow: true }; // apex / www / api — legitimate, no tenant
    const tenant = await this.core.getTenant(code).catch(() => null);
    if (!tenant) throw new NotFoundException('unknown tenant');
    return { allow: true };
  }

  @Get('health')
  async health() {
    const services: Record<string, string> = { gateway: 'ok' };
    try {
      const res = await withTimeout(
        this.bus.request({ targetPlugin: 'core', operation: 'health', version: 1, tenantId: 'platform', source: 'gateway', payload: {} }),
        2000,
      );
      services.nats = 'ok';
      services.core = res.ok ? 'ok' : 'down';
      const payload = (res.payload ?? {}) as { db?: string; deployment?: string; storage?: string; jobs?: string };
      services.database = res.ok ? String(payload.db ?? 'unknown') : 'down';
      if (res.ok && payload.deployment) services.deployment = payload.deployment;
      if (res.ok && payload.storage) services.storage = payload.storage;
      if (res.ok && payload.jobs) services.jobs = payload.jobs;
    } catch {
      services.nats = 'down';
      services.core = 'down';
      services.database = 'unknown';
    }
    const ready = services.core === 'ok' && services.database === 'ok';
    return { ok: true, status: ready ? 'ok' : 'degraded', service: 'eduscola2-gateway', services };
  }
}

/**
 * Protected door. The AuthGuard makes sure you have a valid token; then we read
 * back who you are from the request context that the middleware stamped.
 */
@Controller()
export class MeController {
  constructor(private readonly context: RequestContextService) {}

  @UseGuards(AuthGuard)
  @Get('me')
  me() {
    const ctx = this.context.get(); // tenantId + userId + role, set by the middleware
    return { userId: ctx.userId, tenantId: ctx.tenantId, role: ctx.role ?? null, correlationId: ctx.correlationId };
  }
}
