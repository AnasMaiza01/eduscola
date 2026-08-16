import 'reflect-metadata';
import { Worker } from 'bullmq';
import { loadDotenv, initSentry, captureError } from '@eduscola/bus';
import { redis } from '../lib/redis';
import { SyncJob } from '../queues';
import { internalGatewayRequest } from './internal-gateway-client';

/**
 * Standalone worker process (pm2: `eduscola2-worker-sync`). Moodle push-sync
 * (POST /lms/sync) already fails per-user rather than throwing, so a queued
 * run gives it retries/backoff around a Moodle outage without changing that
 * per-user behaviour.
 */
async function main(): Promise<void> {
  loadDotenv(process.cwd());
  initSentry('worker-sync');

  const worker = new Worker<SyncJob>(
    'sync',
    async (job) => {
      const { json } = await internalGatewayRequest(job.data.tenantCode, 'POST', '/lms/sync');
      return json;
    },
    { connection: redis, concurrency: 2 },
  );

  worker.on('completed', (job) => console.log(`[worker:sync] job ${job.id} (${job.data.tenantCode}) done`));
  worker.on('failed', (job, err) => {
    console.error(`[worker:sync] job ${job?.id} failed: ${err.message}`);
    captureError(err, { queue: 'sync', jobId: job?.id });
  });

  console.log('[worker:sync] ready');
}

main().catch((err) => {
  console.error('[worker:sync] fatal:', err);
  process.exit(1);
});
