import { Injectable, OnModuleInit } from '@nestjs/common';
import * as nodemailer from 'nodemailer';
import { EventBus, LoggerService } from '@eduscola/bus';
import { eventSubscriptionSubject, RequestEnvelope, ResponseEnvelope } from '@eduscola/contracts';
import { v4 as uuid } from 'uuid';
import { MailLang, MailSchool, renderEmail, schoolLogoUrl } from './email-layout';
import { ControlPlaneRepo } from '../control-plane/control-plane.repo';

/**
 * Outbound email (iteam/Audexy parity: their nodemailer MailService), now with a
 * first-class Brevo (ex-Sendinblue) transactional-email transport.
 *
 * Transport precedence, chosen once at construction:
 *   0. MAIL_ENABLED=false — global kill-switch: forces LOG-ONLY mode no matter
 *      what transports are configured; nothing is ever sent.
 *   1. Brevo HTTP API  — when BREVO_API_KEY is set (uses BREVO_SENDER_EMAIL /
 *      BREVO_SENDER_NAME, falling back to MAIL_FROM). Preferred: works even where
 *      outbound SMTP ports are blocked, and carries HTML.
 *   2. SMTP            — when MAIL_HOST is set (nodemailer; also drives Brevo's
 *      smtp-relay.brevo.com if you point it there).
 *   3. LOG-ONLY        — neither set: every send is recorded in `sentLog` and
 *      logged, never transported, so the platform boots and tests run without
 *      any mail provider.
 *
 * NotificationsService (below) turns selected business events into emails and
 * the MailRpc (below) exposes `core.sendMail` so the DB-free gateway can send
 * (e.g. an admin password-reset email). Delivery is always best-effort.
 */

export interface OutgoingMail {
  to: string;
  subject: string;
  text: string;
  /** Optional HTML body (Brevo API uses it; SMTP falls back to text). */
  html?: string;
  /** Optional Reply-To; defaults to BREVO_REPLY_TO. Useful when sending from an
   *  unmonitored noreply@ address so recipients' replies reach a real inbox. */
  replyTo?: string;
  /** The school the mail is sent on behalf of (by code); shown in the header and signature. Platform mail omits it. */
  schoolCode?: string;
  /** Already-resolved school (skips the lookup). */
  school?: MailSchool;
  /** Language of the signature/footer; the body is the caller's own. Default 'fr'. */
  lang?: MailLang;
  /** Send exactly as given — no shared layout or signature (internal notifications). */
  plain?: boolean;
}

const BREVO_ENDPOINT = 'https://api.brevo.com/v3/smtp/email';
/** Longest we wait for the mail provider before giving up (the mail is then reported as not sent). */
const MAIL_TIMEOUT_MS = 8000;

@Injectable()
export class MailService {
  private readonly log;
  private transporter: nodemailer.Transporter | null = null;
  /** Kill-switch: MAIL_ENABLED=false disables all transports (log-only mode). */
  private readonly enabled = (process.env.MAIL_ENABLED ?? 'true').trim().toLowerCase() !== 'false';
  private readonly brevoKey = this.enabled ? process.env.BREVO_API_KEY?.trim() || null : null;
  /** MAIL_ONLY_TO=a@x,b@y: transport only to these addresses and log the rest (dev testing). Unset = everyone. */
  private readonly onlyTo = (process.env.MAIL_ONLY_TO ?? '').toLowerCase().split(',').map((a) => a.trim()).filter(Boolean);
  /** Log-only record of attempted sends (newest last, capped at 100) — used by tests. */
  readonly sentLog: Array<OutgoingMail & { transported: boolean; at: string }> = [];

  constructor(logger: LoggerService) {
    this.log = logger.forComponent('mail');
    if (!this.enabled) {
      this.log.info('MAIL_ENABLED=false — mail disabled, running in log-only mode (nothing is transported)');
      return;
    }
    if (this.brevoKey) {
      this.log.info('Brevo API transport configured', { sender: this.senderEmail() });
    }
    const host = process.env.MAIL_HOST;
    if (host) {
      this.transporter = nodemailer.createTransport({
        host,
        port: Number(process.env.MAIL_PORT ?? 587),
        secure: Number(process.env.MAIL_PORT ?? 587) === 465,
        auth: process.env.MAIL_USER ? { user: process.env.MAIL_USER, pass: process.env.MAIL_PASS ?? '' } : undefined,
        // Bounded like the Brevo call: a send runs inside user requests and must not hang on a slow mail server.
        connectionTimeout: MAIL_TIMEOUT_MS,
        greetingTimeout: MAIL_TIMEOUT_MS,
        socketTimeout: MAIL_TIMEOUT_MS,
      });
      this.log.info('SMTP transport configured', { host });
    }
    if (!this.brevoKey && !host) {
      this.log.info('no BREVO_API_KEY / MAIL_HOST — mail runs in log-only mode');
    }
  }

  get configured(): boolean {
    return this.brevoKey !== null || this.transporter !== null;
  }

