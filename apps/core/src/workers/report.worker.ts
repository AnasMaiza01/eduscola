import 'reflect-metadata';
import { Worker } from 'bullmq';
import { loadDotenv, initSentry, captureError } from '@eduscola/bus';
import { redis } from '../lib/redis';
import { ReportJob } from '../queues';
import { internalGatewayRequest } from './internal-gateway-client';
import { uploadFile, storageConfigured } from '../lib/storage';

/**
 * Standalone worker process (pm2: `eduscola2-worker-report`). Only `payments`
 * exists today (GET /payments/report); add a case here when another report
 * endpoint exists rather than inventing a generic dispatcher for one case.
 */
async function main(): Promise<void> {
  loadDotenv(process.cwd());
  initSentry('worker-report');

  const worker = new Worker<ReportJob>(
    'report',
    async (job) => {
      if (job.data.report !== 'payments') throw new Error(`unknown report kind: ${job.data.report}`);
      const qs = new URLSearchParams(job.data.params ?? {}).toString();
      const { json, buffer } = await internalGatewayRequest(job.data.tenantCode, 'GET', `/payments/report${qs ? `?${qs}` : ''}`);
      if (storageConfigured()) {
        const key = `${job.data.tenantCode}/reports/payments/${job.id}.json`;
        await uploadFile(key, buffer, 'application/json');
        return { key };
      }
      return json;
    },
    { connection: redis, concurrency: 2 },
  );

  worker.on('completed', (job) => console.log(`[worker:report] job ${job.id} (${job.data.report}) done`));
  worker.on('failed', (job, err) => {
    console.error(`[worker:report] job ${job?.id} failed: ${err.message}`);
    captureError(err, { queue: 'report', jobId: job?.id });
  });

  console.log('[worker:report] ready');
}

main().catch((err) => {
  console.error('[worker:report] fatal:', err);
  process.exit(1);
});
