import { Injectable, OnModuleInit } from '@nestjs/common';
import { createHash, randomBytes } from 'crypto';
import { RequestEnvelope, ResponseEnvelope } from '@eduscola/contracts';
import { EventBus, LoggerService } from '@eduscola/bus';
import { v4 as uuid } from 'uuid';
import { ControlPlaneRepo } from '../control-plane/control-plane.repo';
import { MailService } from './mail.service';

/**
 * Self-service password reset (cahier des charges §8 "Mot de passe oublié"),
 * control-plane, over the bus so the DB-free gateway can drive it.
 *
 *   core.requestPasswordReset({ email, appUrl, schoolName }) → { issued, throttled }
 *   core.resetPasswordWithToken({ token, passwordHash })      → { result, userId, email }
 *   core.issuePasswordSetupLink({ userId, tenantId, appUrl, ttlHours }) → { link } (no mail sent)
 *
 * Design notes, each of which is load-bearing:
 *
 *  - **The token is a credential.** 32 random bytes go in the email; only their
 *    SHA-256 lands in the database. A leaked snapshot of `users.reset_token`
 *    therefore yields nothing usable. There is no cost to this: the lookup is an
 *    exact match on the hash, not a search.
 *
 *  - **Crypto for the NEW password stays gateway-side.** The gateway hashes with
 *    Argon2id and passes only the hash, exactly as every other password path in
 *    this codebase does. Core never sees a plaintext password.
 *
 *  - **Redemption is one call, not two.** Validating the token and writing the
 *    new hash in a single operation removes the window in which a token is known
 *    good but not yet spent. `updateUserPassword` also stamps
 *    `sessions_valid_after`, so every session that existed before the reset dies.
 *
 *  - **Core reports the truth; the GATEWAY decides what to say.** This returns
 *    `issued: false` for an unknown address. Answering the HTTP caller
 *    generically — so the endpoint cannot be used to discover which addresses
 *    have accounts — is the controller's job, and it is done there.
 *
 *  - **A suspended account cannot reset.** Suspension is enforced at login; a
 *    reset path that ignored it would be a way around the lockout.
 */
@Injectable()
export class PasswordResetRpc implements OnModuleInit {
  private readonly log;
  /** How long a reset link stays usable. Short: it is a live credential. */
  private static readonly TTL_MS = 60 * 60 * 1000; // 1 hour
  /** Minimum gap between two reset emails for the SAME account. */
  private static readonly MIN_INTERVAL_MS = 60 * 1000;

  constructor(
    private readonly bus: EventBus,
    private readonly repo: ControlPlaneRepo,
    private readonly mail: MailService,
    logger: LoggerService,
  ) {
    this.log = logger.forComponent('password-reset');
  }

  async onModuleInit(): Promise<void> {
    await this.bus.respond('core', 'requestPasswordReset', 1, (req) =>
      this.handle(req, async (p) =>
        this.request(String(p.email ?? ''), String(p.appUrl ?? ''), p.schoolName ? String(p.schoolName) : null, p.schoolCode ? String(p.schoolCode) : null),
      ),
    );
    await this.bus.respond('core', 'resetPasswordWithToken', 1, (req) =>
      this.handle(req, async (p) => this.redeem(String(p.token ?? ''), String(p.passwordHash ?? ''))),
    );
    await this.bus.respond('core', 'issuePasswordSetupLink', 1, (req) =>
      this.handle(req, async (p) =>
        this.issueSetupLink(String(p.userId ?? ''), String(p.tenantId ?? ''), String(p.appUrl ?? ''), Number(p.ttlHours)),
      ),
    );
    this.log.info('password-reset RPC responders registered', { operations: 3 });
  }

  /** SHA-256 of the emailed token — what is stored and what is looked up. */
  private static verifier(token: string): string {
    return createHash('sha256').update(token, 'utf8').digest('hex');
  }

  private async request(
    email: string,
    appUrl: string,
    schoolName: string | null,
    schoolCode: string | null = null,
  ): Promise<{ issued: boolean; throttled: boolean; sent: boolean }> {
    const user = await this.repo.getUserByEmail(email.trim().toLowerCase());
    if (!user) return { issued: false, throttled: false, sent: false };
    if (user.is_suspended) {
      // Deliberately silent: telling the caller "your account is suspended"
      // from an unauthenticated endpoint leaks account state to anyone.
      this.log.warn('password reset requested for a suspended account', { userId: user.id });
      return { issued: false, throttled: false, sent: false };
    }

    // Per-account throttle. The gateway also throttles per IP; this one stops a
    // distributed request flood from mail-bombing one person.
    const last = await this.repo.getResetRequestedAt(user.id);
    if (last && Date.now() - new Date(last).getTime() < PasswordResetRpc.MIN_INTERVAL_MS) {
      return { issued: false, throttled: true, sent: false };
    }

    const token = randomBytes(32).toString('hex');
    const expiresAt = new Date(Date.now() + PasswordResetRpc.TTL_MS);
    await this.repo.setResetToken(user.id, PasswordResetRpc.verifier(token), expiresAt);

    // The link must land on the user's OWN tenant host — the gateway resolves
    // that from the request and passes it in. A reset link pointing at the apex
    // would drop them on a site they cannot sign in to.
    const base = appUrl.replace(/\/+$/, '');
    const link = `${base}/reset-password?token=${encodeURIComponent(token)}`;
    const sent = await this.send(user.email, link, schoolName, schoolCode);
    return { issued: true, throttled: false, sent };
  }