  private senderEmail(): string {
    return process.env.BREVO_SENDER_EMAIL || process.env.MAIL_FROM || 'noreply@eduscola.com';
  }
  private senderName(): string {
    return process.env.BREVO_SENDER_NAME || 'EduScola';
  }
  private replyToFor(mail: OutgoingMail): string | undefined {
    return mail.replyTo || process.env.BREVO_REPLY_TO || undefined;
  }
  /**
   * RFC 5322 "From" header for the SMTP transport. Honours an explicit MAIL_FROM
   * (which may already carry a display name, e.g. `EduScola <noreply@eduscola.com>`);
   * otherwise composes `"<name>" <email>` so the professional sender name shows on
   * SMTP too. The Brevo API path sets name/email directly in its JSON `sender`.
   */
  private fromHeader(): string {
    const explicit = process.env.MAIL_FROM?.trim();
    if (explicit) return explicit;
    return `${this.senderName()} <${this.senderEmail()}>`;
  }

  /**
   * Compose + send the account-activation email (FR, per iteam parity) carrying a
   * 24h verification link. Best-effort like every other send. A plain-text
   * fallback accompanies the HTML for non-HTML clients.
   */
  async sendVerificationEmail(userEmail: string, verificationLink: string, userName?: string, schoolCode?: string): Promise<boolean> {
    const name = userName?.trim() || userEmail;
    const subject = 'Vérifiez votre adresse email – EduScola';
    const text =
      `Bonjour ${name},\n\n` +
      `Cliquez sur le lien ci-dessous pour activer votre compte. Ce lien expire dans 24h.\n\n` +
      `${verificationLink}\n\n` +
      `Si vous n'êtes pas à l'origine de cette demande, ignorez simplement cet email.`;
    const html =
      `<div style="font-family:system-ui,Segoe UI,Arial,sans-serif;max-width:520px;margin:auto;color:#1f2937">` +
      `<h2 style="margin:0 0 12px">Vérifiez votre adresse email</h2>` +
      `<p>Bonjour <strong>${escapeHtml(name)}</strong>,</p>` +
      `<p>Cliquez sur le bouton ci-dessous pour activer votre compte. Ce lien expire dans <strong>24h</strong>.</p>` +
      `<p style="margin:20px 0"><a href="${escapeHtml(verificationLink)}" style="display:inline-block;background:#0A66E0;color:#fff;text-decoration:none;padding:10px 18px;border-radius:8px">Activer mon compte</a></p>` +
      `<p style="color:#6b7280;font-size:13px">Ou copiez ce lien&nbsp;: <br><a href="${escapeHtml(verificationLink)}">${escapeHtml(verificationLink)}</a></p>` +
      `<p style="color:#6b7280;font-size:13px">Si vous n'êtes pas à l'origine de cette demande, ignorez cet email.</p></div>`;
    return this.send({ to: userEmail, subject, text, html, schoolCode, lang: 'fr' });
  }

  /** Looks a school up by code for the header/signature; registered by MailRpc (which can reach the control plane). */
  private schoolResolver: ((code: string) => Promise<MailSchool | undefined>) | null = null;
  setSchoolResolver(fn: (code: string) => Promise<MailSchool | undefined>): void {
    this.schoolResolver = fn;
  }

  /** Wrap the caller's content in the shared layout + signature (unless `plain`). */
  private async compose(mail: OutgoingMail): Promise<OutgoingMail> {
    if (mail.plain) return mail;
    let school = mail.school;
    if (!school && mail.schoolCode && this.schoolResolver) {
      school = await this.schoolResolver(mail.schoolCode).catch(() => undefined);
    }
    const { text, html } = renderEmail({
      text: mail.text,
      html: mail.html,
      school,
      lang: mail.lang,
      replyable: Boolean(this.replyToFor(mail)),
    });
    return { ...mail, text, html };
  }

  /** Best-effort send: never throws; returns whether the mail was actually transported. */
  async send(raw: OutgoingMail): Promise<boolean> {
    const mail = await this.compose(raw);
    let transported = false;
    const held = this.onlyTo.length > 0 && !this.onlyTo.includes(mail.to.trim().toLowerCase());
    if (held) {
      this.log.info('mail (log-only, not in MAIL_ONLY_TO)', { to: mail.to, subject: mail.subject });
    } else if (this.brevoKey) {
      transported = await this.sendViaBrevo(mail);
    } else if (this.transporter) {
      try {
        await this.transporter.sendMail({
          from: this.fromHeader(),
          to: mail.to,
          subject: mail.subject,
          text: mail.text,
          html: mail.html,
          replyTo: this.replyToFor(mail),
        });
        transported = true;
      } catch (e) {
        this.log.warn('mail send failed', { to: mail.to, error: (e as Error).message });
      }
    } else {
      this.log.info('mail (log-only)', { to: mail.to, subject: mail.subject });
    }
    this.sentLog.push({ ...mail, transported, at: new Date().toISOString() });
    if (this.sentLog.length > 100) this.sentLog.shift();
    return transported;
  }

