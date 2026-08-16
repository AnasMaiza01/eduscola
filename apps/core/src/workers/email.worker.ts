import 'reflect-metadata';
import { Worker } from 'bullmq';
import { NestFactory } from '@nestjs/core';
import { loadDotenv, initSentry, captureError } from '@eduscola/bus';
import { PlatformModule } from '@eduscola/core';
import { MailService } from '../mail/mail.service';
import { redis } from '../lib/redis';
import { EmailJob } from '../queues';

/**
 * Standalone worker process (pm2: `eduscola2-worker-email`).
 *
 * Boots PlatformModule as an application-context (no HTTP listener) purely to
 * get a real MailService out of Nest's DI container — MailService already
 * encodes the Brevo/SMTP/log-only transport precedence (see mail.service.ts),
 * so the worker reuses it rather than re-implementing mail sending.
 */
async function main(): Promise<void> {
  loadDotenv(process.cwd());
  initSentry('worker-email');

  const app = await NestFactory.createApplicationContext(PlatformModule, { logger: ['error', 'warn', 'log'] });
  const mail = app.get(MailService);

  const worker = new Worker<EmailJob>(
    'email',
    async (job) => {
      const ok = await mail.send({ to: job.data.to, subject: job.data.subject, text: job.data.text, html: job.data.html, replyTo: job.data.replyTo });
      if (!ok) throw new Error('mail transport reported failure');
      return { sent: ok };
    },
    { connection: redis, concurrency: 5 },
  );

  worker.on('completed', (job) => console.log(`[worker:email] job ${job.id} sent to ${job.data.to}`));
  worker.on('failed', (job, err) => {
    console.error(`[worker:email] job ${job?.id} failed: ${err.message}`);
    captureError(err, { queue: 'email', jobId: job?.id });
  });

  console.log('[worker:email] ready');
}

main().catch((err) => {
  console.error('[worker:email] fatal:', err);
  process.exit(1);
});
