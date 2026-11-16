import { TENANT_CODE_RE, tenantSlugFromCode } from '@eduscola/contracts';

/**
 * Where a link mailed to a member of `tenantId` must land. Composed ONLY from
 * server-side configuration:
 *
 *   1. `{tenant}.{PUBLIC_DOMAIN}` — the account's own white-labelled sign-in
 *      host, which is the only place its members can actually authenticate.
 *      ONLY when TENANT_SUBDOMAINS=true: like the SPA's VITE_TENANT_SUBDOMAINS
 *      (see deploy.sh), tenant hosts must not be linked to before the wildcard
 *      DNS + vhost + cert are live, or the mail carries a dead URL.
 *   2. `PUBLIC_APP_URL` — single-domain deployments.
 *   3. `https://{PUBLIC_DOMAIN}` / the local dev SPA.
 *
 * Nothing here reads the request. Building this URL from an Origin or Host
 * header is host-header poisoning: the attacker triggers a mail to the victim,
 * names their own domain, and the mail delivers a working token to them.
 */
export function tenantAppUrl(tenantId: string | null): string {
  const domain = process.env.PUBLIC_DOMAIN?.trim().replace(/^\.+|\.+$/g, '');
  const subdomainsLive = process.env.TENANT_SUBDOMAINS === 'true';
  // The hostname carries the tenant's public SLUG (`_` → `-`): underscores are
  // not valid in DNS names, and the wildcard vhost/cert only cover slug hosts.
  if (subdomainsLive && domain && tenantId && TENANT_CODE_RE.test(tenantId)) {
    return `https://${tenantSlugFromCode(tenantId)}.${domain}`;
  }
  const explicit = process.env.PUBLIC_APP_URL?.trim();
  if (explicit) return explicit.replace(/\/+$/, '');
  if (domain) return `https://${domain}`;
  return 'http://localhost:5180';
}
