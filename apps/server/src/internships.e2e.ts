import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { json } from 'express';
import {
  PlatformModule,
  loadDotenv,
  MigrationRunner,
  ProvisioningService,
  ControlPlaneRepo,
  PluginRuntime,
  Database,
  MockAiProvider,
} from '@eduscola/core';
import studentsPlugin from '@eduscola/plugin-students';
import teachersPlugin from '@eduscola/plugin-teachers';
import internshipsPlugin from '@eduscola/plugin-internships';
import programsPlugin from '@eduscola/plugin-programs';
import notificationsPlugin from '@eduscola/plugin-notifications';
import * as jwt from 'jsonwebtoken';
import { GatewayModule } from '../../gateway/src/gateway.module';

/* eslint-disable no-console */
/**
 * Internships (rebuilt 2026-11-30) end-to-end suite.
 *
 * Covers: the old module's tables are gone; types and the Tunisian preset (staff-only, never
 * overwrites); where a student stands and the path lock on THEIR request (staff file any type);
 * the 3-step request (agreement upload checked by content, supervisors, submit with what is
 * missing listed); the office's decisions (return with a reason, validate, PFE needs an academic
 * supervisor, complete needs the grade); the journal (student writes, the academic supervisor
 * comments, nobody else reads); the company supervisor's public link (view, confirm, one
 * evaluation); and who may read what.
 *
 * Runs on the shared `acme` tenant and touches only its own rows (`@stages.e2e` people, its
 * programmes, the preset types IT created), removed in `finally`.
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

/** First day of the month `ahead` months from now, and the last day `months` months later. */
function span(ahead: number, months: number): { startDate: string; endDate: string } {
  const now = new Date();
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + ahead, 1));
  const end = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + months, 0));
  return { startDate: start.toISOString().slice(0, 10), endDate: end.toISOString().slice(0, 10) };
}

const PRESET_CODES = ['lic-initiation', 'lic-perfectionnement', 'lic-pfe', 'ing-initiation', 'ing-technicien', 'ing-pfe'];
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n').toString('base64');

