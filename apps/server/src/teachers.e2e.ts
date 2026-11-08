import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import {
  PlatformModule,
  loadDotenv,
  MigrationRunner,
  ProvisioningService,
  ControlPlaneRepo,
  PluginRuntime,
  EventBus,
  Database,
} from '@eduscola/core';
import { eventSubscriptionSubject, EventEnvelope } from '@eduscola/contracts';
import teachers from '@eduscola/plugin-teachers';
import * as jwt from 'jsonwebtoken';

/* eslint-disable no-console */
/**
 * Teachers end-to-end suite (Phase 4).
 *
 * Drives the REAL HTTP path: GatewayModule (auth guard + tenant middleware) +
 * PlatformModule (plugin host) co-hosted in one process over the shared bus —
 * the same bridge that runs over NATS in production. Per-tenant JWTs are minted
 * directly (signed with AUTH_SECRET) so we can prove isolation across tenants.
 *
 * Covers: full CRUD, tenant isolation (acme cannot see globex), authentication
 * (missing/forged token → 401), and event emission over the backbone.
 */
import { GatewayModule } from '../../gateway/src/gateway.module';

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
async function waitFor(pred: () => boolean, timeoutMs = 5000): Promise<boolean> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (pred()) return true;
    await new Promise((r) => setTimeout(r, 40));
  }
  return false;
}

