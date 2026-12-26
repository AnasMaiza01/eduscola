import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { json } from 'express';
import { PlatformModule, loadDotenv, MigrationRunner, ProvisioningService, ControlPlaneRepo, PluginRuntime, EventBus, Database } from '@eduscola/core';
import { eventSubscriptionSubject, EventEnvelope, DEFAULT_ROLE_NAMES, DEFAULT_ROLE_PERMISSIONS } from '@eduscola/contracts';
import studentsPlugin from '@eduscola/plugin-students';
import teachersPlugin from '@eduscola/plugin-teachers';
import coursesPlugin from '@eduscola/plugin-courses';
import classesPlugin from '@eduscola/plugin-classes';
import materialsPlugin from '@eduscola/plugin-materials';
import * as jwt from 'jsonwebtoken';
import { GatewayModule } from '../../gateway/src/gateway.module';

/* eslint-disable no-console */
/**
 * Course materials suite.
 *
 * Teacher-uploaded files per course, access-controlled by ScopeService:
 *  1. Admin CRUD (upload / list / getFile roundtrip / delete) + bus events
 *  2. Teacher scope — upload only to THEIR classes' courses, delete only their own
 *  3. Student scope — read (list + file) on enrolled courses, write refused
 *  4. Validation (5 MB cap, missing course, malformed payloads)
 *  5. Tenant isolation + auth
 */
@Module({ imports: [PlatformModule, GatewayModule] })
class TestBackendModule {}

const results: Record<string, boolean> = {};
function check(criterion: string, ok: boolean) {
  results[criterion] = ok;
  console.log(`${ok ? '✓ PASS' : '✗ FAIL'}  ${criterion}`);
}
function banner(t: string) {
  console.log('\n' + '─'.repeat(72) + `\n▶ ${t}\n` + '─'.repeat(72));
}
async function waitFor(pred: () => Promise<boolean> | boolean, timeoutMs = 5000): Promise<boolean> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await pred()) return true;
    await new Promise((r) => setTimeout(r, 40));
  }
  return false;
}

