import { tenantWorkspaceUrl } from '@eduscola/contracts';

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
  return tenantWorkspaceUrl(process.env, tenantId);
}
