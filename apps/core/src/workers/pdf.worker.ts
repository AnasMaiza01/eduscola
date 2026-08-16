import 'reflect-metadata';
import { Worker } from 'bullmq';
import { loadDotenv, initSentry, captureError } from '@eduscola/bus';
import { redis } from '../lib/redis';
import { PdfJob } from '../queues';
import { internalGatewayRequest } from './internal-gateway-client';
import { uploadFile, getFileUrl, storageConfigured } from '../lib/storage';

/** Standalone worker process (pm2: `eduscola2-worker-pdf`). See pdf.worker for the HTTP-call-through rationale. */
async function main(): Promise<void> {
  loadDotenv(process.cwd());
  initSentry('worker-pdf');

  const worker = new Worker<PdfJob>(
    'pdf',
    async (job) => {
      const qs = new URLSearchParams(job.data.params).toString();
      const { buffer } = await internalGatewayRequest(job.data.tenantCode, 'GET', `/documents/pdf/${job.data.kind}${qs ? `?${qs}` : ''}`);
      if (!storageConfigured()) return { bytes: buffer.length, stored: false };
      const key = `${job.data.tenantCode}/pdf/${job.data.kind}/${job.id}.pdf`;
      await uploadFile(key, buffer, 'application/pdf');
      return { bytes: buffer.length, stored: true, key, url: await getFileUrl(key) };
    },
    { connection: redis, concurrency: 3 },
  );

  worker.on('completed', (job) => console.log(`[worker:pdf] job ${job.id} (${job.data.kind}) done`));
  worker.on('failed', (job, err) => {
    console.error(`[worker:pdf] job ${job?.id} failed: ${err.message}`);
    captureError(err, { queue: 'pdf', jobId: job?.id });
  });

  console.log('[worker:pdf] ready');
}

main().catch((err) => {
  console.error('[worker:pdf] fatal:', err);
  process.exit(1);
});
