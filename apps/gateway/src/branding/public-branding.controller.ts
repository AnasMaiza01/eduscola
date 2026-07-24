import { Controller, Get, NotFoundException, Req } from '@nestjs/common';
import {
  DEFAULT_PRIMARY_COLOR,
  DEFAULT_SECONDARY_COLOR,
  PublicBrandingResponse,
} from '@eduscola/contracts';
import { Public } from '../auth/public.decorator';
import { CoreClient } from '../core-client.service';
import { resolvePublicTenant } from '../public/public-tenant';
import { resolveTenantTheme } from '../theme/resolve-theme';

/**
 * PUBLIC per-tenant branding, for the sign-in page.
 *
 * `GET /tenants/branding` — no token, by necessity: this is what {tenant}.<domain>/login
 * reads to paint itself before anyone has signed in. The tenant is resolved from
 * the request's subdomain (SubdomainTenantResolver stamps `req.tenantCode`) or an
 * explicit X-Tenant-Code header, exactly like the other public marketing reads.
 *
 * It is deliberately SEPARATE from the authenticated `GET /branding`:
 *   - that one is scoped to the caller's own tenant, taken from their JWT, which
 *     does not exist yet at /login;
 *   - and this one returns a narrower shape (no tenant id, no internal fields),
 *     because anyone who can reach the subdomain can read it.
 *
 * What it exposes is by definition already public — the institution's name, logo
 * and colours are painted on the sign-in page for every visitor. It exposes NO
 * user, subscription or configuration data.
 */
@Controller('tenants')
export class PublicBrandingController {
  constructor(private readonly core: CoreClient) {}

  @Get('branding')
  @Public()
  async branding(@Req() req: unknown): Promise<PublicBrandingResponse> {
    // Throws 400 when the request names no tenant at all (apex domain with no
    // X-Tenant-Code and no PUBLIC_TENANT_CODE) — an ambiguous request, not a
    // missing one.
    const code = resolvePublicTenant(req);
    const tenant = await this.core.getPublicBranding(code);
    if (!tenant) throw new NotFoundException('unknown institution');
    // Resolve the effective theme (tier-clamped) so the sign-in page paints the
    // same look the dashboard will. On the default theme this yields the tenant's
    // own custom colours, exactly as before.
    const resolved = resolveTenantTheme(tenant);
    return {
      tenantName: tenant.name,
      logoUrl: tenant.logo_url ?? null,
      faviconUrl: tenant.favicon_url ?? null,
      // Fall back rather than emit null: a row read before migration 0029 ran
      // has no colours, and the contract types these as always-present.
      primaryColor: resolved.primaryColor ?? DEFAULT_PRIMARY_COLOR,
      secondaryColor: resolved.secondaryColor ?? DEFAULT_SECONDARY_COLOR,
      loginBackground: tenant.login_background ?? null,
      theme: resolved.theme,
      // The sign-in page is ALWAYS light, by product decision — a dark theme
      // applies to the dashboard AFTER login, never to the pre-auth page. So the
      // public endpoint (which exists only to paint the sign-in page) never
      // reports dark, even when the tenant's effective theme is a dark one. The
      // theme's COLOURS above still apply (light mode); only the dark surface is
      // suppressed here.
      dark: false,
    };
  }
}
