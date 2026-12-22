import 'reflect-metadata';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'vitest';
import { ForbiddenException, HttpException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { DATA_EXPORT_ADMIN_ONLY } from '@eduscola/contracts';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { AuthGuard } from '../auth/auth.guard';
import { ROLES_KEY } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { AntiSpamService } from '../leads/anti-spam.service';
import { DataExportController } from './data-export.controller';

const admin = { userId: 'u1', email: 'admin@example.test', tenantId: 'school_a', role: 'Admin' };
const zip = Buffer.from('PK-first-part|second-part');

function setup() {
  const started: unknown[][] = [];
  const audited: any[] = [];
  const ready = { id: 'e1', status: 'ready', filename: 'export-school_a-2026-12-14.zip', sizeBytes: zip.length };
  const core = {
    getUserById: async () => ({ password_hash: 'hash' }),
    startDataExport: async (...args: unknown[]) => { started.push(args); return { id: 'e1', status: 'queued' }; },
    getDataExport: async (tenantId: string, userId: string) => (tenantId === 'school_a' && userId === 'u1' ? ready : null),
    readDataExport: async (_t: string, _u: string, _id: string, offset: number) => {
      const data = zip.subarray(offset, offset + 14);
      return { data, done: offset + data.length >= zip.length };
    },
  };
  const controller = new DataExportController(
    core as any,
    { verifyPassword: async (_hash: string, plain: string) => plain === 'right' } as any,
    new AntiSpamService(),
    { request: async (req: unknown) => { audited.push(req); return { ok: true }; } } as any,
    { get: () => ({ tenantId: 'school_a', correlationId: 'c1' }) } as any,
  );
  return { controller, core, started, audited };
}

const status = (code: number) => (err: unknown) => err instanceof HttpException && err.getStatus() === code;

class FakeResponse extends EventEmitter {
  headers: Record<string, string> = {};
  body = Buffer.alloc(0);
  ended = false;
  setHeader(name: string, value: string) { this.headers[name] = value; }
  write(data: Buffer) { this.body = Buffer.concat([this.body, data]); setImmediate(() => this.emit('drain')); return false; }
  end() { this.ended = true; }
  destroy() { this.emit('close'); }
}

test('only a signed-in Admin reaches the export', () => {
  assert.deepEqual(Reflect.getMetadata(GUARDS_METADATA, DataExportController), [AuthGuard, RolesGuard]);
  assert.deepEqual(Reflect.getMetadata(ROLES_KEY, DataExportController), ['Admin']);
});

test('the password is asked again; the school comes from the session, never the body', async () => {
  const { controller, started } = setup();
  await assert.rejects(controller.start({ user: admin } as any, undefined), status(403));
  await assert.rejects(controller.start({ user: admin } as any, { password: 'wrong' }), status(403));
  await assert.rejects(controller.start({ user: admin } as any, { password: { $ne: '' } }), status(403));
  assert.equal(started.length, 0);
  await controller.start({ user: admin } as any, { password: 'right', tenantId: 'school_b', userId: 'u9' } as any);
  assert.deepEqual(started, [['school_a', 'u1']]);
});

test('password guesses are limited, the right one included', async () => {
  const { controller, started } = setup();
  for (let i = 0; i < 5; i++) await assert.rejects(controller.start({ user: admin } as any, { password: 'wrong' }), status(403));
  await assert.rejects(controller.start({ user: admin } as any, { password: 'right' }), status(429));
  assert.equal(started.length, 0);
});

test('a "log in as" session can neither start, see nor download an export', async () => {
  const { controller, started, audited } = setup();
  const req = { user: { ...admin, impersonatorId: 'u2' } } as any;
  await assert.rejects(controller.start(req, { password: 'right' }), status(403));
  await assert.rejects(controller.latest(req), status(403));
  await assert.rejects(controller.download(req, 'e1', new FakeResponse()), status(403));
  assert.equal(started.length + audited.length, 0);
});

test('the owner downloads the whole file and it is audited; anyone else gets a 404', async () => {
  const { controller, audited } = setup();
  const res = new FakeResponse();
  await controller.download({ user: admin, ip: '10.0.0.1' } as any, 'e1', res);
  assert.ok(res.ended);
  assert.ok(res.body.equals(zip));
  assert.equal(res.headers['Content-Length'], String(zip.length));
  assert.equal(res.headers['Cache-Control'], 'private, no-store');
  assert.equal(audited.length, 1);
  assert.deepEqual(audited[0].payload, { userEmail: admin.email, action: 'download', entityType: 'data-export', entityId: 'e1', ip: '10.0.0.1' });
  await assert.rejects(controller.download({ user: { ...admin, userId: 'u2' } } as any, 'e1', new FakeResponse()), status(404));
  await assert.rejects(controller.download({ user: admin } as any, 'other', new FakeResponse()), status(404));
  assert.equal(audited.length, 1);
});

test('the real guard refuses every role but Admin on each of the three routes', () => {
  const guard = new RolesGuard(new Reflector());
  const allowed = (handler: unknown, role: string | null) => guard.canActivate({
    getHandler: () => handler, getClass: () => DataExportController,
    switchToHttp: () => ({ getRequest: () => ({ user: { ...admin, role } }) }),
  } as any);
  const { start, latest, download } = DataExportController.prototype;
  for (const handler of [start, latest, download]) {
    assert.equal(allowed(handler, 'Admin'), true);
    for (const role of ['Manager', 'Teacher', 'Student', 'Parent', 'Accountant', 'admin', 'Super Admin', '', null]) {
      assert.throws(() => allowed(handler, role), ForbiddenException, String(role));
    }
  }
});

test('a session that still says Admin gets a 403 once core sees the role is gone', async () => {
  const { controller, core, audited } = setup();
  const gone = async () => { throw new Error(DATA_EXPORT_ADMIN_ONLY); };
  core.startDataExport = core.getDataExport = core.readDataExport = gone as any;
  const req = { user: admin } as any;
  await assert.rejects(controller.start(req, { password: 'right' }), status(403));
  await assert.rejects(controller.latest(req), status(403));
  await assert.rejects(controller.download(req, 'e1', new FakeResponse()), status(403));
  assert.equal(audited.length, 0);
});
