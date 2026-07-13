import { BadRequestException } from '@nestjs/common';
import { TENANT_CODE_RE } from '@eduscola/contracts';

/**
 * Resolve the tenant for an UNAUTHENTICATED (public) request.
 *
 * Public marketing endpoints (blog reads, programs listing, contact submission)
 * have no JWT to name the school, so the tenant is resolved, in order:
 *   1. `req.tenantCode` — stamped by SubdomainTenantResolver from the request's
 *      subdomain OR an explicit X-Tenant-Code header (what the marketing site sends).
 *   2. `PUBLIC_TENANT_CODE` env — the default institution for a single-tenant
 *      marketing deployment served on the apex domain.
 * If neither resolves, the request is ambiguous → 400.
 */
export function resolvePublicTenant(req: unknown): string {
  const fromReq = (req as { tenantCode?: unknown } | null)?.tenantCode;
  if (typeof fromReq === 'string' && fromReq) return fromReq;

  const fromEnv = (process.env.PUBLIC_TENANT_CODE ?? '').trim().toLowerCase();
  if (fromEnv && TENANT_CODE_RE.test(fromEnv)) return fromEnv;

  throw new BadRequestException('unable to resolve institution — send an X-Tenant-Code header or set PUBLIC_TENANT_CODE');
}
