import 'reflect-metadata';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { adminProfileAllows } from '@eduscola/contracts';
import { AdminCapabilityGuard, ADMIN_CAPABILITY_KEY } from '../auth/admin-capability.guard';
import { AuthGuard } from '../auth/auth.guard';
import { SuperAdminGuard } from '../auth/super-admin.guard';
import { AdminBackupController } from './admin-backup.controller';

const req = { user: { userId: 'u1', email: 'owner@example.test' } } as never;

describe('/admin/backup', () => {
  let dir: string;
  let audited: unknown[];
  let auditFails: boolean;
  let controller: AdminBackupController;
  const publish = (over: Record<string, unknown> = {}): void =>
    writeFileSync(path.join(dir, 'status.json'), JSON.stringify({
      version: 1, generatedAt: new Date().toISOString(), enabled: true, alertEmail: 'ops@example.test', somethingNew: 'internal', blockers: [], archive: null, wal: null,
      walGapAt: null, repository: null, connectionTest: null, lastBackup: null, lastFull: null, backups: [], recovery: { earliest: null, latest: null }, verify: null,
      rpo: { targetSeconds: 60, currentSeconds: null, worst24hSeconds: null }, rto: { targetSeconds: 3600, measuredSeconds: null }, tenants: null,
      files: { configured: false, checkedAt: null, lastCopyAt: null, count: 0, error: null }, usage: null, errors: [], alerts: [], ...over,
    }));

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'admin-backup-'));
    mkdirSync(path.join(dir, 'requests'));
    process.env.OFFSITE_BACKUP_STATE_DIR = dir;
    audited = [];
    auditFails = false;
    controller = new AdminBackupController({
      adminAuditBackupAction: async (action: string, actor: unknown) => {
        if (auditFails) throw new Error('core down');
        audited.push([action, actor]);
      },
    } as never);
  });
  afterEach(() => {
    delete process.env.OFFSITE_BACKUP_STATE_DIR;
    rmSync(dir, { recursive: true, force: true });
  });

  it('is behind sign-in, super admin and the backups capability', () => {
    expect(Reflect.getMetadata(GUARDS_METADATA, AdminBackupController)).toEqual([AuthGuard, SuperAdminGuard, AdminCapabilityGuard]);
    expect(Reflect.getMetadata(ADMIN_CAPABILITY_KEY, AdminBackupController)).toBe('backups');
    expect(adminProfileAllows('technique', 'backups')).toBe(true);
    for (const p of ['fonctionnel', 'support', 'commercial', 'content', 'direction'] as const) expect(adminProfileAllows(p, 'backups:read')).toBe(false);
  });

  it('shows nothing configured, then only the reviewed fields', async () => {
    expect(await controller.overview()).toEqual({ status: null, pending: [] });
    publish();
    const { status } = await controller.overview();
    expect(status?.enabled).toBe(true);
    expect(status).not.toHaveProperty('alertEmail');
    expect(status).not.toHaveProperty('somethingNew');
  });

  it('audits, then leaves one request however often it is asked', async () => {
    publish();
    await controller.request({ action: 'backup' }, req);
    await controller.request({ action: 'backup' }, req);
    expect(audited).toEqual([['backup', { userId: 'u1', email: 'owner@example.test' }], ['backup', { userId: 'u1', email: 'owner@example.test' }]]);
    expect(readdirSync(path.join(dir, 'requests'))).toEqual(['backup.json']);
    expect(Object.keys(JSON.parse(readFileSync(path.join(dir, 'requests', 'backup.json'), 'utf8')))).toEqual(['requestedAt']);
    expect((await controller.overview()).pending).toEqual(['backup']);
  });

  it('passes nothing on when the audit cannot be written', async () => {
    publish();
    auditFails = true;
    await expect(controller.request({ action: 'backup' }, req)).rejects.toThrow('core down');
    expect(existsSync(path.join(dir, 'requests', 'backup.json'))).toBe(false);
  });

  it.each([{ action: 'restore' }, { action: '../../etc/x' }, { action: 'backup', type: 'full; rm' }, {}, null])('refuses %j', async (body) => {
    publish();
    await expect(controller.request(body, req)).rejects.toMatchObject({ status: 400 });
    expect(audited).toEqual([]);
  });

  it('refuses while backups are disabled', async () => {
    publish({ enabled: false });
    await expect(controller.request({ action: 'backup' }, req)).rejects.toMatchObject({ status: 409 });
  });
});
