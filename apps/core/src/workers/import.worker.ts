import 'reflect-metadata';
import { Worker } from 'bullmq';
import { loadDotenv, initSentry, captureError } from '@eduscola/bus';
import { redis } from '../lib/redis';
import { ImportJob } from '../queues';
import { internalGatewayRequest } from './internal-gateway-client';

/**
 * Standalone worker process (pm2: `eduscola2-worker-import`).
 *
 * `rows` arrives already parsed (the enqueuer did the CSV/XLSX → row-object
 * step, e.g. from the same `xlsx` parsing the iTeam importers use) — this
 * worker's job is running that data through ImportController's existing
 * validated execute() path off the request thread, not re-parsing files.
 * mapping is identity (column name = field name), matching pre-shaped rows;
 * pass a real mapping in the job payload for anything else.
 */
async function main(): Promise<void> {
  loadDotenv(process.cwd());
  initSentry('worker-import');

  const worker = new Worker<ImportJob>(
    'import',
    async (job) => {
      const header = Object.keys(job.data.rows[0] ?? {});
      const csv = [header.join(','), ...job.data.rows.map((r) => header.map((h) => JSON.stringify(r[h] ?? '')).join(','))].join('\n');
      const mapping = Object.fromEntries(header.map((h) => [h, h]));
      const { json } = await internalGatewayRequest(job.data.tenantCode, 'POST', '/import/execute', {
        filename: `job-${job.id}.csv`,
        contentBase64: Buffer.from(csv, 'utf8').toString('base64'),
        entityType: job.data.entityType,
        mapping,
        mode: 'upsert',
        upsertKey: 'email',
      });
      return json;
    },
    { connection: redis, concurrency: 2 },
  );

  worker.on('completed', (job) => console.log(`[worker:import] job ${job.id} (${job.data.entityType}) done`));
  worker.on('failed', (job, err) => {
    console.error(`[worker:import] job ${job?.id} failed: ${err.message}`);
    captureError(err, { queue: 'import', jobId: job?.id });
  });

  console.log('[worker:import] ready');
}

main().catch((err) => {
  console.error('[worker:import] fatal:', err);
  process.exit(1);
});
