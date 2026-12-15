import { Controller, Get, Logger, NotFoundException, Param, Query, Req, Res } from '@nestjs/common';
import { Response } from 'express';
import { normaliseTenantCode, tenantSlugFromCode } from '@eduscola/contracts';
import { randomBytes } from 'crypto';
import { v4 as uuid } from 'uuid';
import { CoreClient, UserRecord } from '../core-client.service';
import { AuthService } from './auth.service';
import { SessionService } from './session.service';
import { SsoService, SsoProvider } from './sso.service';

/**
 * SSO doors (Phase 3) — Google & Microsoft OAuth2, opt-in per provider.
 *
 *   GET /auth/sso/:provider           → 302 to the provider's consent screen
 *   GET /auth/sso/:provider/callback  → exchange code, link/create the account,
 *                                        then hand the SPA a session via the URL
 *                                        fragment (same #session= handoff the
 *                                        subdomain flow already uses), or
 *                                        #sso_mfa= when the account requires OTP.
 *
 * Account resolution: match by the provider's external id → else by email (link)
 * → else auto-create in the tenant hint (state/`?tenant=`/SSO_DEFAULT_TENANT).
 */
@Controller('auth/sso')
export class SsoController {
  private readonly log = new Logger('sso');

  constructor(
    private readonly sso: SsoService,
    private readonly core: CoreClient,
    private readonly auth: AuthService,
    private readonly sessions: SessionService,
  ) {}

  private webBase(): string {
    return (process.env.SSO_WEB_BASE || process.env.WEB_ORIGIN || 'http://localhost:5180').replace(/\/$/, '');
  }
  /**
   * Where to land a COMPLETED SSO session. With PUBLIC_DOMAIN configured AND
   * tenant subdomains live (TENANT_SUBDOMAINS=true — the server-side twin of
   * the SPA's VITE_TENANT_SUBDOMAINS switch, see deploy.sh) that is the
   * tenant's own subdomain ({code}.domain): the subdomain guard compares that
   * label against the token's tenantId, so a session dropped on any other host
   * would 403 on its first authenticated call. Falls back to the single web
   * origin (dev / single-host / no-wildcard-DNS deploys), which the guard
   * exempts.
   *
   * The code is re-validated even though it comes from our own database — it is
   * being interpolated into a redirect target, so a malformed one must not be
   * able to steer the redirect off-domain.
   */
  private tenantWebBase(tenantId: string): string {
    const domain = (process.env.PUBLIC_DOMAIN ?? '').trim();
    if (process.env.TENANT_SUBDOMAINS !== 'true') return this.webBase();
    if (!domain || !/^[a-z][a-z0-9_]*$/.test(tenantId)) return this.webBase();
    // Hostname = the tenant's public SLUG (`_` → `-`): underscores are invalid
    // in DNS names/certs. The subdomain guard decodes it back to the code.
    return `${this.webBase().startsWith('http://') ? 'http' : 'https'}://${tenantSlugFromCode(tenantId)}.${domain}`;
  }
  private callbackUri(req: any, provider: string): string {
    const proto = (req.headers['x-forwarded-proto'] as string) || req.protocol || 'http';
    const host = req.headers['host'];
    return `${proto}://${host}/auth/sso/${provider}/callback`;
  }
  private fail(res: Response, reason: string): void {
    res.redirect(302, `${this.webBase()}/login#sso_error=${encodeURIComponent(reason)}`);
  }

  /** Kick off the OAuth round-trip. */
  @Get(':provider')
  start(
    @Param('provider') provider: string,
    @Query('tenant') tenant: string | undefined,
    @Req() req: any,
    @Res() res: Response,
  ): void {
    if (!this.sso.isProvider(provider) || !this.sso.config(provider)) {
      throw new NotFoundException('SSO provider not configured');
    }
    const tenantHint = ((tenant ? normaliseTenantCode(tenant) : undefined) ?? req.tenantCode ?? undefined) as string | undefined;
    const state = this.auth.issueSsoState({ provider, tenant: tenantHint });
    res.redirect(302, this.sso.authorizeUrl(provider, this.callbackUri(req, provider), state));
  }