  /** POST the message to Brevo's transactional-email API. Never throws. */
  private async sendViaBrevo(mail: OutgoingMail): Promise<boolean> {
    try {
      const res = await fetch(BREVO_ENDPOINT, {
        method: 'POST',
        // Bounded: this runs inside user requests (e.g. approving an internship), which must not hang on a slow mail API.
        signal: AbortSignal.timeout(MAIL_TIMEOUT_MS),
        headers: {
          'api-key': this.brevoKey as string,
          'content-type': 'application/json',
          accept: 'application/json',
        },
        body: JSON.stringify({
          sender: { email: this.senderEmail(), name: this.senderName() },
          to: [{ email: mail.to }],
          ...(this.replyToFor(mail) ? { replyTo: { email: this.replyToFor(mail) } } : {}),
          subject: mail.subject,
          htmlContent: mail.html ?? `<p>${escapeHtml(mail.text).replace(/\n/g, '<br>')}</p>`,
          textContent: mail.text,
        }),
      });
      if (!res.ok) {
        const body = await res.text().catch(() => '');
        this.log.warn('Brevo send failed', { to: mail.to, status: res.status, body: body.slice(0, 300) });
        return false;
      }
      return true;
    } catch (e) {
      this.log.warn('Brevo send error', { to: mail.to, error: (e as Error).message });
      return false;
    }
  }
}

/** Minimal HTML escaping for wrapping plain text into an HTML body. */
function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/**
 * RPC seam: lets the database-free gateway dispatch an email through core's
 * MailService (e.g. the admin password-reset email). Best-effort — a send that
 * can't be transported still returns ok:true with transported:false so the
 * caller's business operation never fails on mail.
 */
@Injectable()
export class MailRpc implements OnModuleInit {
  constructor(
    private readonly bus: EventBus,
    private readonly mail: MailService,
    private readonly repo: ControlPlaneRepo,
  ) {}

  async onModuleInit(): Promise<void> {
    // Header + signature name the school a mail is sent for. Best-effort: an
    // unknown/unreadable school just means the EduScola signature.
    this.mail.setSchoolResolver(async (code) => {
      const t = await this.repo.getTenant(code);
      if (!t?.name) return undefined;
      return {
        name: t.name,
        logoUrl: t.logo_url ? schoolLogoUrl(code) : null,
        color: t.primary_color ?? null,
      };
    });
    await this.bus.respond('core', 'sendMail', 1, async (req: RequestEnvelope): Promise<ResponseEnvelope> => {
      const p = (req.payload ?? {}) as {
        to?: string; subject?: string; text?: string; html?: string; replyTo?: string;
        schoolCode?: string; lang?: 'fr' | 'en'; plain?: boolean;
      };
      try {
        if (!p.to || !p.subject) throw new Error('sendMail requires "to" and "subject"');
        const transported = await this.mail.send({
          to: p.to, subject: p.subject, text: p.text ?? '', html: p.html, replyTo: p.replyTo,
          schoolCode: p.schoolCode, lang: p.lang, plain: p.plain,
        });
        return { id: uuid(), correlationId: req.correlationId, ok: true, payload: { transported } };
      } catch (err) {
        return {
          id: uuid(),
          correlationId: req.correlationId,
          ok: false,
          error: { code: 'MAIL_RPC_ERROR', message: (err as Error).message },
        };
      }
    });
  }
}

/**
 * Event → email notifications. Subscribes on the shared bus so it works over
 * both the in-memory transport and NATS. Currently notifies:
 *  - messages.message.sent  → "You have a new message" to the recipient.
 *  - documents.request.signed → confirmation to the signer.
 * All best-effort: a failed notification never affects the business operation.
 */
@Injectable()
export class NotificationsService implements OnModuleInit {
  private readonly log;

  constructor(
    private readonly bus: EventBus,
    private readonly mail: MailService,
    logger: LoggerService,
  ) {
    this.log = logger.forComponent('notifications');
  }

  async onModuleInit(): Promise<void> {
    await this.bus.subscribe(eventSubscriptionSubject('messages.message.sent', 1), async (env) => {
      const p = env.payload as { recipientEmail?: string; senderEmail?: string };
      if (!p?.recipientEmail) return;
      await this.mail.send({
        to: p.recipientEmail,
        subject: 'You have a new message',
        text: `You received a new internal message${p.senderEmail ? ` from ${p.senderEmail}` : ''}. Log in to read it.`,
        schoolCode: env.tenantId,
        lang: 'en',
      });
    });
    await this.bus.subscribe(eventSubscriptionSubject('documents.request.signed', 1), async (env) => {
      const p = env.payload as { signerEmail?: string; id?: string };
      if (!p?.signerEmail) return;
      await this.mail.send({
        to: p.signerEmail,
        subject: 'Document signed',
        text: `Your electronic signature on document request #${p.id ?? ''} has been recorded.`,
        schoolCode: env.tenantId,
        lang: 'en',
      });
    });
    this.log.info('event → email notifications subscribed');
  }
}
