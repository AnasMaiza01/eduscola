import { z } from 'zod';

/**
 * Off-site backup: what the backup agent (deploy/backup) publishes in status.json and what a
 * platform operator may ask of it. The application never runs a backup or a restore itself:
 * it reads this file and leaves a named request that the agent picks up.
 */
export const BACKUP_ACTIONS = ['test-connection', 'backup', 'refresh'] as const;
export type BackupAction = (typeof BACKUP_ACTIONS)[number];
export const BackupActionSchema = z.object({ action: z.enum(BACKUP_ACTIONS) }).strict();

/** The agent writes every minute; past this it is considered stopped. */
export const BACKUP_STATUS_STALE_MS = 10 * 60_000;

const when = z.string().nullable();
const num = z.number().nullable();
const metric = z.object({ used: z.number(), projected: z.number(), limit: z.number(), percent: z.number() });
const backup = z.object({
  label: z.string(),
  type: z.string(),
  startedAt: z.string(),
  finishedAt: z.string(),
  durationSeconds: z.number(),
  databaseBytes: z.number(),
  repositoryBytes: z.number(),
});
const alert = z.object({ level: z.enum(['warning', 'critical']), code: z.string(), message: z.string() });

/** Unknown keys are dropped, so nothing the agent adds later reaches a browser unreviewed. */
export const BackupAgentStatusSchema = z.object({
  version: z.literal(1),
  generatedAt: z.string(),
  enabled: z.boolean(),
  blockers: z.array(z.string()),
  archive: z.object({ mode: z.string(), commandInstalled: z.boolean(), lagSeconds: num, lastArchivedAt: when, lastFailedAt: when, waitingFiles: z.number() }).nullable(),
  wal: z.object({ bytes: z.number(), queueBytes: z.number(), queueMaxBytes: z.number(), diskFreeBytes: z.number(), diskTotalBytes: z.number() }).nullable(),
  foreignDatabases: z.array(z.string()).default([]),
  walGapAt: when,
  repository: z.object({ ok: z.boolean(), message: z.string().optional(), checkedAt: z.string(), reachedAt: when }).nullable(),
  connectionTest: z.object({ ok: z.boolean(), at: z.string(), error: when }).nullable(),
  lastBackup: backup.nullable(),
  lastFull: backup.nullable(),
  backups: z.array(backup),
  recovery: z.object({ earliest: when, latest: when }),
  verify: z.object({ ok: z.boolean(), at: z.string(), label: z.string().optional(), durationSeconds: z.number().optional(), recoveredTo: when.optional(), databases: z.number().optional(), tenants: z.number(), documents: z.object({ count: z.number(), bytes: z.number() }).nullable().optional(), files: z.object({ total: z.number(), checked: z.number() }).nullable().optional(), error: when }).nullable(),
  rpo: z.object({ targetSeconds: z.number(), currentSeconds: num, worst24hSeconds: num }),
  rto: z.object({ targetSeconds: z.number(), measuredSeconds: num }),
  tenants: z.object({ total: z.number(), covered: z.number(), proven: z.number(), missing: z.array(z.string()) }).nullable(),
  files: z.object({
    configured: z.boolean(), checkedAt: when, lastCopyAt: when, count: z.number(), error: when,
    intervalMinutes: z.number().default(5), sources: z.array(z.string()).default([]), bytes: z.number().default(0), storedBytes: z.number().default(0), snapshots: z.number().default(0),
    shrunk: z.object({ from: z.number(), to: z.number(), at: z.string() }).nullable().default(null), uncovered: z.array(z.string()).default([]), unregistered: z.array(z.string()).default([]), stray: z.array(z.string()).default([]),
  }),
  storedBytes: z.object({ database: z.number(), files: z.number() }).default({ database: 0, files: 0 }),
  usage: z.object({
    source: z.enum(['cloudflare', 'estimate']),
    storage: metric.extend({ growthBytesPerDay: num }),
    classA: metric,
    classB: metric,
    estimatedMonthlyCostUsd: z.number(),
  }).nullable(),
  errors: z.array(z.object({ at: z.string(), source: z.string(), message: z.string() })),
  alerts: z.array(alert),
});
export type BackupAgentStatus = z.infer<typeof BackupAgentStatusSchema>;
export type BackupAlert = z.infer<typeof alert>;

/** GET /admin/backup. `status` is null when the agent has never run on this server. */
export interface BackupOverviewResponse {
  status: BackupAgentStatus | null;
  pending: BackupAction[];
}

/** Parse status.json, adding the one alert the agent cannot raise itself: that it stopped. */
export function readBackupStatus(raw: string, now: Date): BackupAgentStatus {
  const status = BackupAgentStatusSchema.parse(JSON.parse(raw));
  if (status.enabled && now.getTime() - Date.parse(status.generatedAt) > BACKUP_STATUS_STALE_MS) {
    status.alerts.unshift({ level: 'critical', code: 'agent_stopped', message: `The backup agent has not reported since ${status.generatedAt}.` });
  }
  return status;
}
