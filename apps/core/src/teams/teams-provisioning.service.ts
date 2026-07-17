import { Injectable, OnModuleInit } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { EventBus, LoggerService } from '@eduscola/bus';
import { RequestEnvelope, ResponseEnvelope } from '@eduscola/contracts';
import { v4 as uuid } from 'uuid';
import { ControlPlaneRepo, UserRow } from '../control-plane/control-plane.repo';

/**
 * Microsoft Teams account provisioning — creates an Azure AD account (and
 * optionally assigns a Teams-bearing license) for every EduScola user, via the
 * Microsoft Graph API with an app-only client-credentials token.
 *
 * Entirely OPT-IN and best-effort: without TEAMS_TENANT_ID + TEAMS_CLIENT_ID +
 * TEAMS_CLIENT_SECRET the service reports "not configured", every call no-ops,
 * and user rows simply stay teams_status='pending' — existing tenants are
 * untouched. Provisioning NEVER throws into a business flow: signup/SSO fire it
 * fire-and-forget, and a failure just lands as teams_status='failed' with the
 * error kept for the admin UI's Retry button.
 *
 * Env (read lazily per call, so tests can flip config on a live process):
 *   TEAMS_TENANT_ID / TEAMS_CLIENT_ID / TEAMS_CLIENT_SECRET  (required to enable)
 *   TEAMS_TOKEN_URL        — default https://login.microsoftonline.com/<tenant>/oauth2/v2.0/token
 *   TEAMS_GRAPH_URL        — default https://graph.microsoft.com/v1.0
 *   TEAMS_LICENSE_SKU_ID   — license SKU GUID to assign (skip licensing if unset)
 *   TEAMS_USER_DOMAIN      — verified AAD domain for userPrincipalNames; the
 *                            UPN becomes <email-local-part>@<domain>. Without it
 *                            the user's email is used verbatim (only valid when
 *                            user emails are already on a verified AAD domain).
 *   TEAMS_USAGE_LOCATION   — ISO country code required by Graph for license
 *                            assignment (default 'FR').
 */

interface TeamsEnvConfig {
  aadTenantId: string;
  clientId: string;
  clientSecret: string;
  tokenUrl: string;
  graphUrl: string;
  licenseSkuId: string | null;
  userDomain: string | null;
  usageLocation: string;
}

export interface ProvisionResult {
  status: 'active' | 'failed' | 'not_configured';
  aadId?: string;
  error?: string;
}

@Injectable()
export class TeamsProvisioningService {
  private readonly log;
  /** App-only token cache, keyed by the config that minted it. */
  private token: { value: string; expiresAt: number; key: string } | null = null;

  constructor(
    private readonly repo: ControlPlaneRepo,
    logger: LoggerService,
  ) {
    this.log = logger.forComponent('teams-provisioning');
  }

  /** Current env config, or null when the integration is not configured. */
  private config(): TeamsEnvConfig | null {
    const aadTenantId = process.env.TEAMS_TENANT_ID?.trim();
    const clientId = process.env.TEAMS_CLIENT_ID?.trim();
    const clientSecret = process.env.TEAMS_CLIENT_SECRET?.trim();
    if (!aadTenantId || !clientId || !clientSecret) return null;
    return {
      aadTenantId,
      clientId,
      clientSecret,
      tokenUrl:
        process.env.TEAMS_TOKEN_URL?.trim() ||
        `https://login.microsoftonline.com/${aadTenantId}/oauth2/v2.0/token`,
      graphUrl: (process.env.TEAMS_GRAPH_URL?.trim() || 'https://graph.microsoft.com/v1.0').replace(/\/$/, ''),
      licenseSkuId: process.env.TEAMS_LICENSE_SKU_ID?.trim() || null,
      userDomain: process.env.TEAMS_USER_DOMAIN?.trim() || null,
      usageLocation: process.env.TEAMS_USAGE_LOCATION?.trim() || 'FR',
    };
  }

  get configured(): boolean {
    return this.config() !== null;
  }

