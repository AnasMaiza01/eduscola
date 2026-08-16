import { Queue } from 'bullmq';
import { redis } from '../lib/redis';

/**
 * Background job queues (BullMQ, backed by the dedicated `redis` connection —
 * see lib/redis.ts). ADDITIVE: nothing existing was migrated onto these yet
 * (PDF/email/import/Moodle-sync/reports all still work exactly as before,
 * synchronously); this is the queueing layer for NEW work, and a place to
 * move a specific hot path onto later without re-plumbing everything at once.
 *
 * `connection` is shared, not per-queue: BullMQ multiplexes over one ioredis
 * connection fine, and five separate connections would just be five idle
 * sockets to the same instance.
 *
 * Default job options: 3 attempts with exponential backoff (starts at 5s) is
 * a reasonable default for jobs that call an external system (mail provider,
 * Moodle) or do real work (PDF rendering) — enough to ride out a transient
 * blip without hammering a struggling dependency. Completed jobs are trimmed
 * (keep last 500) so Redis doesn't grow unbounded; failed jobs are kept
 * longer (5000) so a failure is still inspectable days later.
 */
const connection = redis;
const defaultJobOptions = {
  attempts: 3,
  backoff: { type: 'exponential' as const, delay: 5000 },
  removeOnComplete: { count: 500 },
  removeOnFail: { count: 5000 },
};

export const emailQueue = new Queue('email', { connection, defaultJobOptions });
export const pdfQueue = new Queue('pdf', { connection, defaultJobOptions });
export const importQueue = new Queue('import', { connection, defaultJobOptions });
export const syncQueue = new Queue('sync', { connection, defaultJobOptions });
export const reportQueue = new Queue('report', { connection, defaultJobOptions });

export const QUEUES = { emailQueue, pdfQueue, importQueue, syncQueue, reportQueue };

// --- job payload shapes -------------------------------------------------------
// Kept here (not @eduscola/contracts) deliberately: these are internal
// worker-process contracts, never sent to a browser, so they don't need the
// zod round-trip the HTTP-facing DTOs do.

export interface EmailJob {
  to: string;
  subject: string;
  text: string;
  html?: string;
  replyTo?: string;
}

/** tenantCode selects which school's data the PDF is generated from. */
export interface PdfJob {
  tenantCode: string;
  kind: string;
  params: Record<string, string>;
}

export interface ImportJob {
  tenantCode: string;
  entityType: string;
  rows: Array<Record<string, unknown>>;
}

export interface SyncJob {
  tenantCode: string;
}

export interface ReportJob {
  tenantCode: string;
  report: 'payments';
  params?: Record<string, string>;
}
