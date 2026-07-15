import { Injectable } from '@nestjs/common';

/**
 * SSO provider integration (Phase 3) — a direct OAuth2 authorization-code flow
 * for Google and Microsoft. Endpoint URLs are env-overridable so tests can point
 * them at a local mock (no real API calls) and so Microsoft Azure AD single-tenant
 * URLs work. A provider is only "configured" when its client id + secret are set;
 * otherwise the SSO routes 404, keeping the feature fully opt-in + non-breaking.
 *
 * Env per provider (GOOGLE_* / MICROSOFT_*):
 *   *_CLIENT_ID, *_CLIENT_SECRET      (required to enable)
 *   *_AUTH_URL, *_TOKEN_URL, *_USERINFO_URL, *_SCOPE   (sane defaults below)
 */
export type SsoProvider = 'google' | 'microsoft';

interface ProviderConfig {
  clientId: string;
  clientSecret: string;
  authUrl: string;
  tokenUrl: string;
  userinfoUrl: string;
  scope: string;
}

export interface SsoProfile {
  email: string;
  sub: string; // the provider's stable external user id
  name?: string;
}

const DEFAULTS: Record<SsoProvider, Omit<ProviderConfig, 'clientId' | 'clientSecret'>> = {
  google: {
    authUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: 'https://oauth2.googleapis.com/token',
    userinfoUrl: 'https://openidconnect.googleapis.com/v1/userinfo',
    scope: 'openid email profile',
  },
  microsoft: {
    authUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize',
    tokenUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/token',
    userinfoUrl: 'https://graph.microsoft.com/oidc/userinfo',
    scope: 'openid email profile',
  },
};

@Injectable()
export class SsoService {
  private env(provider: SsoProvider, key: string): string | undefined {
    return process.env[`${provider.toUpperCase()}_${key}`]?.trim() || undefined;
  }

  /** Full config for a provider, or null when it isn't configured. */
  config(provider: SsoProvider): ProviderConfig | null {
    const clientId = this.env(provider, 'CLIENT_ID');
    const clientSecret = this.env(provider, 'CLIENT_SECRET');
    if (!clientId || !clientSecret) return null;
    const d = DEFAULTS[provider];
    return {
      clientId,
      clientSecret,
      authUrl: this.env(provider, 'AUTH_URL') ?? d.authUrl,
      tokenUrl: this.env(provider, 'TOKEN_URL') ?? d.tokenUrl,
      userinfoUrl: this.env(provider, 'USERINFO_URL') ?? d.userinfoUrl,
      scope: this.env(provider, 'SCOPE') ?? d.scope,
    };
  }

  isProvider(p: string): p is SsoProvider {
    return p === 'google' || p === 'microsoft';
  }

  /** The provider's authorization URL to redirect the browser to. */
  authorizeUrl(provider: SsoProvider, redirectUri: string, state: string): string {
    const c = this.config(provider)!;
    const params = new URLSearchParams({
      client_id: c.clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: c.scope,
      state,
      access_type: 'offline',
      prompt: 'select_account',
    });
    return `${c.authUrl}?${params.toString()}`;
  }

  /** Exchange the auth code for tokens, then fetch the user profile. Throws on failure. */
  async exchangeCode(provider: SsoProvider, code: string, redirectUri: string): Promise<SsoProfile> {
    const c = this.config(provider)!;
    const tokenRes = await fetch(c.tokenUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: new URLSearchParams({
        code,
        client_id: c.clientId,
        client_secret: c.clientSecret,
        redirect_uri: redirectUri,
        grant_type: 'authorization_code',
      }).toString(),
    });
    if (!tokenRes.ok) throw new Error(`token exchange failed (${tokenRes.status})`);
    const token = (await tokenRes.json()) as { access_token?: string };
    if (!token.access_token) throw new Error('no access_token from provider');

    const infoRes = await fetch(c.userinfoUrl, {
      headers: { Authorization: `Bearer ${token.access_token}`, Accept: 'application/json' },
    });
    if (!infoRes.ok) throw new Error(`userinfo failed (${infoRes.status})`);
    const info = (await infoRes.json()) as { email?: string; sub?: string; id?: string; name?: string };
    const email = info.email?.trim().toLowerCase();
    const sub = info.sub ?? info.id;
    if (!email || !sub) throw new Error('provider profile missing email/sub');
    return { email, sub: String(sub), name: info.name };
  }
}
