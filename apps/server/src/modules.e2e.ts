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
import { CreateModuleSchema, eventSubscriptionSubject, EventEnvelope } from '@eduscola/contracts';
import coursesPlugin from '@eduscola/plugin-courses';
import programsPlugin from '@eduscola/plugin-programs';
import modulesPlugin from '@eduscola/plugin-modules';
import * as jwt from 'jsonwebtoken';
import { GatewayModule } from '../../gateway/src/gateway.module';

/* eslint-disable no-console */
/**
 * Modules (Unités d'Enseignement) end-to-end suite.
 *
 * CRUD + per-tenant code uniqueness (409) + program-existence validation (404) +
 * CROSS-MODULE resolution (programName from the Programs plugin, courseCount from
 * the Courses plugin via getCountByModule, both over the bus) + getByProgram +
 * isolation + auth — over real HTTP.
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
  if (!secret) throw new Error('AUTH_SECRET must be set to run the modules e2e');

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
  const plugins = [programsPlugin, coursesPlugin, modulesPlugin];
  for (const p of plugins) await runtime.register(p);
  // Subscription: these suites exercise Professional/Enterprise features — upgrade the tenants.
  for (const t of ['acme', 'globex']) await repo.updateSubscription(t, 'enterprise');
  for (const t of ['acme', 'globex']) {
    for (const p of plugins) {
      await repo.grantEntitlement(t, p.manifest.entitlement);
      await runtime.enableForTenant(t, p.manifest.id);
    }
    for (const tbl of ['modules__module', 'courses__course', 'programs__program']) {
      await db.tenantQueryForTenant(t, `DELETE FROM ${tbl}`);
    }
  }

  const events: EventEnvelope[] = [];
  for (const type of ['modules.module.created', 'modules.module.updated', 'modules.module.deleted']) {
    await bus.subscribe(eventSubscriptionSubject(type, 1), async (env) => {
      events.push(env);
    });
  }

  const token = (tenantId: string) =>
    jwt.sign({ userId: `e2e-${tenantId}`, email: `${tenantId}@e2e.test`, tenantId }, secret, { algorithm: 'HS256', expiresIn: 3600 });
  const acme = token('acme');
  const globex = token('globex');

  const PORT = Number(process.env.E2E_MODULES_PORT ?? 4088);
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

  // A program for acme + one for globex to hang modules off of.
  const acmeProg = (await send('POST', '/programs', acme, { name: 'Bachelor CS', code: 'BCS' })).body.program;
  const globexProg = (await send('POST', '/programs', globex, { name: 'Globex Track', code: 'GXT' })).body.program;

  // ==========================================================================
  banner('1. CRUD (acme)');
  const created = await send('POST', '/modules', acme, {
    programId: acmeProg.id,
    name: 'Semester 1 Core',
    code: 'S1-CORE',
    semester: 1,
    credits: 12,
    description: 'Foundational courses',
    coefficient: 3,
    heuresCours: 30,
    heuresTd: 15,
    heuresTp: 10,
    regime: 'normal',
    prerequisites: ['MATH101', 'PHYS201'],
  });
  const mod = created.body.module;
  const mid = mod?.id ?? '';
  check('create → 2xx + module with programId/semester/credits + zero courseCount', created.ok && !!mid && mod.programId === acmeProg.id && mod.semester === 1 && mod.credits === 12 && mod.courseCount === 0);
  check('create stores curriculum metadata', mod.coefficient === 3 && mod.heuresCours === 30 && mod.heuresTd === 15 && mod.heuresTp === 10 && mod.regime === 'normal');
  check('prerequisites stored as an array', Array.isArray(mod.prerequisites) && mod.prerequisites.length === 2 && mod.prerequisites.includes('MATH101'));
  check('create resolves programName over the bus', mod.programName === 'Bachelor CS');
  check('list includes the module', ((await send('GET', '/modules', acme)).body.modules as any[]).some((m) => m.id === mid));
  const gotRes = await send('GET', `/modules/${mid}`, acme);
  check('getById → 200 + module (nested courses: [] on first read)', gotRes.body.module?.id === mid && Array.isArray(gotRes.body.courses) && gotRes.body.courses.length === 0);
  const upd = await send('PATCH', `/modules/${mid}`, acme, { name: 'Semester 1 Foundations', semester: 2, coefficient: 4, regime: 'special' });
  check('update patches name + semester + coefficient + regime', upd.ok && upd.body.module.name === 'Semester 1 Foundations' && upd.body.module.semester === 2 && upd.body.module.coefficient === 4 && upd.body.module.regime === 'special');
  const cleared = await send('PATCH', `/modules/${mid}`, acme, { coefficient: null });
  check('update can clear coefficient (null)', cleared.ok && cleared.body.module.coefficient === null);
  // Feedback #543: a subject's own formula — a CC_x_EX_y split for Mixte, free text for Contrôle Continu.
  check('a new module carries no formula of its own (null = the filière\'s)', mod.gradeFormula === null);
  const mixte = await send('PATCH', `/modules/${mid}`, acme, { regime: 'MX', gradeFormula: 'CC_30_EX_70' });
  check('Mixte + CC_30_EX_70 → stored', mixte.ok && mixte.body.module.regime === 'MX' && mixte.body.module.gradeFormula === 'CC_30_EX_70');
  check('Mixte formula whose weights do not total 100 → 400', (await send('PATCH', `/modules/${mid}`, acme, { gradeFormula: 'CC_30_EX_60' })).status === 400);
  check('Mixte formula in free text → 400', (await send('PATCH', `/modules/${mid}`, acme, { gradeFormula: '=50%Note1 + 50%Note2' })).status === 400);
  const ccRule = await send('PATCH', `/modules/${mid}`, acme, { regime: 'CC', gradeFormula: '=50%Note1 + 50%Note2' });
  check('Contrôle Continu + a written rule → stored', ccRule.ok && ccRule.body.module.regime === 'CC' && ccRule.body.module.gradeFormula === '=50%Note1 + 50%Note2');
  check('back to Mixte while the stored formula is free text → 400', (await send('PATCH', `/modules/${mid}`, acme, { regime: 'MX' })).status === 400);
  const inherit = await send('PATCH', `/modules/${mid}`, acme, { gradeFormula: null });
  check('gradeFormula: null → back to the filière\'s', inherit.ok && inherit.body.module.gradeFormula === null);
  check('delete → 2xx', (await send('DELETE', `/modules/${mid}`, acme)).ok);
  check('getById after delete → 404', (await send('GET', `/modules/${mid}`, acme)).status === 404);

  // ==========================================================================
  banner('2. Per-tenant code uniqueness');
  const u1 = await send('POST', '/modules', acme, { programId: acmeProg.id, name: 'Math UE', code: 'UE-MATH', semester: 1 });
  check('first module code UE-MATH → 2xx', u1.ok);
  check('duplicate code UE-MATH → 409', (await send('POST', '/modules', acme, { programId: acmeProg.id, name: 'Math 2', code: 'UE-MATH', semester: 1 })).status === 409);
  const other = await send('POST', '/modules', acme, { programId: acmeProg.id, name: 'Physics UE', code: 'UE-PHY-TMP', semester: 1 });
  check('updating another module to code UE-MATH → 409', (await send('PATCH', `/modules/${other.body.module.id}`, acme, { code: 'UE-MATH' })).status === 409);

  // ==========================================================================
  banner('3. Program-existence validation (over the bus)');
  check('create with non-existent programId → 404', (await send('POST', '/modules', acme, { programId: '99999999', name: 'Ghost', code: 'UE-GHOST', semester: 1 })).status === 404);
  check("create with another tenant's programId → 404 (isolation)", (await send('POST', '/modules', acme, { programId: globexProg.id, name: 'X', code: 'UE-X', semester: 1 })).status === 404);
  check('update to a non-existent programId → 404', (await send('PATCH', `/modules/${other.body.module.id}`, acme, { programId: '99999999' })).status === 404);

  // ==========================================================================
  banner('4. Cross-module courseCount + nested courses (courses.getCountByModule / list over the bus)');
  const ue = (await send('POST', '/modules', acme, { programId: acmeProg.id, name: 'Programming UE', code: 'UE-PROG', semester: 1 })).body.module;
  // Link 2 courses to this module; one course NOT linked.
  await send('POST', '/courses', acme, { name: 'Intro Prog', code: 'CS101', credits: 3, programId: acmeProg.id, moduleId: ue.id });
  await send('POST', '/courses', acme, { name: 'Data Structures', code: 'CS102', credits: 3, programId: acmeProg.id, moduleId: ue.id });
  await send('POST', '/courses', acme, { name: 'Unlinked', code: 'CS999', credits: 3, programId: acmeProg.id }); // no module
  const ueResolved = (await send('GET', `/modules/${ue.id}`, acme)).body.module;
  check('courseCount resolved via bus = 2 (only linked courses)', ueResolved.courseCount === 2);
  const ueDetail = await send('GET', `/modules/${ue.id}`, acme);
  const ueCourses = (ueDetail.body.courses ?? []) as any[];
  check('getById returns its courses nested', ueCourses.length === 2 && ueCourses.every((c: any) => c.module_id === ue.id));
  check('nested course resolves module_name + program_name', ueCourses.every((c: any) => c.module_name === 'Programming UE' && c.program_name === 'Bachelor CS'));

  // ==========================================================================
  banner('5. getByProgram + search + semester filter');
  const byProg = (await send('GET', `/modules/program/${acmeProg.id}`, acme)).body.modules as any[];
  check('getByProgram returns this program\'s modules', byProg.length >= 3 && byProg.every((m) => m.programId === acmeProg.id));
  check('search matches by code', ((await send('GET', '/modules?search=UE-PROG', acme)).body.modules as any[]).some((m) => m.id === ue.id));
  check('search with no match → empty', ((await send('GET', '/modules?search=zzzznomatch', acme)).body.modules as any[]).length === 0);
  await send('POST', '/modules', acme, { programId: acmeProg.id, name: 'Sem2 UE', code: 'UE-S2', semester: 2 });
  const s2 = (await send('GET', '/modules?semester=2', acme)).body.modules as any[];
  check('semester filter returns only that semester', s2.length >= 1 && s2.every((m) => m.semester === 2));

  // ==========================================================================
  banner('6. Tenant isolation');
  await send('POST', '/modules', globex, { programId: globexProg.id, name: 'Globex UE', code: 'GX-UE', semester: 1 });
  const acmeCodes = ((await send('GET', '/modules', acme)).body.modules as any[]).map((m) => m.code);
  const globexCodes = ((await send('GET', '/modules', globex)).body.modules as any[]).map((m) => m.code);
  check('each tenant sees only its own modules', !acmeCodes.includes('GX-UE') && globexCodes.includes('GX-UE') && !globexCodes.includes('UE-MATH'));
  check('same code allowed in a DIFFERENT tenant', (await send('POST', '/modules', globex, { programId: globexProg.id, name: 'GX Math', code: 'UE-MATH', semester: 1 })).ok);

  // ==========================================================================
  banner('6b. getCurriculum (grouped study plan: semester → unit → module)');
  // Give acme's modules some UE structure so the grouping is exercised.
  await send('POST', '/modules', acme, { programId: acmeProg.id, name: 'Algebra', code: 'UE-ALG', semester: 1, unit: 'Sciences Fondamentales', credits: 4, heuresCours: 20, heuresTd: 10 });
  await send('POST', '/modules', acme, { programId: acmeProg.id, name: 'Analysis', code: 'UE-ANA', semester: 1, unit: 'Sciences Fondamentales', credits: 3, heuresCours: 15, heuresTp: 5 });
  await send('POST', '/modules', acme, { programId: acmeProg.id, name: 'Databases', code: 'UE-BDD', studyYear: 2, semester: 1, unit: 'Informatique', credits: 5 });
  const cur = (await send('GET', `/academics/${acmeProg.id}`, acme)).body;
  check('GET /academics/:programId → 2xx + program identity', cur.program?.name === 'Bachelor CS' && cur.program?.code === 'BCS');
  const sems = (cur.semesters ?? []) as any[];
  check('semesters sorted by (studyYear, semester), one per position present', Array.isArray(sems) && sems.length >= 3 && sems.every((s, i, a) => i === 0 || a[i - 1].studyYear < s.studyYear || (a[i - 1].studyYear === s.studyYear && a[i - 1].semester < s.semester)));
  const s1 = sems.find((s: any) => s.studyYear === 1 && s.semester === 1);
  const fund = s1?.units?.find((u: any) => u.name === 'Sciences Fondamentales');
  check('same-unit modules share one unit with summed credits', fund?.modules?.length === 2 && fund.credits === 7);
  check('module hours = CM + TD + TP', fund?.modules?.find((m: any) => m.code === 'UE-ALG')?.hours === 30 && fund?.modules?.find((m: any) => m.code === 'UE-ANA')?.hours === 20);
  const uncat = s1?.units?.find((u: any) => u.name === 'Uncategorized');
  check('unit-less modules land in the per-semester Uncategorized unit, kept last', !!uncat && uncat.modules.length >= 2 && s1.units[s1.units.length - 1].name === 'Uncategorized');
  check('semester credits = sum of its modules', s1.credits === 7);
  const s3 = sems.find((s: any) => s.studyYear === 2 && s.semester === 1);
  check('a different unit groups independently in its semester', s3?.units?.length === 1 && s3?.units?.[0]?.name === 'Informatique' && s3.units[0].credits === 5);
  // Feedback #381: a module's position is (année d'études, semestre 1|2).
  banner('6c. studyYear + semester 1|2');
  check('studyYear defaults to 1', mod.studyYear === 1 && ue.studyYear === 1);
  check('semester 3 is refused (only 1 or 2 within a study year)', (await send('POST', '/modules', acme, { programId: acmeProg.id, name: 'Bad', code: 'UE-BAD', semester: 3 })).status === 400);
  const y2 = (await send('GET', '/modules?studyYear=2', acme)).body.modules as any[];
  check('studyYear filter returns only that year', y2.length >= 1 && y2.every((m) => m.studyYear === 2 && m.code === 'UE-BDD' || m.studyYear === 2));
  const moved = await send('PATCH', `/modules/${ue.id}`, acme, { studyYear: 3, semester: 2 });
  check('update moves a module to another (year, semester)', moved.ok && moved.body.module.studyYear === 3 && moved.body.module.semester === 2);
  await send('PATCH', `/modules/${ue.id}`, acme, { studyYear: 1, semester: 1 });
  check('getCurriculum for an unknown program → 404', (await send('GET', '/academics/99999999', acme)).status === 404);
  check("getCurriculum for another tenant's program → 404 (isolation)", (await send('GET', `/academics/${globexProg.id}`, acme)).status === 404);
  check('getCurriculum without token → 401', (await send('GET', `/academics/${acmeProg.id}`)).status === 401);
  const gx = (await send('GET', `/academics/${globexProg.id}`, globex)).body;
  const gxCodes = (gx.semesters ?? []).flatMap((s: any) => s.units).flatMap((u: any) => u.modules).map((m: any) => m.code);
  check("another tenant's curriculum never leaks acme modules", gx.program?.code === 'GXT' && !gxCodes.includes('UE-ALG'));

  // Feedback #417: "Valide pour" is a multi-select — a module may be listed
  // under SEVERAL academic years. The ids are opaque TEXT (no FK), so
  // made-up ones exercise the filter without touching real years.
  banner('6d. Valid for several academic years');
  const multi = await send('POST', '/modules', acme, { programId: acmeProg.id, name: 'Multi-year UE', code: 'UE-MULTI', semester: 1, academicYearIds: ['9001', '9002'] });
  check('create with academicYearIds → both stored, academicYearId mirrors the first', multi.ok && JSON.stringify(multi.body.module.academicYearIds) === '["9001","9002"]' && multi.body.module.academicYearId === '9001');
  const listedIn = async (y: string) => ((await send('GET', `/modules?academicYearId=${y}`, acme)).body.modules as any[]).some((m) => m.code === 'UE-MULTI');
  check('listed under EACH selected year', (await listedIn('9001')) && (await listedIn('9002')));
  check('NOT listed under an unselected year', !(await listedIn('9003')));
  const reYear = await send('PATCH', `/modules/${multi.body.module.id}`, acme, { academicYearIds: ['9002', '9003'] });
  check('update replaces the set', reYear.ok && JSON.stringify(reYear.body.module.academicYearIds) === '["9002","9003"]' && !(await listedIn('9001')) && (await listedIn('9003')));
  const legacy = await send('PATCH', `/modules/${multi.body.module.id}`, acme, { academicYearId: '9001' });
  check('legacy academicYearId still pins to exactly that one year', legacy.ok && JSON.stringify(legacy.body.module.academicYearIds) === '["9001"]' && !(await listedIn('9002')));
  const perm = await send('PATCH', `/modules/${multi.body.module.id}`, acme, { academicYearIds: [] });
  check('an empty set = permanent (listed under every year)', perm.ok && perm.body.module.academicYearId === null && perm.body.module.academicYearIds.length === 0 && (await listedIn('9003')));
  // Feedback #672: the modal's default "Every academic year" CREATES with academicYearIds: null.
  // The create schema drops blank fields, and dropping THIS null turned "every year" into
  // "omitted = active year" (acme has no active year, so only the schema shows the difference).
  const parsedNull = CreateModuleSchema.safeParse({ programId: '1', name: 'x', code: 'x', semester: 1, academicYearIds: null, unit: null });
  check('create schema keeps academicYearIds: null (permanent ≠ omitted)', parsedNull.success && parsedNull.data.academicYearIds === null && !('unit' in parsedNull.data && parsedNull.data.unit === null));
  const parsedOmitted = CreateModuleSchema.safeParse({ programId: '1', name: 'x', code: 'x', semester: 1 });
  check('create schema leaves an omitted year undefined (= active year)', parsedOmitted.success && parsedOmitted.data.academicYearIds === undefined);
  const permNew = await send('POST', '/modules', acme, { programId: acmeProg.id, name: 'Permanent UE', code: 'UE-PERM', semester: 1, academicYearIds: null });
  const permListed = async (y: string) => ((await send('GET', `/modules?academicYearId=${y}`, acme)).body.modules as any[]).some((m) => m.code === 'UE-PERM');
  check('create with academicYearIds: null = permanent (listed under any year)', permNew.ok && permNew.body.module.academicYearId === null && (await permListed('9001')) && (await permListed('9003')));

  // ==========================================================================
  banner('7. Authentication (AuthGuard on every /modules route)');
  check('GET /modules without token → 401', (await send('GET', '/modules')).status === 401);
  check('POST /modules without token → 401', (await send('POST', '/modules', undefined, { programId: acmeProg.id, name: 'x', code: 'x', semester: 1 })).status === 401);
  check('GET /modules/:id with forged token → 401', (await send('GET', `/modules/${ue.id}`, `${acme}TAMPER`)).status === 401);

  // ==========================================================================
  banner('8. Events emitted on the backbone');
  const gotCreated = await waitFor(() => events.some((e) => e.type === 'modules.module.created' && e.tenantId === 'acme'));
  check('module.created + updated + deleted all published', gotCreated && events.some((e) => e.type === 'modules.module.updated') && events.some((e) => e.type === 'modules.module.deleted'));

  // ==========================================================================
  banner('9. Soft delete (tombstone, counts exclude it)');
  const sdMod = (await send('POST', '/modules', acme, { programId: acmeProg.id, name: 'SoftDel UE', code: 'UE-SOFT', semester: 1 })).body.module;
  await send('POST', '/courses', acme, { name: 'Soft MC1', code: 'SMC1', credits: 3, moduleId: sdMod.id });
  await send('POST', '/courses', acme, { name: 'Soft MC2', code: 'SMC2', credits: 3, moduleId: sdMod.id });
  const sdBefore = (await send('GET', `/modules/${sdMod.id}`, acme)).body.module;
  check('courseCount counts both linked courses', sdBefore.courseCount === 2);
  const softMC1 = ((await send('GET', '/courses?moduleId=' + sdMod.id, acme)).body.courses as any[]).find((c) => c.code === 'SMC1');
  await send('DELETE', `/courses/${softMC1.id}`, acme);
  const sdAfter = (await send('GET', `/modules/${sdMod.id}`, acme)).body.module;
  check('courseCount excludes soft-deleted courses', sdAfter.courseCount === 1);
  await send('DELETE', `/modules/${sdMod.id}`, acme);
  check('getById after soft delete → 404', (await send('GET', `/modules/${sdMod.id}`, acme)).status === 404);
  const modCodes = ((await send('GET', '/modules', acme)).body.modules as any[]).map((m) => m.code);
  check('list excludes soft-deleted module', !modCodes.includes('UE-SOFT'));
  const sdRow = await db.tenantQueryForTenant<{ d: string | null }>('acme', 'SELECT deleted_at::text AS d FROM modules__module WHERE code = $1', ['UE-SOFT']);
  check('DB row kept with deleted_at set (soft, not hard)', sdRow[0]?.d != null);

  // ==========================================================================
  banner('Modules plugin — E2E');
  const allPass = Object.values(results).every(Boolean);
  for (const [k, v] of Object.entries(results)) console.log(`  ${v ? '✓' : '✗'} ${k}`);
  console.log(`\n${allPass ? '✅ MODULES E2E VERIFIED' : '❌ SOME CHECKS FAILED'}\n`);

  await app.close();
  process.exit(allPass ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