  /** Acquire (or reuse) an app-only Graph token via client credentials. */
  private async getToken(cfg: TeamsEnvConfig): Promise<string> {
    const key = `${cfg.tokenUrl}|${cfg.clientId}`;
    if (this.token && this.token.key === key && this.token.expiresAt > Date.now() + 30_000) {
      return this.token.value;
    }
    const res = await fetch(cfg.tokenUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'client_credentials',
        client_id: cfg.clientId,
        client_secret: cfg.clientSecret,
        scope: 'https://graph.microsoft.com/.default',
      }).toString(),
    });
    if (!res.ok) throw new Error(`Graph token request failed (${res.status})`);
    const body = (await res.json()) as { access_token?: string; expires_in?: number };
    if (!body.access_token) throw new Error('Graph token response carried no access_token');
    this.token = { value: body.access_token, expiresAt: Date.now() + (body.expires_in ?? 3600) * 1000, key };
    return body.access_token;
  }

  private async graph(
    cfg: TeamsEnvConfig,
    method: 'GET' | 'POST',
    path: string,
    body?: unknown,
  ): Promise<{ status: number; json: Record<string, unknown> }> {
    const token = await this.getToken(cfg);
    const res = await fetch(`${cfg.graphUrl}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const json = ((await res.json().catch(() => ({}))) ?? {}) as Record<string, unknown>;
    return { status: res.status, json };
  }

  /** The AAD userPrincipalName for an EduScola user. */
  private upnFor(cfg: TeamsEnvConfig, email: string): string {
    if (!cfg.userDomain) return email;
    return `${email.split('@')[0]}@${cfg.userDomain}`;
  }

  /**
   * Ensure the user has an Azure AD account (create-or-adopt by UPN) and the
   * Teams license, then record the outcome on the user row. Never throws.
   */
  async provisionUser(userId: string): Promise<ProvisionResult> {
    const cfg = this.config();
    if (!cfg) return { status: 'not_configured' };
    let user: UserRow | null = null;
    try {
      user = await this.repo.getUserById(userId);
      if (!user) throw new Error('user not found');
      const upn = this.upnFor(cfg, user.email);

      // Adopt an existing AAD account when the UPN is already taken (re-runs,
      // pre-existing directory users), otherwise create it.
      let aadId: string;
      const existing = await this.graph(cfg, 'GET', `/users/${encodeURIComponent(upn)}`);
      if (existing.status === 200 && typeof existing.json.id === 'string') {
        aadId = existing.json.id;
      } else if (existing.status === 404) {
        const created = await this.graph(cfg, 'POST', '/users', {
          accountEnabled: true,
          displayName: user.full_name?.trim() || user.email,
          mailNickname: user.email.split('@')[0].replace(/[^a-zA-Z0-9._-]/g, '') || 'user',
          userPrincipalName: upn,
          mail: user.email,
          usageLocation: cfg.usageLocation,
          passwordProfile: {
            // Throwaway initial password — the user signs in via SSO / reset.
            password: `Ts1!${randomUUID()}`,
            forceChangePasswordNextSignIn: true,
          },
        });
        if (created.status >= 300 || typeof created.json.id !== 'string') {
          throw new Error(this.graphError('Azure AD user creation failed', created));
        }
        aadId = created.json.id;
      } else {
        throw new Error(this.graphError('Azure AD user lookup failed', existing));
      }

      if (cfg.licenseSkuId) {
        const licensed = await this.graph(cfg, 'POST', `/users/${aadId}/assignLicense`, {
          addLicenses: [{ skuId: cfg.licenseSkuId }],
          removeLicenses: [],
        });
        if (licensed.status >= 300) {
          throw new Error(this.graphError('Teams license assignment failed', licensed));
        }
      }

      await this.repo.setTeamsStatus(userId, 'active', { aadId, error: null });
      this.log.info('Teams account provisioned', { userId, aadId });
      return { status: 'active', aadId };
    } catch (e) {
      const error = (e as Error).message;
      this.log.warn('Teams provisioning failed', { userId, error });
      if (user) await this.repo.setTeamsStatus(userId, 'failed', { error }).catch(() => undefined);
      return { status: 'failed', error };
    }
  }

  /**
   * Bulk-provision every not-yet-active user of a tenant (admin "Sync All").
   * Sequential on purpose: Graph throttles aggressively on parallel writes.
   */
  async syncTenant(tenantId: string): Promise<{ total: number; active: number; failed: number; configured: boolean }> {
    if (!this.configured) return { total: 0, active: 0, failed: 0, configured: false };
    const users = (await this.repo.listUsers(tenantId)).filter((u) => u.teams_status !== 'active');
    let active = 0;
    let failed = 0;
    for (const u of users) {
      const r = await this.provisionUser(u.id);
      if (r.status === 'active') active += 1;
      else failed += 1;
    }
    return { total: users.length, active, failed, configured: true };
  }

  /** Fire-and-forget hook for user-creation flows — must never reject. */
  provisionInBackground(userId: string): void {
    if (!this.configured) return;
    void this.provisionUser(userId).catch(() => undefined);
  }

  private graphError(prefix: string, res: { status: number; json: Record<string, unknown> }): string {
    const detail = (res.json.error as { message?: string } | undefined)?.message;
    return `${prefix} (${res.status}${detail ? `: ${detail}` : ''})`;
  }
}

/**
 * RPC seam for the DB-free gateway's user-management + Teams admin endpoints.
 * All operations are tenant-scoped by the caller's tenantId; provisioning a
 * user belonging to another tenant is rejected as "not found".
 */
@Injectable()
export class TeamsRpc implements OnModuleInit {
  constructor(
    private readonly bus: EventBus,
    private readonly teams: TeamsProvisioningService,
    private readonly repo: ControlPlaneRepo,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.respond('teamsConfig', async () => ({ configured: this.teams.configured }));
    await this.respond('listUsers', async (req) => ({ users: await this.repo.listUsers(req.tenantId) }));
    await this.respond('teamsProvision', async (req) => {
      const userId = String((req.payload as { userId?: string }).userId ?? '');
      const user = await this.repo.getUserById(userId);
      if (!user || user.tenant_id !== req.tenantId) throw new Error('user not found');
      if (!this.teams.configured) throw new Error('Teams provisioning is not configured');
      return { result: await this.teams.provisionUser(userId), user: await this.repo.getUserById(userId) };
    });
    await this.respond('teamsSyncAll', async (req) => ({ summary: await this.teams.syncTenant(req.tenantId) }));
  }

  private async respond(
    operation: string,
    fn: (req: RequestEnvelope) => Promise<Record<string, unknown>>,
  ): Promise<void> {
    await this.bus.respond('core', operation, 1, async (req: RequestEnvelope): Promise<ResponseEnvelope> => {
      try {
        return { id: uuid(), correlationId: req.correlationId, ok: true, payload: await fn(req) };
      } catch (err) {
        return {
          id: uuid(),
          correlationId: req.correlationId,
          ok: false,
          error: { code: 'TEAMS_RPC_ERROR', message: (err as Error).message },
        };
      }
    });
  }
}
