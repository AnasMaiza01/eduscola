import { Injectable, OnModuleInit } from '@nestjs/common';
import { randomBytes } from 'crypto';
import { RequestEnvelope, ResponseEnvelope, decryptField, tenantSlugFromCode } from '@eduscola/contracts';
import { EventBus, LoggerService } from '@eduscola/bus';
import { v4 as uuid } from 'uuid';
import { ControlPlaneRepo } from '../control-plane/control-plane.repo';
import { Database } from '../database/database.service';
import { MailService } from './mail.service';

/**
 * Email-verification RPC surface (control-plane, over the bus so the DB-free
 * gateway can drive it). Three operations, all best-effort on the mail side:
 *
 *   core.requestEmailVerification({ userId })  → { sent } : mint a 24h token and
 *       email the activation link (used right after self-service registration).
 *   core.verifyEmail({ token })                → { result, email } : redeem a
 *       token — 'verified' | 'expired' | 'invalid'.
 *   core.resendVerification({ email, tenantId? }) → { sent, alreadyVerified } :
 *       rotate the token + re-send. Answers generically (no user enumeration).
 *
 * The token is 32 random bytes (crypto), stored hex-encoded and single-use.
 */
@Injectable()
export class EmailVerificationRpc implements OnModuleInit {
  private readonly log;
  /** 24 hours in milliseconds. */
  private static readonly TTL_MS = 24 * 60 * 60 * 1000;

  constructor(
    private readonly bus: EventBus,
    private readonly repo: ControlPlaneRepo,
    private readonly db: Database,
    private readonly mail: MailService,
    logger: LoggerService,
  ) {
    this.log = logger.forComponent('email-verification');
  }

  async onModuleInit(): Promise<void> {
    await this.bus.respond('core', 'requestEmailVerification', 1, (req) =>
      this.handle(req, async (p) => ({ sent: await this.issueAndSend(String(p.userId)) })),
    );
    await this.bus.respond('core', 'verifyEmail', 1, (req) =>
      this.handle(req, async (p) => this.repo.verifyEmailByToken(String(p.token))),
    );
    await this.bus.respond('core', 'resendVerification', 1, (req) =>
      this.handle(req, async (p) => this.resend(String(p.email), p.tenantId != null ? String(p.tenantId) : null)),
    );
    this.log.info('email-verification RPC responders registered', { operations: 3 });
  }

  /** Mint + persist a token for a user and email the activation link. */
  private async issueAndSend(userId: string): Promise<boolean> {
    const user = await this.repo.getUserById(userId);
    if (!user || !user.tenant_id) return false;
    const token = randomBytes(32).toString('hex');
    await this.repo.setVerificationToken(userId, token, new Date(Date.now() + EmailVerificationRpc.TTL_MS));
    const link = this.verificationLink(user.tenant_id, token);
    return this.mail.sendVerificationEmail(user.email, link, await this.fullName(userId), user.tenant_id);
  }

  /** Resend flow: silent no-op for unknown/already-verified accounts. */
  private async resend(email: string, tenantId: string | null): Promise<{ sent: boolean; alreadyVerified: boolean }> {
    // An address has one account per school: the one of the school asked from, else (main site) each of them.
    const accounts = tenantId
      ? [await this.repo.getAccount(email.trim(), tenantId)].filter((u) => u !== null)
      : await this.repo.listAccountsByEmail(email.trim());
    const pending = accounts.filter((u) => !u.email_verified).slice(0, 5);
    let sent = false;
    for (const user of pending) sent = (await this.issueAndSend(user.id)) || sent;
    return { sent, alreadyVerified: accounts.length > 0 && pending.length === 0 };
  }

  /** Best-effort display name for the greeting (falls back to the email). */
  private async fullName(userId: string): Promise<string | undefined> {
    const rows = await this.db.controlQuery<{ full_name: string | null }>(
      `SELECT full_name FROM users WHERE id = $1`,
      [userId],
    );
    // Transparently decrypt PII (legacy plaintext rows pass through unchanged).
    return decryptField(rows[0]?.full_name) ?? undefined;
  }

  /**
   * Build the activation URL. On a configured public domain WITH tenant
   * subdomains live (TENANT_SUBDOMAINS=true — same switch the reset-link and
   * SSO landing use; wildcard DNS + vhost + cert must exist first) it targets
   * the tenant's own subdomain ({code}.{domain}/verify); otherwise it falls
   * back to PUBLIC_APP_URL (the single-host deployment) so the link always
   * resolves.
   */
  private verificationLink(tenantId: string, token: string): string {
    const domain = process.env.PUBLIC_DOMAIN?.trim();
    // Hostname = the tenant's public SLUG (`_` → `-`; underscores are invalid
    // in DNS names/certs — same rule as resetLinkBase and the SSO landing).
    const base = domain && process.env.TENANT_SUBDOMAINS === 'true'
      ? `https://${tenantSlugFromCode(tenantId)}.${domain}`
      : process.env.PUBLIC_APP_URL?.trim() || 'http://144.91.111.53:5180';
    return `${base.replace(/\/$/, '')}/verify?token=${encodeURIComponent(token)}`;
  }

  /** Uniform envelope + error handling (mirrors ControlPlaneRpc.handle). */
  private async handle(
    req: RequestEnvelope,
    fn: (payload: Record<string, unknown>) => Promise<Record<string, unknown>>,
  ): Promise<ResponseEnvelope> {
    try {
      return { id: uuid(), correlationId: req.correlationId, ok: true, payload: await fn(req.payload) };
    } catch (err) {
      return {
        id: uuid(),
        correlationId: req.correlationId,
        ok: false,
        error: { code: 'EMAIL_VERIFICATION_RPC_ERROR', message: (err as Error).message },
      };
    }
  }
}