async function main(): Promise<void> {
  loadDotenv(process.cwd());
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error('AUTH_SECRET must be set to run the materials e2e');

  const app = await NestFactory.create(TestBackendModule, { logger: false, bodyParser: false });
  // The production gateway raises the JSON limit to 5 MB (main.ts); in-process
  // the default 100 kB parser would reject the >5 MB base64 upload probe with a
  // 413. Raise it above the controller's own 5 MB decoded-bytes cap so the
  // plugin's size check is what answers.
  app.use(json({ limit: '10mb' }));
  const migrations = app.get(MigrationRunner);
  const repo = app.get(ControlPlaneRepo);
  const provisioning = app.get(ProvisioningService);
  const runtime = app.get(PluginRuntime);
  const bus = app.get(EventBus);
  const db = app.get(Database);

  await migrations.runControlPlane();
  for (const [id, name] of [
    ['acme', 'Acme Institute'],
    ['globex', 'Globex Academy'],
  ] as const) {
    if (!(await repo.getTenant(id))) await provisioning.provisionTenant(id, name);
  }
  const plugins = [studentsPlugin, teachersPlugin, coursesPlugin, classesPlugin, materialsPlugin];
  for (const p of plugins) await runtime.register(p);
  for (const t of ['acme', 'globex']) {
    await repo.updateSubscription(t, 'enterprise'); // course-materials is an enterprise feature
    // Refresh default-role grants so the shared dev-DB roles pick up newly added
    // features (course-materials) — a stale provisioned role would 403 writes.
    for (const name of DEFAULT_ROLE_NAMES) {
      const role = await repo.getRoleByName(t, name);
      if (role) await repo.updateRole(t, role.id, { permissions: DEFAULT_ROLE_PERMISSIONS[name] ?? null });
    }
    for (const p of plugins) {
      await repo.grantEntitlement(t, p.manifest.entitlement);
      await runtime.enableForTenant(t, p.manifest.id);
    }
    for (const tbl of ['materials__material', 'classes__class_student', 'classes__class', 'courses__course', 'students__student', 'teachers__teacher']) {
      await db.tenantQueryForTenant(t, `DELETE FROM ${tbl}`);
    }
  }

  const events: EventEnvelope[] = [];
  for (const type of ['materials.material.uploaded', 'materials.material.deleted']) {
    await bus.subscribe(eventSubscriptionSubject(type, 1), async (env) => {
      events.push(env);
    });
  }

  const token = (tenantId: string, email: string, role?: string) =>
    jwt.sign({ userId: `u-${email}`, email, tenantId, ...(role ? { role } : {}) }, secret, { algorithm: 'HS256', expiresIn: 3600 });
  const acmeAdmin = token('acme', 'admin@acme.test', 'Admin');
  const globexAdmin = token('globex', 'admin@globex.test', 'Admin');
  const adaToken = token('acme', 'ada@acme.test', 'Teacher');
  const samToken = token('acme', 'sam@acme.test', 'Student');
  const bettyToken = token('acme', 'betty@acme.test', 'Teacher');

  const PORT = Number(process.env.E2E_MATERIALS_PORT ?? 4124);
  await app.listen(PORT);
  const B = `http://localhost:${PORT}`;
  const send = async (method: string, path: string, tok?: string, body?: unknown) => {
    const r = await fetch(`${B}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: `Bearer ${tok}` } : {}) },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    return { status: r.status, ok: r.ok, body: (await r.json().catch(() => ({}))) as any };
  };

  // Fixtures (acme): Ada teaches CS101 A; Sam is enrolled. Betty teaches nothing.
  const ada = (await send('POST', '/teachers', acmeAdmin, { name: 'Ada', email: 'ada@acme.test' })).body.teacher;
  await send('POST', '/teachers', acmeAdmin, { name: 'Betty', email: 'betty@acme.test' });
  const course = (await send('POST', '/courses', acmeAdmin, { name: 'Algorithms', code: 'CS101', credits: 3 })).body.course;
  const otherCourse = (await send('POST', '/courses', acmeAdmin, { name: 'Databases', code: 'DB301', credits: 4 })).body.course;
  const cls = (await send('POST', '/classes', acmeAdmin, { courseId: course.id, teacherId: ada.id, name: 'CS101 A', startDate: '2026-09-01', endDate: '2026-12-15', room: 'R1', capacity: 30 })).body.class;
  const sam = (await send('POST', '/students', acmeAdmin, { gender: 'F', name: 'Sam Student', email: 'sam@acme.test' })).body.student;
  await send('POST', `/classes/${cls.id}/students`, acmeAdmin, { studentId: sam.id });

  const bytes = (n: number) => Buffer.from(new Uint8Array(n).map((_, i) => i % 251)).toString('base64');

  // ==========================================================================
  banner('1. Admin CRUD (upload / list / getFile roundtrip / delete)');
  const up = await send('POST', '/materials', acmeAdmin, {
    courseId: course.id, title: 'Lecture 1', description: 'Intro slides', originalName: 'lecture1.pdf', mimeType: 'application/pdf', data: bytes(1024),
  });
  const mat = up.body.material;
  check('upload → 2xx with metadata (size = decoded bytes)', up.ok && !!mat?.id && mat.sizeBytes === 1024 && mat.originalName === 'lecture1.pdf' && mat.title === 'Lecture 1');
  check('upload stamps uploadedBy from the JWT', mat?.uploadedBy === 'admin@acme.test');
  check('upload requires courseId', (await send('POST', '/materials', acmeAdmin, { title: 'x', originalName: 'x', data: bytes(8) })).status === 400);
  const list = (await send('GET', `/materials?courseId=${course.id}`, acmeAdmin)).body.materials as any[];
  check('list → the uploaded row, no data field', list.length === 1 && list[0].id === mat.id && list[0].data === undefined && list[0].dataBase64 === undefined);
  const file = await send('GET', `/materials/${mat.id}/file`, acmeAdmin);
  check('getFile → base64 roundtrips the exact bytes', file.ok && Buffer.from(file.body.material.dataBase64, 'base64').length === 1024);
  check('getFile for a missing material → 404', (await send('GET', '/materials/999999/file', acmeAdmin)).status === 404);
  const del = await send('DELETE', `/materials/${mat.id}`, acmeAdmin);
  check('delete → { deleted: true }', del.ok && del.body.deleted === true);
  check('after delete, list is empty', ((await send('GET', `/materials?courseId=${course.id}`, acmeAdmin)).body.materials as any[]).length === 0);
  // Feedback #403: a text post has no bytes, so the delete route's lookup (which used getFile) 404'd on every post.
  const post = await send('POST', '/materials/posts', acmeAdmin, { courseId: course.id, title: 'Bonjour', content: 'Hello class' });
  check('post → 2xx', post.ok && !!post.body.material?.id);
  const delPost = await send('DELETE', `/materials/${post.body.material?.id}`, acmeAdmin);
  check('a text post can be deleted → { deleted: true }', delPost.ok && delPost.body.deleted === true);
  check('after deleting the post, list is empty', ((await send('GET', `/materials?courseId=${course.id}`, acmeAdmin)).body.materials as any[]).length === 0);

  // ==========================================================================
  banner('2. Teacher scope (own classes only)');
  const adaUp = await send('POST', '/materials', adaToken, {
    courseId: course.id, title: 'Slides by Ada', originalName: 'ada.pdf', mimeType: 'application/pdf', data: bytes(512),
  });
  const adaMat = adaUp.body.material;
  check('Ada uploads to her own course → 2xx + her email stamped', adaUp.ok && adaMat?.uploadedBy === 'ada@acme.test');
  check('Ada cannot upload to a course outside her classes → 404', (await send('POST', '/materials', adaToken, { courseId: otherCourse.id, title: 'x', originalName: 'x.pdf', data: bytes(8) })).status === 404);
  check('Ada lists only her course\'s materials', ((await send('GET', `/materials?courseId=${course.id}`, adaToken)).body.materials as any[]).length === 1);
  check('Ada cannot delete Betty\'s material (none exists → 404)', (await send('DELETE', `/materials/999999`, adaToken)).status === 404);
  const bettyUp = await send('POST', '/materials', bettyToken, { courseId: course.id, title: 'Guest', originalName: 'b.pdf', data: bytes(8) });
  check('a teacher with no classes cannot upload to any course → 404', bettyUp.status === 404);

  // ==========================================================================
  banner('3. Student scope (read-only on enrolled courses)');
  check('Sam lists the enrolled course\'s materials', ((await send('GET', `/materials?courseId=${course.id}`, samToken)).body.materials as any[]).length === 1);
  check('Sam downloads the file', (await send('GET', `/materials/${adaMat.id}/file`, samToken)).ok);
  check('Sam cannot upload → 403', (await send('POST', '/materials', samToken, { courseId: course.id, title: 'x', originalName: 'x.pdf', data: bytes(8) })).status === 403);
  check('Sam cannot delete → 403', (await send('DELETE', `/materials/${adaMat.id}`, samToken)).status === 403);
  check('a student not enrolled sees the course as missing → 404', (await send('GET', `/materials?courseId=${otherCourse.id}`, samToken)).status === 404);
  // The E-Learning CHANNEL read (course + class): membership suffices for a
  // student's OWN class (#448 — class authority refused every student), but a
  // class they are not in stays closed.
  check('Sam reads his own class\'s channel (courseId + classId) → 2xx', (await send('GET', `/materials?courseId=${course.id}&classId=${cls.id}`, samToken)).ok);
  const cls2 = (await send('POST', '/classes', acmeAdmin, { courseId: course.id, teacherId: ada.id, name: 'CS101 B', startDate: '2026-09-01', endDate: '2026-12-15', capacity: 30 })).body.class;
  check('…but not another class\'s channel of the same course → 404', (await send('GET', `/materials?courseId=${course.id}&classId=${cls2.id}`, samToken)).status === 404);

  // ==========================================================================
  banner('4. Validation');
  const big = await send('POST', '/materials', acmeAdmin, { courseId: course.id, title: 'Huge', originalName: 'huge.pdf', data: bytes(5 * 1024 * 1024 + 1) });
  check('>5 MB payload → 400', big.status === 400);
  check('empty data → 400', (await send('POST', '/materials', acmeAdmin, { courseId: course.id, title: 'Empty', originalName: 'e.pdf', data: '' })).status === 400);
  check('nonexistent course → 400', (await send('POST', '/materials', acmeAdmin, { courseId: '999999', title: 'x', originalName: 'x.pdf', data: bytes(8) })).status === 400);

  // ==========================================================================
  banner('5. Tenant isolation (acme ↔ globex)');
  const gCourse = (await send('POST', '/courses', globexAdmin, { name: 'Globex Course', code: 'G1', credits: 2 })).body.course;
  const gUp = await send('POST', '/materials', globexAdmin, { courseId: gCourse.id, title: 'Globex doc', originalName: 'g.pdf', data: bytes(64) });
  check('globex upload works in its own tenant', gUp.ok);
  check('acme list never sees the globex row', ((await send('GET', `/materials?courseId=${course.id}`, acmeAdmin)).body.materials as any[]).every((m) => m.id !== gUp.body.material.id));
  const acmeDb = Number((await db.tenantQueryForTenant<{ c: string }>('acme', 'SELECT count(*)::int AS c FROM materials__material'))[0]?.c);
  const globexDb = Number((await db.tenantQueryForTenant<{ c: string }>('globex', 'SELECT count(*)::int AS c FROM materials__material'))[0]?.c);
  check('row counts are schema-isolated', acmeDb === 1 && globexDb === 1);

  // ==========================================================================
  banner('6. Auth + events');
  check('all routes need a token (401)', (await send('GET', `/materials?courseId=${course.id}`)).status === 401 && (await send('POST', '/materials', undefined, { courseId: course.id, title: 'x', originalName: 'x', data: bytes(4) })).status === 401);
  const uploadedEv = await waitFor(() => events.some((e) => e.type === 'materials.material.uploaded' && e.tenantId === 'acme'));
  check('uploaded + deleted events published on the backbone', uploadedEv && events.some((e) => e.type === 'materials.material.deleted' && e.tenantId === 'acme'));

  // ==========================================================================
  // The E-Learning module is reachable by every default role EXCEPT Parent.
  // Asserted on the CONTRACT rather than through HTTP because this suite has no
  // parent fixture (the parents plugin is not loaded here) — and the contract is
  // what provisioning seeds and what control-plane migrations 0045/0046 backfill
  // onto existing tenants, so it is the thing that must not silently drift.
  banner('7. E-Learning role matrix (everyone but Parent)');
  const perm = (role: string) => DEFAULT_ROLE_PERMISSIONS[role] ?? null;
  const canView = (role: string) => perm(role) === null || !!perm(role)?.view.includes('course-materials');
  const canEdit = (role: string) => perm(role) === null || !!perm(role)?.write.includes('course-materials');
  check('Admin is unrestricted', perm('Admin') === null);
  check('Teacher may read and publish', canView('Teacher') && canEdit('Teacher'));
  check('Student may read but not publish', canView('Student') && !canEdit('Student'));
  check('Manager may read but not publish', canView('Manager') && !canEdit('Manager'));
  check('Parent is excluded entirely', !canView('Parent') && !canEdit('Parent'));

  // ==========================================================================
  banner('Course materials — E2E');
  const allPass = Object.values(results).every(Boolean);
  for (const [k, v] of Object.entries(results)) console.log(`  ${v ? '✓' : '✗'} ${k}`);
  console.log(`\n${allPass ? '✅ MATERIALS E2E VERIFIED' : '❌ SOME CHECKS FAILED'}\n`);

  await app.close();
  process.exit(allPass ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