  /**
   * A set-password link for an account a school has just CREATED (the company
   * supervisor of an internship), returned to the gateway so the school's own
   * template carries it. Same token/verifier as a reset, longer lifetime (an
   * invitation is not read within the hour). Refused for an account whose HOME
   * school is not the caller's — otherwise any school could mint a working
   * credential for another school's user.
   */
  private async issueSetupLink(userId: string, tenantId: string, appUrl: string, ttlHours: number): Promise<{ link: string }> {
    const user = await this.repo.getUserById(userId);
    if (!user) throw new Error('user not found');
    if (user.tenant_id !== tenantId) throw new Error('a set-password link can only be issued by the account\'s home school');
    if (user.is_suspended) throw new Error('the account is suspended');
    const hours = Number.isFinite(ttlHours) ? Math.min(Math.max(Math.trunc(ttlHours), 1), 336) : 72;
    const token = randomBytes(32).toString('hex');
    await this.repo.setResetToken(user.id, PasswordResetRpc.verifier(token), new Date(Date.now() + hours * 3_600_000));
    const base = appUrl.replace(/\/+$/, '');
    return { link: `${base}/reset-password?token=${encodeURIComponent(token)}` };
  }

  private async redeem(
    token: string,
    passwordHash: string,
  ): Promise<{ result: 'ok' | 'expired' | 'invalid'; userId?: string; email?: string }> {
    if (!token || !passwordHash) return { result: 'invalid' };
    const row = await this.repo.getUserByResetToken(PasswordResetRpc.verifier(token));
    if (!row) return { result: 'invalid' };
    if (row.expired) {
      // Burn the expired token rather than leaving it discoverable.
      await this.repo.clearResetToken(row.id);
      return { result: 'expired', email: row.email };
    }
    // updateUserPassword also sets sessions_valid_after = now(), so every token
    // issued before this reset stops being accepted.
    await this.repo.updateUserPassword(row.id, passwordHash);
    await this.repo.clearResetToken(row.id);
    this.log.info('password reset completed', { userId: row.id });
    return { result: 'ok', userId: row.id, email: row.email };
  }

  /** The reset email, in French (the platform's default language). Best-effort. */
  private async send(email: string, link: string, schoolName: string | null, schoolCode: string | null): Promise<boolean> {
    const where = schoolName ? ` pour ${schoolName}` : '';
    const subject = 'Réinitialisation de votre mot de passe – EduScola';
    const text =
      `Bonjour,\n\n` +
      `Vous avez demandé la réinitialisation de votre mot de passe${where}. ` +
      `Cliquez sur le lien ci-dessous pour choisir un nouveau mot de passe. Ce lien expire dans 1 heure et ne peut servir qu'une seule fois.\n\n` +
      `${link}\n\n` +
      `Si vous n'êtes pas à l'origine de cette demande, ignorez cet email : votre mot de passe reste inchangé.`;
    const html =
      `<div style="font-family:system-ui,Segoe UI,Arial,sans-serif;max-width:520px;margin:auto;color:#1f2937">` +
      `<h2 style="margin:0 0 12px">Réinitialisation de votre mot de passe</h2>` +
      `<p>Vous avez demandé la réinitialisation de votre mot de passe${esc(where)}.</p>` +
      `<p>Ce lien expire dans <strong>1 heure</strong> et ne peut servir qu'une seule fois.</p>` +
      `<p style="margin:20px 0"><a href="${esc(link)}" style="display:inline-block;background:#078359;color:#fff;text-decoration:none;padding:10px 18px;border-radius:8px">Choisir un nouveau mot de passe</a></p>` +
      `<p style="color:#6b7280;font-size:13px">Ou copiez ce lien&nbsp;:<br><a href="${esc(link)}">${esc(link)}</a></p>` +
      `<p style="color:#6b7280;font-size:13px">Si vous n'êtes pas à l'origine de cette demande, ignorez cet email&nbsp;: votre mot de passe reste inchangé.</p></div>`;
    // The school's code lets the layout show its logo; the bare name is the fallback when the school cannot be looked up.
    return this.mail.send({ to: email, subject, text, html, schoolCode: schoolCode ?? undefined, school: schoolCode ? undefined : schoolName ? { name: schoolName } : undefined, lang: 'fr' });
  }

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
        error: { code: 'PASSWORD_RESET_ERROR', message: (err as Error).message },
      };
    }
  }
}

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}
