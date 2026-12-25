import { Injectable, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { readFile } from 'node:fs/promises';
import * as path from 'node:path';
import { BackupAlert, readBackupStatus } from '@eduscola/contracts';
import { LoggerService } from '@eduscola/bus';
import { MailService } from '../mail/mail.service';

const REMIND_MS = 24 * 3600_000;

/**
 * E-mails the operator when the off-site backup needs a person: a new alert, one that got
 * worse, a daily reminder while a critical one lasts, and the all-clear. The agent
 * (deploy/backup) finds the problems; that it stopped is found here, from a stale status file.
 *
 * Production only: the dev stack of the same machine reads the same file. What was sent is
 * kept in memory, so a restart repeats the alerts still open.
 */
@Injectable()
export class BackupAlertService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log;
  private timer: NodeJS.Timeout | null = null;
  private readonly sent = new Map<string, { level: BackupAlert['level']; at: number }>();

  constructor(
    private readonly mail: MailService,
    logger: LoggerService,
  ) {
    this.log = logger.forComponent('backup-alert');
  }

  onApplicationBootstrap(): void {
    if (process.env.NODE_ENV !== 'production') return;
    this.timer = setInterval(() => void this.tick().catch((e) => this.log.warn('backup alert check failed', { message: (e as Error).message })), 60_000);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /** Returns the subject of the message sent, or null when there was nothing to say. */
  async tick(now = new Date()): Promise<string | null> {
    const dir = process.env.OFFSITE_BACKUP_STATE_DIR?.trim() || '/var/lib/eduscola-backup';
    const raw = await readFile(path.join(dir, 'status.json'), 'utf8').catch(() => null);
    if (raw === null) return null; // never installed here
    const { alerts } = readBackupStatus(raw, now);
    const to = (JSON.parse(raw) as { alertEmail?: string | null }).alertEmail;
    if (!to) return null;

    const news = alerts.filter((a) => {
      const last = this.sent.get(a.code);
      return !last || (a.level === 'critical' && (last.level !== 'critical' || now.getTime() - last.at >= REMIND_MS));
    });
    const cleared = this.sent.size > 0 && alerts.length === 0;
    if (!news.length && !cleared) {
      for (const code of [...this.sent.keys()]) if (!alerts.some((a) => a.code === code)) this.sent.delete(code);
      return null;
    }
    const critical = news.some((a) => a.level === 'critical');
    const subject = cleared ? 'EduScola backup: back to normal' : `EduScola backup: ${critical ? 'CRITICAL' : 'warning'}`;
    const text = cleared
      ? 'Every backup check passes again.'
      : `${alerts.map((a) => `[${a.level}] ${a.message}`).join('\n')}\n\nDetails: backoffice, Backup & Recovery. Procedures: deploy/backup/README.md.`;
    const html = `<pre>${text.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</pre>`;
    if (!(await this.mail.send({ to, subject, text, html, plain: true }))) {
      this.log.warn('backup alert not delivered', { subject });
      return null; // retried at the next check
    }
    this.sent.clear();
    for (const a of alerts) this.sent.set(a.code, { level: a.level, at: now.getTime() });
    return subject;
  }
}