  /** Handle the provider's redirect back. */
  @Get(':provider/callback')
  async callback(
    @Param('provider') provider: string,
    @Query('code') code: string | undefined,
    @Query('state') state: string | undefined,
    @Query('error') error: string | undefined,
    @Req() req: any,
    @Res() res: Response,
  ): Promise<void> {
    if (!this.sso.isProvider(provider) || !this.sso.config(provider)) throw new NotFoundException('SSO provider not configured');
    if (error) return this.fail(res, error);
    const parsedState = state ? this.auth.verifySsoState(state) : null;
    if (!code || !parsedState || parsedState.provider !== provider) return this.fail(res, 'invalid_state');

    let profile;
    try {
      profile = await this.sso.exchangeCode(provider as SsoProvider, code, this.callbackUri(req, provider));
    } catch (e) {
      this.log.warn(`SSO exchange failed: ${(e as Error).message}`);
      return this.fail(res, 'exchange_failed');
    }

    // Resolve the account IN THE SCHOOL the sign-in started from (one account per
    // school), or the person's first one on the main site: by external id → by email
    // (link) → auto-create.
    const school = parsedState.tenant ?? null;
    let user = await this.core.getUserBySso(provider, profile.sub, school);
    if (!user) {
      const byEmail = school ? await this.core.getAccount(profile.email, school) : ((await this.core.listAccountsByEmail(profile.email))[0] ?? null);
      if (byEmail) {
        await this.core.setSsoId(byEmail.id, provider, profile.sub).catch(() => undefined);
        user = byEmail;
      } else {
        user = await this.autoCreate(provider as SsoProvider, profile, parsedState.tenant).catch((e) => {
          this.log.warn(`SSO auto-create failed: ${(e as Error).message}`);
          return null;
        });
        if (!user) return this.fail(res, 'no_account');
      }
    }
    if (!user || !user.tenant_id) return this.fail(res, 'no_tenant');

    // MFA gate: if the linked account has TOTP, require the OTP step before a session.
    if (user.mfa_enabled) {
      const mfaToken = this.auth.issueMfaChallenge(user.id, user.tenant_id);
      res.redirect(302, `${this.webBase()}/login#sso_mfa=${encodeURIComponent(mfaToken)}`);
      return;
    }

    const tenant = await this.core.getTenant(user.tenant_id).catch(() => null);
    const token = this.sessions.buildToken(user, req);
    // Set the httpOnly cookie (same-origin API) AND hand the SPA the session in the
    // URL fragment so it works across the api/app origin split.
    res.cookie('token', token, {
      httpOnly: true,
      secure: process.env.AUTH_COOKIE_SECURE !== 'false',
      sameSite: 'strict',
      path: '/',
      maxAge: Number(process.env.JWT_EXPIRY ?? 28800) * 1000,
    });
    const session = { token, user: { userId: user.id, tenantId: user.tenant_id, school: tenant?.name ?? '', role: user.role ?? null } };
    res.redirect(302, `${this.tenantWebBase(user.tenant_id)}/dashboard#session=${encodeURIComponent(JSON.stringify(session))}`);
  }

  /** Auto-provision an account from an SSO profile into the resolved tenant. */
  private async autoCreate(provider: SsoProvider, profile: { email: string; sub: string }, tenantHint?: string): Promise<UserRecord | null> {
    const tenantId = tenantHint ?? process.env.SSO_DEFAULT_TENANT?.trim();
    if (!tenantId) throw new Error('no tenant to place the new SSO user');
    const tenant = await this.core.getTenant(tenantId);
    if (!tenant) throw new Error(`unknown tenant "${tenantId}"`);

    const id = uuid();
    // SSO accounts have no usable password; store a random Argon2 hash anyway so
    // the column is populated and password login can never succeed for them.
    const randomHash = await this.auth.hashPassword(randomBytes(24).toString('hex'));
    await this.core.createSsoUser(id, profile.email, randomHash, tenantId, provider, profile.sub);
    await this.core.assignRoleByName(tenantId, id, process.env.SSO_DEFAULT_ROLE?.trim() || 'Student').catch(() => undefined);
    return this.core.getUserById(id);
  }
}