async function main(): Promise<void> {
  loadDotenv(process.cwd());
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error('AUTH_SECRET must be set to run the teachers e2e');

  const app = await NestFactory.create(TestBackendModule, { logger: false });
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
  await runtime.register(teachers);
  for (const t of ['acme', 'globex']) {
    await repo.grantEntitlement(t, 'teachers');
    await runtime.enableForTenant(t, 'teachers');
    await db.tenantQueryForTenant(t, 'DELETE FROM teachers__teacher'); // clean slate, keeps tenants + admin intact
  }

  // Capture teacher events off the backbone (proves emission).
  const events: EventEnvelope[] = [];
  for (const type of ['teachers.teacher.created', 'teachers.teacher.updated', 'teachers.teacher.deleted']) {
    await bus.subscribe(eventSubscriptionSubject(type, 1), async (env) => {
      events.push(env);
    });
  }

  const token = (tenantId: string) =>
    jwt.sign({ userId: `e2e-${tenantId}`, email: `${tenantId}@e2e.test`, tenantId }, secret, {
      algorithm: 'HS256',
      expiresIn: 3600,
    });
  const acme = token('acme');
  const globex = token('globex');

  const PORT = Number(process.env.E2E_TEACHERS_PORT ?? 4096);
  await app.listen(PORT);
  const B = `http://localhost:${PORT}`;
  const req = (method: string, path: string, tok?: string, body?: unknown) =>
    fetch(`${B}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: `Bearer ${tok}` } : {}) },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });

  // ==========================================================================
  banner('1. CRUD (acme)');
  const createRes = await req('POST', '/teachers', acme, { name: 'Alan Turing', email: 'alan@acme.test', subject: 'Math' });
  const created = (await createRes.json()) as { teacher?: { id: string; name: string; subject: string | null } };
  const id = created.teacher?.id ?? '';
  check(
    'create → 2xx + teacher {id,name,subject}',
    createRes.ok && !!id && created.teacher?.name === 'Alan Turing' && created.teacher?.subject === 'Math',
  );

  const listAfterCreate = (await (await req('GET', '/teachers', acme)).json()) as { teachers: Array<{ id: string; name: string }> };
  check('list includes the created teacher', listAfterCreate.teachers.some((t) => t.id === id && t.name === 'Alan Turing'));

  const getRes = await req('GET', `/teachers/${id}`, acme);
  const got = (await getRes.json()) as { teacher?: { id: string; subject: string | null } };
  check('getById → 200 + the teacher', getRes.status === 200 && got.teacher?.id === id);

  const updRes = await req('PATCH', `/teachers/${id}`, acme, { subject: 'Computing' });
  const upd = (await updRes.json()) as { teacher?: { name: string; subject: string | null } };
  check(
    'update patches subject, leaves name (COALESCE partial update)',
    updRes.ok && upd.teacher?.subject === 'Computing' && upd.teacher?.name === 'Alan Turing',
  );

  const delRes = await req('DELETE', `/teachers/${id}`, acme);
  check('delete → 2xx', delRes.ok);
  check('getById after delete → 404', (await req('GET', `/teachers/${id}`, acme)).status === 404);
  const listAfterDelete = (await (await req('GET', '/teachers', acme)).json()) as { teachers: Array<{ id: string }> };
  check('list no longer contains the deleted teacher', !listAfterDelete.teachers.some((t) => t.id === id));

  // ==========================================================================
  banner('2. Tenant isolation (acme ↔ globex)');
  await req('POST', '/teachers', acme, { name: 'Acme Only', email: 'a@acme.test' });
  await req('POST', '/teachers', globex, { name: 'Globex Only', email: 'g@globex.test' });
  const acmeNames = ((await (await req('GET', '/teachers', acme)).json()) as { teachers: Array<{ name: string }> }).teachers.map((t) => t.name);
  const globexNames = ((await (await req('GET', '/teachers', globex)).json()) as { teachers: Array<{ name: string }> }).teachers.map((t) => t.name);
  check(
    'each tenant sees only its own teachers',
    acmeNames.includes('Acme Only') &&
      !acmeNames.includes('Globex Only') &&
      globexNames.includes('Globex Only') &&
      !globexNames.includes('Acme Only'),
  );
  const acmeCount = Number((await db.tenantQueryForTenant<{ c: string }>('acme', 'SELECT count(*)::int AS c FROM teachers__teacher'))[0]?.c);
  const globexCount = Number((await db.tenantQueryForTenant<{ c: string }>('globex', 'SELECT count(*)::int AS c FROM teachers__teacher'))[0]?.c);
  check('row counts isolated per schema (t_acme=1, t_globex=1)', acmeCount === 1 && globexCount === 1);

  // ==========================================================================
  banner('3. Authentication (AuthGuard on every /teachers route)');
  check('GET /teachers without token → 401', (await req('GET', '/teachers')).status === 401);
  check('GET /teachers with forged token → 401', (await req('GET', '/teachers', `${acme}TAMPER`)).status === 401);
  check('POST /teachers without token → 401', (await req('POST', '/teachers', undefined, { name: 'x', email: 'y' })).status === 401);
  check('DELETE /teachers/:id without token → 401', (await req('DELETE', '/teachers/1')).status === 401);

  // ==========================================================================
  banner('4. Events emitted on the backbone');
  const gotCreated = await waitFor(() => events.some((e) => e.type === 'teachers.teacher.created' && e.tenantId === 'acme'));
  const gotUpdated = events.some((e) => e.type === 'teachers.teacher.updated');
  const gotDeleted = events.some((e) => e.type === 'teachers.teacher.deleted');
  check('teacher.created / updated / deleted all published + consumed', gotCreated && gotUpdated && gotDeleted);

  // ==========================================================================
  banner('5. Full teacher record (detail page)');
  const t2 = (await (await req('POST', '/teachers', acme, { name: 'Marie Curie', email: 'marie@acme.test', subject: 'Physics' })).json() as any).teacher;

  // getById returns the WHOLE record, not just the four list columns.
  const full1 = (await (await req('GET', `/teachers/${t2.id}`, acme)).json() as any).teacher;
  check(
    'getById exposes the full column set',
    ['first_name', 'last_name', 'phone', 'specialization', 'title', 'type', 'email_pro', 'qualification', 'program_id', 'is_active'].every((k) => k in full1),
  );

  const patched = await req('PATCH', `/teachers/${t2.id}`, acme, {
    first_name: 'Marie', last_name: 'Curie', phone: '+216 20 000 000',
    specialization: 'Radioactivity', title: 'Prof.', type: 'permanent',
    email_pro: 'm.curie@univ.test', qualification: 'PhD', is_active: true,
  });
  const pb = ((await patched.json()) as any).teacher;
  check(
    'PATCH writes every new field and returns them',
    patched.ok && pb.phone === '+216 20 000 000' && pb.specialization === 'Radioactivity'
      && pb.title === 'Prof.' && pb.type === 'permanent' && pb.email_pro === 'm.curie@univ.test'
      && pb.qualification === 'PhD' && pb.is_active === true,
  );
  // name is derived from first/last so the LIST never drifts from the detail page.
  check('name recomposed from first_name + last_name', pb.name === 'Marie Curie');

  // The list stays narrow: it feeds pickers and is what scoped roles reach.
  const listRow = (((await (await req('GET', '/teachers', acme)).json()) as any).teachers as any[]).find((x) => String(x.id) === String(t2.id));
  check('list is NOT widened (no phone/qualification leaked into it)', !!listRow && !('phone' in listRow) && !('qualification' in listRow));

  // Feedback #469: the create form picks the statut (permanent / vacataire) instead of a free-text subject.
  const withType = (await (await req('POST', '/teachers', acme, { name: 'Statut Vac', email: 'statut.vac@univ.test', type: 'vacataire' })).json() as any).teacher;
  const withTypeFull = (await (await req('GET', `/teachers/${withType.id}`, acme)).json() as any).teacher;
  check('create with type=vacataire stores it', withTypeFull.type === 'vacataire');
  check('create with an unknown type → 400', (await req('POST', '/teachers', acme, { name: 'Bad Type', email: 'bad.type@univ.test', type: 'wizard' })).status === 400);
  await req('DELETE', `/teachers/${withType.id}`, acme);

  // '' clears an optional column but must never null a NOT NULL one.
  const cleared = (await (await req('PATCH', `/teachers/${t2.id}`, acme, { specialization: '' })).json() as any).teacher;
  check("'' clears an optional column", cleared.specialization === null);
  const keptName = (await (await req('PATCH', `/teachers/${t2.id}`, acme, { name: '', phone: '+216 21 111 111' })).json() as any).teacher;
  check("'' on the NOT NULL name is ignored, not written", keptName.name === 'Marie Curie' && keptName.phone === '+216 21 111 111');

  // Unknown keys are ignored rather than written — a stale client cannot reach a
  // column by guessing its name.
  const junk = await req('PATCH', `/teachers/${t2.id}`, acme, { phone: '+216 22 222 222', not_a_column: 'x' });
  check('unknown keys are ignored, known ones still applied', junk.ok && ((await junk.json()) as any).teacher.phone === '+216 22 222 222');
  check('a patch of ONLY unknown keys → 4xx', (await req('PATCH', `/teachers/${t2.id}`, acme, { not_a_column: 'x' })).status >= 400);

  check("another tenant cannot read this teacher's record", (await req('GET', `/teachers/${t2.id}`, globex)).status === 404);
  check('GET /teachers/:id without a token → 401', (await req('GET', `/teachers/${t2.id}`)).status === 401);
  await req('DELETE', `/teachers/${t2.id}`, acme);

  // ==========================================================================
  banner('6. List filters (name/type/specialization/isActive)');
  const f1 = (await (await req('POST', '/teachers', acme, { name: 'Filtered Permanent', email: 'fp@acme.test', subject: 'Math' })).json() as any).teacher;
  const f2 = (await (await req('POST', '/teachers', acme, { name: 'Filtered Vacataire', email: 'fv@acme.test', subject: 'Physics' })).json() as any).teacher;
  await req('PATCH', `/teachers/${f1.id}`, acme, { type: 'permanent', specialization: 'Algebra', is_active: true });
  await req('PATCH', `/teachers/${f2.id}`, acme, { type: 'vacataire', specialization: 'Optics', is_active: false });

  const byType = (await (await req('GET', '/teachers?type=permanent', acme)).json() as any).teachers as any[];
  check(
    '?type=permanent returns only permanent teachers',
    byType.length === 1 && String(byType[0].id) === String(f1.id),
  );

  const bySpec = (await (await req('GET', '/teachers?specialization=Optics', acme)).json() as any).teachers as any[];
  check(
    '?specialization narrows to matching teachers',
    bySpec.length === 1 && String(bySpec[0].id) === String(f2.id),
  );

  const byActive = (await (await req('GET', '/teachers?isActive=false', acme)).json() as any).teachers as any[];
  check(
    '?isActive=false returns only inactive teachers',
    byActive.length === 1 && String(byActive[0].id) === String(f2.id),
  );

  const byName = (await (await req('GET', '/teachers?name=filtered', acme)).json() as any).teachers as any[];
  check(
    '?name matches case-insensitively',
    byName.length === 2 && byName.every((t: any) => String(t.name).toLowerCase().includes('filtered')),
  );

  // Filters combine, and an invalid `type` value returns an empty set rather
  // than an error (the plugin's schema just doesn't match).
  const combined = (await (await req('GET', '/teachers?type=permanent&isActive=false', acme)).json() as any).teachers as any[];
  check('filters combine with AND', combined.length === 0);

  // The filtered LIST still returns the narrow columns — filters must not widen.
  check(
    'filtered list stays narrow (no phone/qualification leaked)',
    bySpec.length === 1 && !('phone' in bySpec[0]) && !('qualification' in bySpec[0]),
  );
  await req('DELETE', `/teachers/${f1.id}`, acme);
  await req('DELETE', `/teachers/${f2.id}`, acme);

  // ==========================================================================
  banner('Teachers plugin — Phase 4 E2E');
  const allPass = Object.values(results).every(Boolean);
  for (const [k, v] of Object.entries(results)) console.log(`  ${v ? '✓' : '✗'} ${k}`);
  console.log(`\n${allPass ? '✅ TEACHERS E2E VERIFIED' : '❌ SOME CHECKS FAILED'}\n`);

  await app.close();
  process.exit(allPass ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