async function main(): Promise<void> {
  loadDotenv(process.cwd());
  process.env.MAIL_ENABLED = 'false';
  delete process.env.MAIL_HOST;
  // The companies directory asks the AI about close spellings: the offline mock, scripted in §12.
  process.env.ANTHROPIC_API_KEY = 'test-mock';
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error('AUTH_SECRET must be set to run the internships e2e');

  // The same body parsers as the gateway's main.ts (the deliverable route takes up to ~40 MB of base64).
  const app = await NestFactory.create(TestBackendModule, { logger: false, bodyParser: false });
  app.use(/^\/internships\/[^/]+\/files\/[^/]+$/, json({ limit: '42mb' }));
  app.use('/internships', json({ limit: '15mb' }));
  app.use(json({ limit: '5mb' }));
  const migrations = app.get(MigrationRunner);
  const repo = app.get(ControlPlaneRepo);
  const provisioning = app.get(ProvisioningService);
  const runtime = app.get(PluginRuntime);
  const db = app.get(Database);

  await migrations.runControlPlane();
  if (!(await repo.getTenant('acme'))) await provisioning.provisionTenant('acme', 'Acme Institute');
  const plugins = [studentsPlugin, teachersPlugin, internshipsPlugin, programsPlugin, notificationsPlugin];
  for (const p of plugins) await runtime.register(p);
  await repo.updateSubscription('acme', 'enterprise');
  for (const p of plugins) {
    await repo.grantEntitlement('acme', p.manifest.entitlement);
    await runtime.enableForTenant('acme', p.manifest.id);
  }

  const q = <T = any>(sql: string, params: unknown[] = []) => db.tenantQueryForTenant('acme', sql, params) as Promise<T[]>;
  const createdTypes: string[] = [];
  const programIds: string[] = [];
  const cleanup = async () => {
    const mine = (await q<{ id: string }>(`SELECT id::text AS id FROM students__student WHERE email LIKE '%@stages.e2e' OR email LIKE '%@stages-e2e.test'`)).map((r) => r.id);
    if (mine.length) {
      const stages = `SELECT id FROM internships__stage WHERE student_id = ANY($1::text[])`;
      await q(`DELETE FROM internships__journal_entry WHERE stage_id IN (${stages})`, [mine]);
      await q(`DELETE FROM internships__stage_file WHERE stage_id IN (${stages})`, [mine]);
      await q(`DELETE FROM internships__stage_log WHERE stage_id IN (${stages})`, [mine]);
      await q(`DELETE FROM internships__company_dir_stage WHERE stage_id IN (${stages})`, [mine]);
      await q(`DELETE FROM internships__stage WHERE student_id = ANY($1::text[])`, [mine]);
      await q(`DELETE FROM students__student WHERE id::text = ANY($1::text[])`, [mine]);
    }
    await q(`DELETE FROM teachers__teacher WHERE email LIKE '%@stages.e2e'`).catch(() => undefined);
    await q(`DELETE FROM notifications__notification WHERE user_email LIKE '%@stages-e2e.test'`).catch(() => undefined);
    for (const code of [...createdTypes, 'e2e-stage-free']) {
      await q(`DELETE FROM internships__stage_type t WHERE code = $1 AND NOT EXISTS (SELECT 1 FROM internships__stage s WHERE s.type_id = t.id)`, [code]);
    }
    for (const id of programIds) await q(`DELETE FROM programs__program WHERE id::text = $1`, [id]).catch(() => undefined);
    // Companies this run recorded (the tenant is shared: the ones that were there stay).
    if (companiesBefore) {
      await q(`DELETE FROM internships__company_dir c WHERE NOT (c.id::text = ANY($1::text[]))
                 AND NOT EXISTS (SELECT 1 FROM internships__company_dir_stage l WHERE l.company_id = c.id)`, [companiesBefore]);
    }
  };
  let companiesBefore: string[] | null = null;
  await cleanup();
  // A previous run that died may have left its companies: they are named like this run's.
  await q(`DELETE FROM internships__company_dir c WHERE (c.name_key LIKE 'vermeg%' OR c.name_key LIKE 'e2e dir %')
             AND NOT EXISTS (SELECT 1 FROM internships__company_dir_stage l WHERE l.company_id = c.id)`);
  companiesBefore = (await q<{ id: string }>(`SELECT id::text AS id FROM internships__company_dir`)).map((r) => r.id);
  const preexisting = new Set((await q<{ code: string }>(`SELECT code FROM internships__stage_type WHERE code = ANY($1::text[])`, [PRESET_CODES])).map((r) => r.code));

  const PORT = Number(process.env.E2E_INTERNSHIPS_PORT ?? 4126);
  await app.listen(PORT);
  const B = `http://localhost:${PORT}`;
  const send = async (method: string, path: string, tok?: string, body?: unknown, headers: Record<string, string> = {}) => {
    const r = await fetch(`${B}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: `Bearer ${tok}` } : {}), ...headers },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const ct = r.headers.get('content-type') ?? '';
    return { status: r.status, ok: r.ok, ct, body: (ct.includes('json') ? await r.json().catch(() => ({})) : {}) as any };
  };
  const tok = (userId: string, email: string, role: string) => jwt.sign({ userId, email, tenantId: 'acme', role }, secret, { algorithm: 'HS256', expiresIn: 3600 });
  const adminT = tok('st-admin', 'admin@acme.test', 'Admin');
  const plain = tok('st-plain', 'acme@e2e.test', '');
  const salmaT = tok('st-salma', 'salma@stages.e2e', 'Student');
  const amineT = tok('st-amine', 'amine@stages.e2e', 'Student');
  const nourT = tok('st-nour', 'nour@stages.e2e', 'Student');
  const supT = tok('st-sup', 'prof.sup@stages.e2e', 'Teacher');
  const otherT = tok('st-other', 'prof.other@stages.e2e', 'Teacher');

  try {
    banner('0. The old module is gone');
    const legacy = await q<{ n: string }>(`SELECT count(*) AS n FROM information_schema.tables WHERE table_schema = 't_acme' AND table_name = ANY($1::text[])`,
      [['internships__internship', 'internships__offer', 'internships__company', 'internships__role_grant', 'internships__pv', 'internships__type']]);
    check('the old internships tables are dropped', Number(legacy[0]?.n) === 0);
    const role = await q<{ n: string }>(`SELECT count(*) AS n FROM control_plane.roles WHERE name = 'Company supervisor'`).catch(() => [{ n: '0' }]);
    check('the Company supervisor role is gone', Number(role[0]?.n) === 0);

    banner('1. Types and the Tunisian preset');
    check('a student cannot apply a preset → 403', (await send('POST', '/internships/types/preset', salmaT, { preset: 'tn-university' })).status === 403);
    check('unknown preset → 400', (await send('POST', '/internships/types/preset', adminT, { preset: 'nowhere' })).status === 400);
    const applied = await send('POST', '/internships/types/preset', adminT, { preset: 'tn-university' });
    createdTypes.push(...((applied.body.created ?? []) as string[]));
    check('the preset creates the missing types and skips existing ones',
      applied.ok && createdTypes.length + (applied.body.skipped?.length ?? 0) === 6 && createdTypes.every((c) => !preexisting.has(c)));
    const again = await send('POST', '/internships/types/preset', adminT, { preset: 'tn-university' });
    check('applying it again creates nothing', again.ok && again.body.created.length === 0 && again.body.skipped.length === 6);
    const types = (await send('GET', '/internships/types?all=1', adminT)).body.types as any[];
    const byCode = (c: string) => types.find((t) => t.code === c);
    const id = (c: string) => String(byCode(c)?.id ?? '');
    if (!preexisting.has('lic-pfe')) {
      const p = byCode('lic-pfe');
      check('Licence PFE: year 3, S2, 4 months, academic supervisor and defence',
        p?.cycle === 'Licence' && p.studyYear === 3 && p.period === 's2' && p.minMonths === 4 && p.maxMonths === 4 && p.requiresAcademic === true && p.hasDefence === true);
    }
    if (!preexisting.has('ing-technicien')) check('Ingénieur year 2: « 1 mois min », no maximum', byCode('ing-technicien')?.minMonths === 1 && byCode('ing-technicien')?.maxMonths === null);
    const free = await send('POST', '/internships/types', adminT, { code: 'e2e-stage-free', label: 'E2E free type', period: 'year' });
    check('a type off the path is created', free.ok && free.body.type.studyYear === null);
    check('min > max → 400', (await send('PATCH', `/internships/types/${free.body.type.id}`, adminT, { minMonths: 5, maxMonths: 2 })).status === 400);
    check('a student cannot create a type → 403', (await send('POST', '/internships/types', salmaT, { code: 'e2e-x', label: 'X' })).status === 403);
    check('a student lists the open types only (all=1 ignored)', (await send('GET', '/internships/types?all=1', salmaT)).body.types?.every((t: any) => t.active));

    banner('2. Where a student stands');
    const lic = (await send('POST', '/programs', adminT, { name: 'E2E Licence Stages', code: 'E2E-ST-LIC', durationYears: 3, level: 'Licence' })).body.program;
    programIds.push(String(lic?.id));
    await send('POST', '/students', plain, { gender: 'F', name: 'Salma Licence', email: 'salma@stages.e2e', programId: String(lic.id), year: 'L3' });
    await send('POST', '/students', plain, { gender: 'F', name: 'Amine Licence', email: 'amine@stages.e2e', programId: String(lic.id), year: 'L1' });
    await send('POST', '/students', plain, { gender: 'F', name: 'Nour Sans Niveau', email: 'nour@stages.e2e', year: '2024-2025' });
    const supTeacher = (await send('POST', '/teachers', adminT, { name: 'Prof Encadrant', email: 'prof.sup@stages.e2e' })).body.teacher;
    await send('POST', '/teachers', adminT, { name: 'Prof Autre', email: 'prof.other@stages.e2e' });
    const salmaId = (await q<{ id: string }>(`SELECT id::text AS id FROM students__student WHERE email = 'salma@stages.e2e'`))[0]?.id;
    const me = await send('GET', '/internships/me', salmaT);
    check('/me: Licence, year 3, with the open types', me.ok && me.body.standing?.cycle === 'Licence' && me.body.standing?.studyYear === 3 && Array.isArray(me.body.types));
    const picker = await send('GET', '/internships/teachers', salmaT);
    check('a student lists the teachers for the picker: id and name only', picker.ok && picker.body.teachers.some((x: any) => x.name === 'Prof Encadrant') && picker.body.teachers.every((x: any) => Object.keys(x).sort().join() === 'id,name'));
    check('/me is a student route → staff 403', (await send('GET', '/internships/me', adminT)).status === 403);

    banner('3. The path lock applies to the student’s own request');
    const pfeSpan = span(2, 4);
    const early = await send('POST', '/internships', amineT, { typeId: id('lic-pfe'), company: 'Vermeg', subject: 'PFE', ...pfeSpan });
    check('a year-1 student requesting the year-3 PFE → 400 "opens in year 3"', early.status === 400 && /opens in year 3/.test(String(early.body.message)));
    const cyc = await send('POST', '/internships', salmaT, { typeId: id('ing-pfe'), company: 'Vermeg', subject: 'PFE', ...pfeSpan });
    check('a Licence student requesting an Ingénieur type → 400 (cycle)', cyc.status === 400 && /cycle/.test(String(cyc.body.message)));
    const unknown = await send('POST', '/internships', nourT, { typeId: id('lic-initiation'), company: 'Poulina', subject: 'Initiation', ...span(2, 1) });
    check('a student whose year is unknown is not blocked', unknown.ok && unknown.body.stage?.status === 'draft');
    check('a teacher cannot file an internship → 403', (await send('POST', '/internships', supT, { typeId: id('lic-pfe'), company: 'X', subject: 'Y', ...pfeSpan })).status === 403);

    banner('4. The 3-step request');
    const created = await send('POST', '/internships', salmaT, { typeId: id('lic-pfe'), company: 'Vermeg', companyCity: 'Tunis', subject: 'Plateforme de suivi', ...pfeSpan, studentId: '999999' });
    const sid = String(created.body.stage?.id ?? '');
    check('step 1: the draft is created for HER (studentId in the body ignored)', created.ok && created.body.stage?.status === 'draft' && created.body.stage?.studentId === salmaId);
    check('a second live request of the same type → 409', (await send('POST', '/internships', salmaT, { typeId: id('lic-pfe'), company: 'B', subject: 'B', ...pfeSpan })).status === 409);
    const early2 = await send('POST', `/internships/${sid}/actions`, salmaT, { action: 'submit' });
    check('submit without agreement and supervisor → 400 listing what is missing',
      early2.status === 400 && /agreement/.test(String(early2.body.message)) && /company supervisor/.test(String(early2.body.message)));
    const html = await send('POST', `/internships/${sid}/agreement`, salmaT, { filename: 'convention.pdf', base64: Buffer.from('<html><script>x</script></html>').toString('base64') });
    check('an agreement that is not a PDF/Word/image (by content) → 400', html.status === 400);
    const up = await send('POST', `/internships/${sid}/agreement`, salmaT, { filename: 'convention.pdf', base64: PDF });
    check('step 1: the agreement is uploaded', up.ok && up.body.stage?.agreement?.filename === 'convention.pdf');
    check('another student cannot upload on it → 404', (await send('POST', `/internships/${sid}/agreement`, amineT, { filename: 'c.pdf', base64: PDF })).status === 404);
    check('a bad supervisor e-mail → 400', (await send('PUT', `/internships/${sid}/supervisors`, salmaT, { companySupervisor: { name: 'Mme Ben Ali', email: 'nope' } })).status === 400);
    check('an academic supervisor who is not a teacher → 400',
      (await send('PUT', `/internships/${sid}/supervisors`, salmaT, { companySupervisor: { name: 'Mme Ben Ali', email: 'rh@vermeg.example' }, academicTeacherId: '99999999' })).status === 400);
    const sup = await send('PUT', `/internships/${sid}/supervisors`, salmaT, { companySupervisor: { name: 'Mme Ben Ali', email: 'rh@vermeg.example', phone: '+216 71 000 000' } });
    check('step 2: the company supervisor is set', sup.ok && sup.body.stage?.companySupervisor?.email === 'rh@vermeg.example');
    const sub = await send('POST', `/internships/${sid}/actions`, salmaT, { action: 'submit' });
    check('step 3: submitted', sub.ok && sub.body.stage?.status === 'submitted' && !!sub.body.stage?.submittedAt);
    check('she can no longer edit it → 400', (await send('PATCH', `/internships/${sid}`, salmaT, { subject: 'Autre' })).status === 400);

    banner('5. The office decides');
    check('a student cannot validate → 403', (await send('POST', `/internships/${sid}/actions`, salmaT, { action: 'validate' })).status === 403);
    check('the office cannot submit for her → 403', (await send('POST', `/internships/${sid}/actions`, adminT, { action: 'submit' })).status === 403);
    check('return without a reason → 400', (await send('POST', `/internships/${sid}/actions`, adminT, { action: 'return' })).status === 400);
    const ret = await send('POST', `/internships/${sid}/actions`, adminT, { action: 'return', reason: 'Précisez le sujet' });
    check('returned with the reason the student reads', ret.ok && ret.body.stage?.status === 'returned' && ret.body.stage?.staffNote === 'Précisez le sujet');
    check('she edits her returned request', (await send('PATCH', `/internships/${sid}`, salmaT, { subject: 'Plateforme de suivi des stages' })).ok);
    const tooLong = await send('PATCH', `/internships/${sid}`, salmaT, { ...span(2, 7) });
    check('a period longer than the type allows is stored …', tooLong.ok);
    const badSubmit = await send('POST', `/internships/${sid}/actions`, salmaT, { action: 'submit' });
    check('… but refused on submit (at most 4 months)', badSubmit.status === 400 && /at most 4 month/.test(String(badSubmit.body.message)));
    await send('PATCH', `/internships/${sid}`, salmaT, { ...pfeSpan });
    check('resubmitted', (await send('POST', `/internships/${sid}/actions`, salmaT, { action: 'submit' })).body.stage?.status === 'submitted');
    const noAcad = await send('POST', `/internships/${sid}/actions`, adminT, { action: 'validate' });
    check('a PFE cannot be validated without an academic supervisor', noAcad.status === 400 && /academic supervisor/.test(String(noAcad.body.message)));
    const assign = await send('PUT', `/internships/${sid}/supervisors`, adminT, { companySupervisor: { name: 'Mme Ben Ali', email: 'rh@vermeg.example' }, academicTeacherId: String(supTeacher?.id) });
    check('the office assigns the academic supervisor', assign.ok && assign.body.stage?.academicTeacherName === 'Prof Encadrant');
    const val = await send('POST', `/internships/${sid}/actions`, adminT, { action: 'validate' });
    check('validated', val.ok && val.body.stage?.status === 'validated');
    const log = await send('GET', `/internships/${sid}/log`, salmaT);
    check('the student sees the history without the staff names', log.ok && log.body.log.length >= 5 && log.body.log.every((e: any) => e.actorName === null));
    const stats = await send('GET', '/internships/stats', adminT);
    check('stats (staff)', stats.ok && stats.body.byStatus?.validated >= 1);
    check('stats are staff-only → 403 for a student', (await send('GET', '/internships/stats', salmaT)).status === 403);

    banner('6. Who reads what');
    check('the owner reads it', (await send('GET', `/internships/${sid}`, salmaT)).ok);
    check('another student → 404', (await send('GET', `/internships/${sid}`, amineT)).status === 404);
    check('the academic supervisor reads it', (await send('GET', `/internships/${sid}`, supT)).ok);
    check('another teacher → 404', (await send('GET', `/internships/${sid}`, otherT)).status === 404);
    const supList = await send('GET', '/internships', supT);
    check('the supervisor’s list holds it', supList.ok && supList.body.stages.some((s: any) => s.id === sid));
    check('another teacher’s list does not', !(await send('GET', '/internships', otherT)).body.stages?.some((s: any) => s.id === sid));
    const own = await send('GET', '/internships', salmaT);
    check('the student’s list holds only hers', own.ok && own.body.stages.every((s: any) => s.studentId === salmaId));
    const dl = await send('GET', `/internships/${sid}/agreement`, supT);
    check('the supervisor downloads the agreement as a PDF', dl.ok && dl.ct.includes('application/pdf'));
    check('another student cannot download it → 404', (await send('GET', `/internships/${sid}/agreement`, amineT)).status === 404);

    banner('7. The journal');
    const week = pfeSpan.startDate;
    const e1 = await send('POST', `/internships/${sid}/journal`, salmaT, { weekStart: week, body: 'Découverte de l’équipe et du sujet.' });
    check('the student writes an entry', e1.ok && e1.body.entries?.length === 1);
    check('the same week twice → 409', (await send('POST', `/internships/${sid}/journal`, salmaT, { weekStart: week, body: 'Doublon' })).status === 409);
    check('the supervisor cannot write the student’s journal → 403', (await send('POST', `/internships/${sid}/journal`, supT, { weekStart: '2030-01-07', body: 'x' })).status === 403);
    const entryId = String(e1.body.entries?.[0]?.id);
    const note = await send('POST', `/internships/${sid}/journal/${entryId}/notes`, supT, { body: 'Bon début, détaillez les tâches.' });
    check('the academic supervisor comments', note.ok && note.body.entries?.[0]?.notes?.length === 1);
    check('the student cannot comment → 403', (await send('POST', `/internships/${sid}/journal/${entryId}/notes`, salmaT, { body: 'x' })).status === 403);
    check('another teacher cannot read the journal → 404', (await send('GET', `/internships/${sid}/journal`, otherT)).status === 404);

    banner('7b. The final documents (report, defence slides)');
    check('a draft takes no report yet → 400', (await send('POST', `/internships/${unknown.body.stage?.id}/files/report`, nourT, { filename: 'rapport.pdf', base64: PDF })).status === 400);
    check('an unknown file kind → 404', (await send('POST', `/internships/${sid}/files/agreement`, salmaT, { filename: 'c.pdf', base64: PDF })).status === 404);
    check('a report that is not a PDF/Word (by content) → 400',
      (await send('POST', `/internships/${sid}/files/report`, salmaT, { filename: 'rapport.pdf', base64: Buffer.from('<html></html>').toString('base64') })).status === 400);
    const padded = (mb: number) => Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(mb * 1024 * 1024, 0x20), Buffer.from('\n%%EOF\n')]).toString('base64');
    check('a 31 MB report is refused with a clear 400 (limit 30 MB)', (await send('POST', `/internships/${sid}/files/report`, salmaT, { filename: 'gros.pdf', base64: padded(31) })).status === 400);
    check('a 12 MB report passes (more than the general body limit)', (await send('POST', `/internships/${sid}/files/report`, salmaT, { filename: 'rapport.pdf', base64: padded(12) })).ok);
    const rep = await send('POST', `/internships/${sid}/files/report`, salmaT, { filename: 'rapport.pdf', base64: PDF });
    check('the student hands in her report', rep.ok && rep.body.stage?.report?.filename === 'rapport.pdf' && rep.body.stage?.agreement?.filename === 'convention.pdf');
    const slides = await send('POST', `/internships/${sid}/files/slides`, salmaT, { filename: 'soutenance.pdf', base64: PDF });
    check('… and her defence slides', slides.ok && slides.body.stage?.slides?.filename === 'soutenance.pdf');
    check('another student cannot hand one in on it → 404', (await send('POST', `/internships/${sid}/files/report`, amineT, { filename: 'r.pdf', base64: PDF })).status === 404);
    const repDl = await send('GET', `/internships/${sid}/files/report`, supT);
    check('the academic supervisor downloads the report', repDl.ok && repDl.ct.includes('application/pdf'));
    check('another teacher cannot → 404', (await send('GET', `/internships/${sid}/files/report`, otherT)).status === 404);

    banner('8. Defence, grade, completion');
    const noGrade = await send('POST', `/internships/${sid}/actions`, adminT, { action: 'complete' });
    check('a PFE cannot be completed without the final grade', noGrade.status === 400 && /final grade/.test(String(noGrade.body.message)));
    check('the defence is staff-only → 403 for the supervisor', (await send('PUT', `/internships/${sid}/defence`, supT, { finalGrade: 15 })).status === 403);
    check('a grade above 20 → 400', (await send('PUT', `/internships/${sid}/defence`, adminT, { finalGrade: 21 })).status === 400);
    const def = await send('PUT', `/internships/${sid}/defence`, adminT, { defenceDate: `${pfeSpan.endDate}T10:00`, defenceRoom: 'Salle B2', juryTeacherIds: [String(supTeacher?.id)], finalGrade: 16.5, gradeComment: 'Très bon travail' });
    check('defence, jury and grade are set', def.ok && def.body.stage?.finalGrade === 16.5 && def.body.stage?.defenceRoom === 'Salle B2' && def.body.stage?.juryNames?.[0] === 'Prof Encadrant');
    check('a type without defence refuses it → 400', (await send('PUT', `/internships/${unknown.body.stage?.id}/defence`, adminT, { finalGrade: 12 })).status === 400);

    banner('9. The company supervisor’s link (public)');
    const notYet = await send('POST', `/internships/${unknown.body.stage?.id}/company-link`, adminT);
    check('no link before validation → 400', notYet.status === 400);
    const link = await send('POST', `/internships/${sid}/company-link`, adminT);
    const token = String(link.body.url ?? '').split('/stage/entreprise/')[1] ?? '';
    check('the office sends the link (mail off → the URL is returned)', link.ok && link.body.sent === false && token.length > 20);
    check('a student cannot send it → 403', (await send('POST', `/internships/${sid}/company-link`, salmaT)).status === 403);
    const pub = { 'X-Tenant-Code': 'acme' };
    const view = await send('GET', `/internships/company/${token}`, undefined, undefined, pub);
    check('the supervisor opens the link without an account', view.ok && view.body.view?.company === 'Vermeg' && view.body.view?.studentName === 'Salma Licence' && view.body.view?.canEvaluate === true);
    check('it carries no student contact or record', view.ok && !('studentId' in view.body.view) && !JSON.stringify(view.body).includes('salma@stages.e2e'));
    check('a wrong token → 400', (await send('GET', `/internships/company/${'x'.repeat(43)}`, undefined, undefined, pub)).status === 400);
    check('confirm', (await send('POST', `/internships/company/${token}/confirm`, undefined, {}, pub)).ok);
    check('an evaluation out of range → 400', (await send('POST', `/internships/company/${token}/evaluate`, undefined, { grade: 25, comment: 'x' }, pub)).status === 400);
    check('the evaluation is sent', (await send('POST', `/internships/company/${token}/evaluate`, undefined, { grade: 17, comment: 'Stagiaire sérieuse.' }, pub)).ok);
    check('a second evaluation → 409', (await send('POST', `/internships/company/${token}/evaluate`, undefined, { grade: 3, comment: 'x' }, pub)).status === 409);
    const after = (await send('GET', `/internships/${sid}`, adminT)).body.stage;
    check('the office sees the confirmation and the company grade', !!after?.companyConfirmedAt && after?.companyGrade === 17);
    const fresh = await send('POST', `/internships/${sid}/company-link`, adminT);
    check('a new link replaces the old one', fresh.ok && (await send('GET', `/internships/company/${token}`, undefined, undefined, pub)).status === 400);

    const done = await send('POST', `/internships/${sid}/actions`, adminT, { action: 'complete' });
    check('completed', done.ok && done.body.stage?.status === 'completed');
    check('the journal closes with the internship → 400', (await send('POST', `/internships/${sid}/journal`, salmaT, { weekStart: '2030-01-07', body: 'x' })).status === 400);
    check('the report is read-only once completed → 400', (await send('POST', `/internships/${sid}/files/report`, salmaT, { filename: 'rapport.pdf', base64: PDF })).status === 400);

    banner('10. Withdraw and configuration safety');
    check('the student withdraws her draft', (await send('POST', `/internships/${unknown.body.stage?.id}/actions`, nourT, { action: 'withdraw' })).body.stage?.status === 'cancelled');
    check('a used type cannot be deleted → 409', (await send('DELETE', `/internships/types/${id('lic-pfe')}`, adminT)).status === 409);
    check('an unused type can', (await send('DELETE', `/internships/types/${free.body.type.id}`, adminT)).ok);
    const office = await send('POST', '/internships', adminT, { studentId: salmaId, typeId: id('lic-initiation'), company: 'Office Co', subject: 'Rattrapage', ...span(3, 1) });
    check('the office may file any type for a student (no path lock for staff)', office.ok && office.body.stage?.status === 'draft');

    banner('11. The office notifies chosen students (in-app + e-mail)');
    await send('POST', '/students', plain, { gender: 'F', name: 'Annonce Un', email: 'annonce.un@stages-e2e.test', year: 'L3' });
    await send('POST', '/students', plain, { gender: 'F', name: 'Annonce Deux', email: 'annonce.deux@stages-e2e.test', year: 'L3' });
    await send('POST', '/students', plain, { gender: 'F', name: 'Annonce Trois', email: 'annonce.trois@stages-e2e.test', year: 'L3' });
    const annIds = await q<{ id: string; email: string }>(`SELECT id::text AS id, email FROM students__student WHERE email IN ('annonce.un@stages-e2e.test','annonce.deux@stages-e2e.test')`);
    const ann = { studentIds: [...annIds.map((r) => r.id), salmaId, '999999999'], title: 'Réunion stages PFE', message: 'Réunion d’information jeudi à 10h, amphi A.' };
    const sent = await send('POST', '/internships/announce', adminT, ann);
    check('the office notifies the chosen students (unknown id and unusable e-mail counted, not notified)',
      sent.ok && sent.body.notified === 2 && sent.body.emailing === 2 && sent.body.withoutEmail === 1 && sent.body.unknown === 1);
    const inbox = await q<{ user_email: string; kind: string; link: string }>(
      `SELECT user_email, kind, link FROM notifications__notification WHERE user_email LIKE '%@stages-e2e.test' AND title = $1`, [ann.title]);
    check('each chosen student gets one in-app notification linking to Internships, the others none',
      inbox.length === 2 && inbox.every((n) => n.kind === 'internship.update' && n.link === '/dashboard/internships') && !inbox.some((n) => n.user_email.startsWith('annonce.trois')));
    check('a student cannot notify → 403', (await send('POST', '/internships/announce', salmaT, ann)).status === 403);
    check('a teacher cannot notify → 403', (await send('POST', '/internships/announce', supT, ann)).status === 403);
    check('no student chosen → 400', (await send('POST', '/internships/announce', adminT, { ...ann, studentIds: [] })).status === 400);
    check('a multi-line title (e-mail subject) → 400', (await send('POST', '/internships/announce', adminT, { ...ann, title: 'a\nBcc: x@y.z' })).status === 400);

    banner('12. The companies directory (feedback #718)');
    const dir = async () => (await send('GET', '/internships/companies', adminT)).body.companies as any[];
    const named = async (name: string) => (await dir()).find((c) => c.name === name);
    let d0 = await dir();
    const vermeg = d0.find((c) => c.name === 'Vermeg');
    check('a company a student named in a request she SENT is in the directory, with her city and supervisor',
      !!vermeg && vermeg.city === 'Tunis' && vermeg.stageCount === 1 && vermeg.contactCount === 1 && vermeg.reviewed === false);
    check('a company named only in a draft is not', !d0.some((c) => ['Office Co', 'B', 'X'].includes(c.name)));
    check('the directory is the office’s: a student → 403, a teacher → 403',
      (await send('GET', '/internships/companies', salmaT)).status === 403 && (await send('GET', '/internships/companies', supT)).status === 403
      && (await send('GET', `/internships/companies/${vermeg?.id}`, salmaT)).status === 403
      && (await send('PATCH', `/internships/companies/${vermeg?.id}`, salmaT, { sector: 'x' })).status === 403
      && (await send('POST', `/internships/companies/${vermeg?.id}/merge`, supT, { intoId: '1' })).status === 403);

    // The office files and validates one internship per case (no path lock for staff).
    const prompts: string[] = [];
    let answer: (names: Array<{ id: string; name: string }>) => string = () => 'none';
    MockAiProvider.setExtractHandler((req) => {
      prompts.push(req.prompt);
      return { companyId: answer(JSON.parse(req.prompt).directory) };
    });
    const fileAt = async (company: string, email: string, city?: string) => {
      const made = await send('POST', '/internships', adminT, { studentId: salmaId, typeId: id('lic-initiation'), company, companyCity: city, subject: 'Annuaire', ...span(3, 1) });
      const stageId = String(made.body.stage?.id ?? '');
      await send('POST', `/internships/${stageId}/agreement`, adminT, { filename: 'convention.pdf', base64: PDF });
      await send('PUT', `/internships/${stageId}/supervisors`, adminT, { companySupervisor: { name: `Tuteur ${email}`, email, phone: '+216 71 111 222', jobTitle: 'RH' } });
      const v = await send('POST', `/internships/${stageId}/actions`, adminT, { action: 'validate' });
      return v.body.stage?.status === 'validated' ? stageId : '';
    };

    const sameId = await fileAt('VERMEG S.A.', 'second@vermeg.example');
    d0 = await dir();
    check('the same company written with another case and its legal form is not added twice, and gains the new supervisor',
      !!sameId && d0.filter((c) => /vermeg/i.test(c.name)).length === 1 && d0.find((c) => c.name === 'Vermeg')?.stageCount === 2 && d0.find((c) => c.name === 'Vermeg')?.contactCount === 2);
    check('… without asking the AI', prompts.length === 0);

    answer = (list) => list.find((c) => c.name === 'Vermeg')?.id ?? 'none';
    const aiId = await fileAt('Vermeg Tunisie', 'rh@vermeg.example');
    const afterAi = await named('Vermeg');
    check('another spelling the AI recognises joins the existing company', !!aiId && afterAi?.stageCount === 3 && !(await named('Vermeg Tunisie')) && afterAi?.otherNames.includes('Vermeg Tunisie'));
    check('a supervisor already known for the company is not listed twice', afterAi?.contactCount === 2);
    check('the AI was given company names and cities only (no student, no supervisor, no e-mail)',
      prompts.length === 1 && !/@|Tuteur|Salma|Ben Ali|216/.test(prompts[0]) && /Vermeg Tunisie/.test(prompts[0]) && /"city":"Tunis"/.test(prompts[0]));
    const detail = await send('GET', `/internships/companies/${vermeg?.id}`, adminT);
    check('the company shows its internships and how each was matched, and its supervisors',
      detail.ok && detail.body.company.stages.length === 3 && detail.body.company.stages.find((x: any) => x.id === aiId)?.companyMatch === 'ai'
      && detail.body.company.stages.find((x: any) => x.id === sameId)?.companyMatch === 'exact'
      && detail.body.company.contacts.some((c: any) => c.email === 'second@vermeg.example' && c.phone === '+216 71 111 222' && c.jobTitle === 'RH'));
    await fileAt('vermeg tunisie', 'third@vermeg.example');
    check('a spelling the AI recognised once is matched without it the next time', prompts.length === 1 && (await named('Vermeg'))?.stageCount === 4);

    answer = () => 'none';
    await fileAt('Vermeg Systems', 'rh@vermeg-systems.example', 'Sfax');
    check('when the AI says it is another company, a new one is created', prompts.length === 2 && (await named('Vermeg Systems'))?.stageCount === 1 && (await named('Vermeg'))?.stageCount === 4);
    answer = () => '999999999';
    await fileAt('Vermeg Labs', 'rh@vermeg-labs.example');
    check('an id the AI was not offered counts as "none"', prompts.length === 3 && (await named('Vermeg Labs'))?.stageCount === 1);
    const farId = await fileAt('E2E Dir Sofrecom', 'rh@sofrecom.example');
    check('a name close to no known company is added without asking the AI', prompts.length === 3 && (await named('E2E Dir Sofrecom'))?.stageCount === 1);
    MockAiProvider.setExtractHandler(null);
    await fileAt('Vermeg Group', 'rh@vermeg-group.example');
    check('the AI failing never blocks a request: the company is simply added', (await named('Vermeg Group'))?.stageCount === 1);

    check('the office corrects the internship’s company: it moves, and the unused unchecked record goes',
      (await send('PATCH', `/internships/${farId}`, adminT, { company: 'E2E Dir Telnet' })).ok && (await named('E2E Dir Telnet'))?.stageCount === 1 && !(await named('E2E Dir Sofrecom')));

    const upd = await send('PATCH', `/internships/companies/${vermeg?.id}`, adminT, { sector: 'Fintech', website: 'vermeg.example', notes: '' });
    check('the office completes a company; saving marks it checked', upd.ok && upd.body.company.sector === 'Fintech' && upd.body.company.reviewed === true && upd.body.company.city === 'Tunis' && upd.body.company.notes === null);
    check('renaming it to another company’s name → 409', (await send('PATCH', `/internships/companies/${vermeg?.id}`, adminT, { name: 'Vermeg Systems' })).status === 409);
    check('a bad e-mail → 400', (await send('PATCH', `/internships/companies/${vermeg?.id}`, adminT, { email: 'nope' })).status === 400);

    const systems = await named('Vermeg Systems');
    const merged = await send('POST', `/internships/companies/${systems?.id}/merge`, adminT, { intoId: vermeg?.id });
    check('merge: the internships, supervisors and missing facts move, the duplicate disappears',
      merged.ok && merged.body.company.stageCount === 5 && merged.body.company.contactCount === 4 && merged.body.company.city === 'Tunis' && !(await named('Vermeg Systems')));
    check('merging a company into itself → 400', (await send('POST', `/internships/companies/${vermeg?.id}/merge`, adminT, { intoId: vermeg?.id })).status === 400);
    await fileAt('Vermeg Systems', 'bis@vermeg-systems.example');
    check('after a merge, the merged spelling lands on the kept company', (await named('Vermeg'))?.stageCount === 6 && !(await named('Vermeg Systems')));

    const apart = await send('POST', `/internships/companies/${vermeg?.id}/detach`, adminT, { stageId: aiId });
    const tunisie = await named('Vermeg Tunisie');
    check('set apart: the internship (and the others written that way) get a company of their own name',
      apart.ok && apart.body.company.name === 'Vermeg Tunisie' && tunisie?.stageCount === 2 && tunisie?.reviewed === true && (await named('Vermeg'))?.stageCount === 4);
    await fileAt('Vermeg Tunisie', 'again@vermeg.example');
    check('… and that spelling no longer points to the first company', (await named('Vermeg Tunisie'))?.stageCount === 3 && (await named('Vermeg'))?.stageCount === 4);
    check('an internship that names the company exactly cannot be set apart → 400', (await send('POST', `/internships/companies/${vermeg?.id}/detach`, adminT, { stageId: sid })).status === 400);
    check('a company named by internships cannot be deleted → 400', (await send('DELETE', `/internships/companies/${vermeg?.id}`, adminT)).status === 400);
    check('an unknown company → 404', (await send('GET', '/internships/companies/999999999', adminT)).status === 404);
  } finally {
    MockAiProvider.setExtractHandler(null);
    await cleanup();
  }

  banner('Internships — E2E');
  const failed = Object.entries(results).filter(([, ok]) => !ok).map(([k]) => k);
  const allPass = failed.length === 0;
  console.log(allPass ? `\nALL ${Object.keys(results).length} CHECKS PASSED ✅` : `\nSOME CHECKS FAILED ❌ (${failed.length})\n - ${failed.join('\n - ')}`);
  await app.close();
  process.exit(allPass ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
