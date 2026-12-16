import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { deploymentMode, LoggerService } from '@eduscola/bus';
import { MailService } from '../mail/mail.service';
import { FileJobQueue, LocalJob } from './file-job-queue';

/**
 * In-process worker for local installations. It drains the file queue on a
 * short interval and stops the interval when the process shuts down.
 *
 * Mail with no SMTP host is log-only (MailService already does that). A
 * logged message is a completed job: the school can operate offline, and the
 * message is still recorded as not transported.
 *
 * Cloud mode does not start this loop. Redis/BullMQ workers are unchanged
 * and stay opt-in for an operator who sets REDIS_URL and runs `worker:*`.
 */
@Injectable()
export class LocalWorkerService implements OnModuleInit, OnModuleDestroy {
  private queue: FileJobQueue | null = null;
  private timer: NodeJS.Timeout | null = null;
  private inflight: Promise<number> | null = null;
  private readonly log;

  constructor(
    private readonly mail: MailService,
    logger: LoggerService,
  ) {
    this.log = logger.forComponent('local-worker');
  }

  /** True only after the local file loop has started. Cloud mode stays false. */
  isRunning(): boolean {
    return this.timer != null;
  }

  onModuleInit(): void {
    if (deploymentMode() !== 'local') return;
    this.queue = FileJobQueue.fromDataDir();
    this.timer = setInterval(() => {
      this.inflight = this.processOnce().finally(() => {
        this.inflight = null;
      });
    }, 2000);
    this.timer.unref?.();
    this.log.info('local file worker started');
  }

  async onModuleDestroy(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    if (this.inflight) await this.inflight.catch(() => undefined);
  }

  async enqueue(queue: string, data: unknown): Promise<string> {
    if (!this.queue) throw new Error('local file worker is not running');
    return this.queue.enqueue(queue, data);
  }

  async get(id: string): Promise<LocalJob | null> {
    if (!this.queue) return null;
    return this.queue.get(id);
  }

  async processOnce(): Promise<number> {
    if (!this.queue) return 0;
    return this.queue.process({
      email: async (data) => {
        const mail = data as { to?: string; subject?: string; text?: string; html?: string; replyTo?: string };
        if (!mail.to || !mail.subject || !mail.text) throw new Error('email job requires to, subject and text');
        const transported = await this.mail.send({
          to: mail.to,
          subject: mail.subject,
          text: mail.text,
          html: mail.html,
          replyTo: mail.replyTo,
        });
        return { transported };
      },
    });
  }
}
