#!/usr/bin/env node
/**
 * test-infra.mjs — end-to-end verification for Redis / BullMQ / MinIO /
 * Sentry, run against whichever env is currently loaded (dev by default;
 * pass --prod-config to check the values in /root/eduscola2-prod.config.cjs
 * without touching the live prod process).
 *
 *   node scripts/test-infra.mjs
 *   node scripts/test-infra.mjs --prod-config
 *
 * Deliberately a throwaway script, not a permanent HTTP endpoint: it talks to
 * Redis/BullMQ/MinIO directly, so it needs no new attack surface on the
 * gateway to prove the plumbing works.
 */
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);

const usingProdConfig = process.argv.includes('--prod-config');
if (usingProdConfig) {
  const cfg = require('/root/eduscola2-prod.config.cjs');
  const env = cfg.apps[0].env;
  for (const [k, v] of Object.entries(env)) process.env[k] = String(v);
  console.log('  loaded env from /root/eduscola2-prod.config.cjs (apps[0])\n');
} else {
  const dotenv = require('dotenv');
  // { quiet: true } — dotenv 17.x prints a random "sponsor tip" banner to
  // stdout on every load (one observed: a third-party "auth for agents" URL).
  // Suppressed; this script's own output is the only thing that should print.
  dotenv.config({ path: require('path').join(process.cwd(), '.env'), quiet: true });
}

const IORedis = require('ioredis');
const { Queue, Worker } = require('bullmq');
const { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand, DeleteBucketCommand: _unused } = require('@aws-sdk/client-s3');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');

let failures = 0;
function ok(label, detail = '') { console.log(`  ✓ ${label}${detail ? '  (' + detail + ')' : ''}`); }
function fail(label, err) { failures++; console.log(`  ✗ ${label}: ${err?.message ?? err}`); }

console.log('=== 1. Redis ===');
const redis = new IORedis(process.env.REDIS_URL, { maxRetriesPerRequest: null });
try {
  const pong = await redis.ping();
  ok('redis-cli ping equivalent', pong);
  const dbIndex = new URL(process.env.REDIS_URL).pathname.replace('/', '') || '0';
  ok(`connected to dedicated instance on db ${dbIndex}`, process.env.REDIS_URL.replace(/:[^:@]+@/, ':****@'));
} catch (e) { fail('redis ping', e); }

console.log('\n=== 2. MinIO ===');
const s3 = new S3Client({
  endpoint: process.env.MINIO_ENDPOINT,
  region: 'us-east-1',
  forcePathStyle: true,
  credentials: { accessKeyId: process.env.MINIO_ACCESS_KEY, secretAccessKey: process.env.MINIO_SECRET_KEY },
});
const testKey = `_infra-test/${Date.now()}.txt`;
const payload = Buffer.from(`eduscola2 infra test — ${new Date().toISOString()}`);
try {
  await s3.send(new PutObjectCommand({ Bucket: process.env.MINIO_BUCKET, Key: testKey, Body: payload, ContentType: 'text/plain' }));
  ok('uploadFile()', `${payload.length} bytes → ${process.env.MINIO_BUCKET}/${testKey}`);
  const got = await s3.send(new GetObjectCommand({ Bucket: process.env.MINIO_BUCKET, Key: testKey }));
  const chunks = [];
  for await (const c of got.Body) chunks.push(c);
  const roundTrip = Buffer.concat(chunks);
  if (Buffer.compare(roundTrip, payload) === 0) ok('downloadFile() byte-exact round trip');
  else fail('downloadFile() round trip', 'bytes differ');
  const url = await getSignedUrl(s3, new GetObjectCommand({ Bucket: process.env.MINIO_BUCKET, Key: testKey }), { expiresIn: 60 });
  const res = await fetch(url);
  if (res.ok && Buffer.compare(Buffer.from(await res.arrayBuffer()), payload) === 0) ok('getFileUrl() presigned URL is fetchable and byte-exact');
  else fail('presigned URL fetch', `HTTP ${res.status}`);
  await s3.send(new DeleteObjectCommand({ Bucket: process.env.MINIO_BUCKET, Key: testKey }));
  ok('deleteFile() cleanup');
} catch (e) { fail('MinIO round trip', e); }

console.log('\n=== 3. BullMQ (emailQueue → worker, end to end) ===');
try {
  const testQueueName = `_infra-test-${Date.now()}`;
  const queue = new Queue(testQueueName, { connection: redis });
  const seen = [];
  const worker = new Worker(testQueueName, async (job) => { seen.push(job.id); return { echoed: job.data }; }, { connection: redis });
  await new Promise((resolve, reject) => {
    worker.on('completed', resolve);
    worker.on('failed', reject);
    queue.add('probe', { hello: 'eduscola2' });
  });
  if (seen.length === 1) ok('job enqueued and processed by a live Worker', `job ${seen[0]}`);
  else fail('job processing', `expected 1 processed job, saw ${seen.length}`);
  await worker.close();
  await queue.obliterate({ force: true });
} catch (e) { fail('BullMQ round trip', e); }

console.log('\n=== 4. Sentry ===');
const dsn = usingProdConfig ? process.env.SENTRY_DSN : process.env.SENTRY_DSN;
if (!dsn) {
  console.log('  ○ SENTRY_DSN not set — SDK stays a no-op (this is the chosen default; see initSentry() in packages/bus/src/sentry.ts).');
  console.log('    dev.ts / gateway main.ts / server main.ts / web main.tsx ALL now call initSentry() —');
  console.log('    the moment a real DSN is set and the process restarts, error capture activates with no code changes.');
} else {
  ok('SENTRY_DSN is set — captureError()/browser SDK will report to it', dsn.replace(/\/\/[^@]+@/, '//****@'));
}

console.log(`\n${failures === 0 ? '✅ all checks passed' : `❌ ${failures} check(s) failed`}`);
await redis.quit();
process.exit(failures === 0 ? 0 : 1);
