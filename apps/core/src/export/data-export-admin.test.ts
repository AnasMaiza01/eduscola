import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'vitest';
import { DATA_EXPORT_ADMIN_ONLY } from '@eduscola/contracts';
import { DataExportService } from './data-export.service';

/** The owner's critical rule: only an Admin OF THIS SCHOOL, as the database says now, can export. */
async function setup() {
  const members: Record<string, { role: string | null; is_suspended: boolean }> = {
    'school_a/admin': { role: 'Admin', is_suspended: false },
    'school_a/suspended': { role: 'Admin', is_suspended: true },
    'school_a/norole': { role: null, is_suspended: false },
    'school_b/admin': { role: 'Teacher', is_suspended: false },
  };
  for (const role of ['Manager', 'Teacher', 'Student', 'Parent', 'Accountant', 'admin', 'ADMIN', 'Admin ', 'Administrator', 'Super Admin']) {
    members[`school_a/role:${role}`] = { role, is_suspended: false };
  }
  const handlers: Record<string, (req: any) => Promise<any>> = {};
  let snapshots = 0;
  const log = { info() {}, error() {}, warn() {} };
  const service = new DataExportService(
    { respond: async (_plugin: string, op: string, _v: number, fn: any) => { handlers[op] = fn; } } as any,
    { schemaFor: (t: string) => `t_${t}`, withTenantSnapshot: async () => { snapshots += 1; throw new Error('stop here'); } } as any,
    { getUserForTenant: async (userId: string, tenantId: string) => members[`${tenantId}/${userId}`] ?? null } as any,
    { forComponent: () => log } as any,
  );
  await service.onModuleInit();
  const call = (op: string, tenantId: string, userId?: string, extra: object = {}) =>
    handlers[op]({ tenantId, correlationId: 'c', payload: { userId, ...extra } });
  return { members, call, service, snapshots: () => snapshots };
}

const OPERATIONS = ['startDataExport', 'getDataExport', 'readDataExport'];

test('every other role, a suspended Admin, an outsider and a missing user are refused everywhere', async () => {
  const { members, call, snapshots } = await setup();
  const refused = [...Object.keys(members).filter((k) => k.startsWith('school_a/') && k !== 'school_a/admin').map((k) => k.slice(9)), 'stranger', '', undefined];
  assert.equal(refused.length, 15);
  for (const op of OPERATIONS) {
    for (const userId of refused) {
      const res = await call(op, 'school_a', userId, { id: 'x', offset: 0, role: 'Admin' });
      assert.equal(res.ok, false, `${op} ${userId}`);
      assert.equal(res.error.message, DATA_EXPORT_ADMIN_ONLY, `${op} ${userId}`);
    }
  }
  assert.equal(snapshots(), 0, 'no data was read');
});

test('an Admin of one school who is a teacher in another cannot export the other', async () => {
  const { call } = await setup();
  assert.equal((await call('startDataExport', 'school_b', 'admin')).error.message, DATA_EXPORT_ADMIN_ONLY);
});

test('an Admin may; once the role is taken away the same person is refused at once', async () => {
  const { members, call, service } = await setup();
  const started = await call('startDataExport', 'school_a', 'admin');
  assert.equal(started.ok, true);
  assert.equal((await call('getDataExport', 'school_a', 'admin')).ok, true);
  members['school_a/admin'].role = 'Teacher';
  for (const op of OPERATIONS) {
    assert.equal((await call(op, 'school_a', 'admin', { id: started.payload.export.id, offset: 0 })).error.message, DATA_EXPORT_ADMIN_ONLY, op);
  }
  await service.onModuleDestroy();
});
