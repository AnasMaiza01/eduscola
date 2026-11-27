import { createHash } from 'crypto';
import { Controller, Get, NotFoundException, Param, Query, Req, Res } from '@nestjs/common';
import type { Response } from 'express';
import {
  APP_BACKGROUND_DARK,
  APP_BACKGROUND_LIGHT,
  APP_ICON_GENERATOR_VERSION,
  AppIconKind,
  DEFAULT_PRIMARY_COLOR,
  DEFAULT_SECONDARY_COLOR,
  PLATFORM_APP_NAME,
  PublicBrandingResponse,
  WebAppManifest,
  deriveAppInitials,
  deriveAppShortName,
  isAppIconKind,
  manifestIcons,
  manifestCommon,
  platformAppIconPath,
} from '@eduscola/contracts';
import { Public } from '../auth/public.decorator';
import { CoreClient, TenantRecord } from '../core-client.service';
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

  /**
   * `GET /tenants/logo` — the school's logo as an image, for the header of its
   * emails. A mail client cannot render the `data:` URI the logo is stored as, so
   * it is served here from the tenant's own host (`{slug}.<domain>/api/tenants/logo`).
   * Public like the branding above: the logo is already on the sign-in page.
   * Only raster/SVG data URIs are decoded; anything else is a 404.
   */
  @Get('logo')
  @Public()
  async logo(@Req() req: unknown, @Res() res: Response): Promise<void> {
    const code = resolvePublicTenant(req);
    const tenant = await this.core.getPublicBranding(code);
    const m = /^data:(image\/(?:png|jpeg|gif|webp|svg\+xml));base64,([A-Za-z0-9+/=]+)$/i.exec(tenant?.logo_url ?? '');
    if (!m) throw new NotFoundException('no logo');
    res.setHeader('Content-Type', m[1]);
    res.setHeader('Cache-Control', 'public, max-age=3600');
    // An SVG served from the app's own origin must not be able to run script.
    res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'");
    res.setHeader('X-Content-Type-Options', 'nosniff');
    // Shown inside emails: a webmail page on another site must be allowed to embed it
    // (the global default is same-site, which makes the image appear broken there).
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.end(Buffer.from(m[2], 'base64'));
  }

  // --- installable app (PWA) ------------------------------------------------

  /**
   * The school this PUBLIC request is for, or null when the host names none (the
   * apex) or names one that does not exist. Unlike the branding read above, the
   * two app routes below never fail on that: they answer with the platform's own
   * EduScola app instead, so every host the SPA is served from is installable.
   */
  private async appTenant(req: unknown): Promise<TenantRecord | null> {
    let code: string;
    try {
      code = resolvePublicTenant(req);
    } catch {
      return null;
    }
    return this.core.getPublicBranding(code);
  }

  /**
   * What a school's icons are drawn from, and the fingerprint of it. The
   * fingerprint is stamped on the icon URLs (so a phone refetches after a logo
   * change and may otherwise cache forever) and tells core when a stored set is
   * stale. It deliberately covers the generator version too.
   */
  private appIconSource(tenant: TenantRecord): { version: string; color: string; initials: string } {
    const color = resolveTenantTheme(tenant).primaryColor ?? DEFAULT_PRIMARY_COLOR;
    const initials = deriveAppInitials(tenant.name);
    const version = createHash('sha256')
      .update(`${APP_ICON_GENERATOR_VERSION}|${color}|${initials}|${tenant.logo_url ?? ''}|${tenant.favicon_url ?? ''}`)
      .digest('hex')
      .slice(0, 16);
    return { version, color, initials };
  }

  /**
   * `GET /tenants/manifest.webmanifest` — the Web App Manifest of whichever
   * school the host names. index.html links it with ONE static, relative URL
   * (`/api/tenants/manifest.webmanifest`); the tenant comes from the Host header,
   * so the same HTML file installs as a different app on every subdomain.
   *
   * `id`/`start_url`/`scope` are the origin root: each school is its own origin,
   * hence its own app. Icon URLs are RELATIVE to this document, because the
   * gateway does not know the prefix (`/api`) it is published under.
   *
   * Never long-cached: the name, colours and icon version must be current the
   * next time a browser checks (a browser revalidates an installed app's
   * manifest on its own schedule).
   */
  @Get('manifest.webmanifest')
  @Public()
  async manifest(@Req() req: unknown, @Res() res: Response): Promise<void> {
    const tenant = await this.appTenant(req);
    let manifest: WebAppManifest;
    if (tenant) {
      const resolved = resolveTenantTheme(tenant);
      const { version } = this.appIconSource(tenant);
      manifest = {
        ...manifestCommon(tenant.name),
        name: tenant.name,
        short_name: deriveAppShortName(tenant.name),
        theme_color: resolved.primaryColor ?? DEFAULT_PRIMARY_COLOR,
        background_color: resolved.dark ? APP_BACKGROUND_DARK : APP_BACKGROUND_LIGHT,
        icons: manifestIcons((kind) => `app-icon/${kind}.png?v=${version}`),
      };
    } else {
      manifest = {
        ...manifestCommon(PLATFORM_APP_NAME),
        name: PLATFORM_APP_NAME,
        short_name: PLATFORM_APP_NAME,
        theme_color: DEFAULT_PRIMARY_COLOR,
        background_color: APP_BACKGROUND_LIGHT,
        icons: manifestIcons(platformAppIconPath),
      };
    }
    res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
    // `private`: the body depends on the Host, so no shared cache may keep it and
    // hand one school's manifest to another. `Vary: Host` says the same to any
    // proxy that ignores the first.
    res.setHeader('Cache-Control', 'private, no-cache');
    res.setHeader('Vary', 'Host, X-Forwarded-Host');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.end(JSON.stringify(manifest));
  }

  /**
   * `GET /tenants/app-icon/:file` — one of the school's home-screen icons
   * (`icon-192.png`, `icon-512.png`, `maskable-192.png`, `maskable-512.png`,
   * `apple-touch-icon.png`), generated by core from its logo, or an initials
   * tile when it has none.
   *
   * Whenever a tenant icon cannot be served — no school on this host, or core
   * could not draw it — this REDIRECTS to the static EduScola icon in the web
   * bundle rather than 404: a manifest with a missing icon is not installable.
   *
   * A request carrying the current `?v=` (what the manifest emits) is immutable;
   * the bare URL (the static <link rel="apple-touch-icon"> in index.html, which
   * cannot know the version) is cached for an hour.
   */
  @Get('app-icon/:file')
  @Public()
  async appIcon(
    @Param('file') file: string,
    @Query('v') v: string | undefined,
    @Req() req: unknown,
    @Res() res: Response,
  ): Promise<void> {
    const kind = /^([a-z0-9-]+)\.png$/.exec(file)?.[1];
    if (!isAppIconKind(kind)) throw new NotFoundException('unknown icon');

    const toPlatformIcon = (k: AppIconKind) => {
      res.setHeader('Cache-Control', 'public, max-age=300');
      res.redirect(302, platformAppIconPath(k));
    };

    const tenant = await this.appTenant(req);
    if (!tenant) return toPlatformIcon(kind);

    const source = this.appIconSource(tenant);
    const etag = `"${source.version}-${kind}"`;
    const cacheControl = v === source.version ? 'public, max-age=31536000, immutable' : 'public, max-age=3600';
    if ((req as { headers?: Record<string, unknown> }).headers?.['if-none-match'] === etag) {
      res.setHeader('ETag', etag);
      res.setHeader('Cache-Control', cacheControl);
      res.status(304).end();
      return;
    }

    const png = await this.core.getTenantAppIcon(tenant.id, kind, source);
    if (!png) return toPlatformIcon(kind);
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Cache-Control', cacheControl);
    res.setHeader('ETag', etag);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.end(png);
  }
}
