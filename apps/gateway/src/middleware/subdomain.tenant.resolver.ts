import { Injectable, NestMiddleware } from '@nestjs/common';
import { TENANT_CODE_RE } from '@eduscola/contracts';

/**
 * Multi-tenant subdomain resolution.
 *
 * The platform is served on a wildcard domain: the marketing/landing site lives
 * on the apex (eduscola.com / www) and each tenant on its own subdomain
 * ({code}.eduscola.com, or {code}.localhost:4010 in dev). This middleware figures
 * out WHICH tenant a request is for, from the Host header (or an explicit
 * X-Tenant-Code header the SPA sends), and stamps `req.tenantCode` onto the
 * request BEFORE auth/context runs.
 *
 * It is deliberately ADDITIVE and non-breaking: requests with no subdomain
 * (bare `localhost`, an IP, or the apex domain) resolve to `null` and behave
 * exactly as before (tenant is taken from the JWT). When a subdomain IS present,
 * ContextMiddleware later enforces that the JWT's tenant matches it — so a token
 * for tenant A can't be replayed on tenant B's subdomain.
 */

/** Subdomains that are never a tenant (infrastructure / marketing). */
const RESERVED_SUBDOMAINS = new Set(['www', 'api', 'app', 'admin', 'static', 'assets', 'cdn', 'mail']);

/**
 * Extract a tenant code from the request's Host (or an explicit header).
 * Returns the DNS-friendly code, or null when the request isn't tenant-scoped.
 */
export function extractTenantCode(host: string | undefined, headerCode: string | undefined): string | null {
  // An explicit X-Tenant-Code header (set by the SPA) wins — it's the source of truth.
  const fromHeader = (headerCode ?? '').trim().toLowerCase();
  if (fromHeader) return TENANT_CODE_RE.test(fromHeader) ? fromHeader : null;

  if (!host) return null;
  const hostname = host.split(':')[0].trim().toLowerCase(); // drop any :port
  if (!hostname) return null;

  // Bare host, single label, or a raw IPv4 → no subdomain (main domain / dev).
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(hostname)) return null;
  const labels = hostname.split('.');
  if (labels.length < 2) return null; // 'localhost', a single label → no tenant

  let candidate: string;
  const base = (process.env.PUBLIC_DOMAIN ?? '').trim().toLowerCase().replace(/^\.+|\.+$/g, '');
  if (base) {
    // ANCHORED mode (production). A tenant host is EXACTLY one label deeper than
    // the configured base domain. Without this anchor the code below just grabs
    // labels[0] of any 3+ label host, so an app served at a deeper name — e.g.
    // test.admin.iteam.courses — is misread as tenant "test" and every
    // authenticated request 403s in ContextMiddleware.
    if (hostname === base) return null; // the apex itself
    if (!hostname.endsWith(`.${base}`)) return null; // a different domain entirely
    const prefix = hostname.slice(0, -(base.length + 1));
    if (!prefix || prefix.includes('.')) return null; // deeper than one label → not a tenant host
    candidate = prefix;
  } else {
    // HEURISTIC mode (dev / unconfigured) — unchanged behaviour. A tenant
    // subdomain is either `<code>.localhost` (dev) or `<code>.<domain>.<tld>`
    // (2 labels that are NOT *.localhost = an apex like eduscola.com → no tenant).
    const isLocalhostSub = labels.length === 2 && labels[labels.length - 1] === 'localhost';
    const isDomainSub = labels.length >= 3;
    if (!isLocalhostSub && !isDomainSub) return null;
    candidate = labels[0];
  }

  if (RESERVED_SUBDOMAINS.has(candidate)) return null;
  return TENANT_CODE_RE.test(candidate) ? candidate : null;
}

@Injectable()
export class SubdomainTenantResolver implements NestMiddleware {
  use(req: any, _res: any, next: () => void): void {
    // Same extraction the injectable TenantResolver (tenancy module) exposes —
    // kept call-compatible so existing behavior is byte-for-byte identical.
    req.tenantCode = extractTenantCode(req.headers?.host, req.headers?.['x-tenant-code']);
    next();
  }
}
