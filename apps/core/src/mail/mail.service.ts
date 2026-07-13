import { Injectable, OnModuleInit } from '@nestjs/common';
import * as nodemailer from 'nodemailer';
import { EventBus, LoggerService } from '@eduscola/bus';
import { eventSubscriptionSubject } from '@eduscola/contracts';

/**
 * Outbound email (iteam/Audexy parity: their nodemailer MailService).
 *
 * Configured entirely from the environment (MAIL_HOST / MAIL_PORT / MAIL_USER /
 * MAIL_PASS / MAIL_FROM). When MAIL_HOST is unset the service runs in LOG-ONLY
 * mode — every send is recorded in `sentLog` (capped) and logged, never
 * transported — so the platform boots and tests run without an SMTP server,
 * exactly like the source system's fallback.
 *
 * NotificationsService (below in this file's module) subscribes to selected
 * business events and turns them into emails; delivery is always best-effort.
 */

export interface OutgoingMail {
  to: string;
  subject: string;
  text: string;
}

@Injectable()
export class MailService {
  private readonly log;
  private transporter: nodemailer.Transporter | null = null;
  /** Log-only record of attempted sends (newest last, capped at 100) — used by tests. */
  readonly sentLog: Array<OutgoingMail & { transported: boolean; at: string }> = [];

  constructor(logger: LoggerService) {
    this.log = logger.forComponent('mail');
    const host = process.env.MAIL_HOST;
    if (host) {
      this.transporter = nodemailer.createTransport({
        host,
        port: Number(process.env.MAIL_PORT ?? 587),
        secure: Number(process.env.MAIL_PORT ?? 587) === 465,
        auth: process.env.MAIL_USER ? { user: process.env.MAIL_USER, pass: process.env.MAIL_PASS ?? '' } : undefined,
      });
      this.log.info('SMTP transport configured', { host });
    } else {
      this.log.info('MAIL_HOST not set — mail runs in log-only mode');
    }
  }

  get configured(): boolean {
    return this.transporter !== null;
  }

  /** Best-effort send: never throws; returns whether the mail was actually transported. */
  async send(mail: OutgoingMail): Promise<boolean> {
    let transported = false;
    if (this.transporter) {
      try {
        await this.transporter.sendMail({
          from: process.env.MAIL_FROM ?? 'noreply@eduscola.local',
          to: mail.to,
          subject: mail.subject,
          text: mail.text,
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
      });
    });
    await this.bus.subscribe(eventSubscriptionSubject('documents.request.signed', 1), async (env) => {
      const p = env.payload as { signerEmail?: string; id?: string };
      if (!p?.signerEmail) return;
      await this.mail.send({
        to: p.signerEmail,
        subject: 'Document signed',
        text: `Your electronic signature on document request #${p.id ?? ''} has been recorded.`,
      });
    });
    this.log.info('event → email notifications subscribed');
  }
}
