import { Injectable } from '@nestjs/common';
import { extractTenantCode } from '../middleware/subdomain.tenant.resolver';

/**
 * Standardized tenant resolution — the injectable service behind every place
 * the gateway needs to answer "which tenant is this request for?".
 *
 * It wraps the proven subdomain/header extraction (extractTenantCode) so the
 * SubdomainTenantResolver middleware and any new controller/guard resolve
 * tenants IDENTICALLY. New code should inject this instead of re-parsing Host.
 */
@Injectable()
export class TenantResolver {
  /** Resolve from raw parts: Host header (or X-Tenant-Code override). */
  resolve(host: string | undefined, headerCode?: string | undefined): string | null {
    return extractTenantCode(host, headerCode);
  }

  /** Resolve straight from an Express-style request. */
  resolveFromRequest(req: { headers?: Record<string, unknown> }): string | null {
    const headers = req.headers ?? {};
    return this.resolve(
      typeof headers['host'] === 'string' ? (headers['host'] as string) : undefined,
      typeof headers['x-tenant-code'] === 'string' ? (headers['x-tenant-code'] as string) : undefined,
    );
  }
}
