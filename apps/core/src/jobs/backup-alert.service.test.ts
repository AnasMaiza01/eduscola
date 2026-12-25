import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { BackupAlert } from '@eduscola/contracts';
import { BackupAlertService } from './backup-alert.service';

const T0 = new Date('2027-03-10T04:00:00Z');
const later = (minutes: number): Date => new Date(T0.getTime() + minutes * 60_000);

describe('backup alert e-mails', () => {
  let dir: string;
  let sent: Array<{ to: string; subject: string; text: string }>;
  let delivered: boolean;
  let service: BackupAlertService;
  const publish = (alerts: BackupAlert[], at = T0, alertEmail: string | null = 'ops@example.test'): void =>
    writeFileSync(path.join(dir, 'status.json'), JSON.stringify({
      version: 1, generatedAt: at.toISOString(), enabled: true, alertEmail, blockers: [], archive: null, wal: null, walGapAt: null, repository: null,
      connectionTest: null, lastBackup: null, lastFull: null, backups: [], recovery: { earliest: null, latest: null }, verify: null,
      rpo: { targetSeconds: 60, currentSeconds: null, worst24hSeconds: null }, rto: { targetSeconds: 3600, measuredSeconds: null }, tenants: null,
      files: { configured: false, checkedAt: null, lastCopyAt: null, count: 0, error: null }, usage: null, errors: [], alerts,
    }));

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'backup-alert-'));
    process.env.OFFSITE_BACKUP_STATE_DIR = dir;
    sent = [];
    delivered = true;
    const mail = { send: async (m: (typeof sent)[number]) => { if (delivered) sent.push(m); return delivered; } };
    service = new BackupAlertService(mail as never, { forComponent: () => ({ warn: () => undefined }) } as never);
  });
  afterEach(() => {
    delete process.env.OFFSITE_BACKUP_STATE_DIR;
    rmSync(dir, { recursive: true, force: true });
  });
  const lag: BackupAlert = { level: 'warning', code: 'archive_lag', message: 'late' };

  it('says nothing where the agent was never installed, or without an address', async () => {
    expect(await service.tick(T0)).toBeNull();
    publish([lag], T0, null);
    expect(await service.tick(T0)).toBeNull();
    expect(sent).toHaveLength(0);
  });

  it('sends an alert once, again when it gets worse, daily while critical, then the all-clear', async () => {
    publish([lag]);
    expect(await service.tick(T0)).toMatch(/warning/);
    expect(await service.tick(later(1))).toBeNull();
    publish([{ ...lag, level: 'critical' }], later(2));
    expect(await service.tick(later(2))).toMatch(/CRITICAL/);
    expect(await service.tick(later(3))).toBeNull();
    publish([{ ...lag, level: 'critical' }], later(24 * 60 + 3));
    expect(await service.tick(later(24 * 60 + 3))).toMatch(/CRITICAL/);
    publish([], later(24 * 60 + 5));
    expect(await service.tick(later(24 * 60 + 5))).toMatch(/back to normal/);
    expect(await service.tick(later(24 * 60 + 6))).toBeNull();
  });

  it('notices by itself that the agent stopped', async () => {
    publish([]);
    expect(await service.tick(later(5))).toBeNull();
    expect(await service.tick(later(11))).toMatch(/CRITICAL/);
    expect(sent[0].text).toContain('has not reported since');
  });

  it('tries again when the message could not be sent', async () => {
    publish([lag]);
    delivered = false;
    expect(await service.tick(T0)).toBeNull();
    delivered = true;
    expect(await service.tick(later(1))).toMatch(/warning/);
  });
});
