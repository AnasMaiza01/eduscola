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
import studentsPlugin from '@eduscola/plugin-students';
import teachersPlugin from '@eduscola/plugin-teachers';
import internshipsPlugin from '@eduscola/plugin-internships';
import documentsPlugin from '@eduscola/plugin-documents';
import programsPlugin from '@eduscola/plugin-programs';
import { PDFDocument } from 'pdf-lib';
import * as jwt from 'jsonwebtoken';
import { GatewayModule } from '../../gateway/src/gateway.module';

/* eslint-disable no-console */
/**
 * Internships end-to-end suite (iteam-parity Phase 16).
 *
 * CRUD + bus validation of the REQUIRED studentId ref + optional teacher ref +
 * name resolution + report submission + evaluation (grade/20 + validated →
 * status completed) + getByStudent/getByTeacher + portal self-views + stats +
 * tenant isolation + auth + events.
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
  if (!secret) throw new Error('AUTH_SECRET must be set to run the internships e2e');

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
  const plugins = [studentsPlugin, teachersPlugin, internshipsPlugin, documentsPlugin, programsPlugin];
  for (const p of plugins) await runtime.register(p);
  for (const t of ['acme', 'globex']) await repo.updateSubscription(t, 'enterprise');
  for (const t of ['acme', 'globex']) {
    for (const p of plugins) {
      await repo.grantEntitlement(t, p.manifest.entitlement);
      await runtime.enableForTenant(t, p.manifest.id);
    }
    for (const tbl of ['documents__generated_template', 'internships__external_token', 'internships__logbook_entry', 'internships__document', 'internships__application', 'internships__internship', 'internships__offer', 'internships__company', 'students__student', 'teachers__teacher', 'programs__program']) {
      await db.tenantQueryForTenant(t, `DELETE FROM ${tbl}`);
    }
  }
  // Portal self-views are enterprise features — already unlocked by the tier upgrade above.

  // This suite covers a school WITHOUT internship types (the legacy, type-less path): a school that
  // has active types requires one on every file (QA L6). The types active now are switched off for
  // the run and switched back on at the end, whatever happens.
  const parkedTypes: Array<{ tenant: string; ids: string[] }> = [];
  for (const t of ['acme', 'globex']) {
    const rows = await db.tenantQueryForTenant<{ id: string }>(t, 'UPDATE internships__type SET is_active = false WHERE is_active RETURNING id::text AS id');
    parkedTypes.push({ tenant: t, ids: rows.map((r) => r.id) });
  }
  restoreTypes = async () => {
    for (const { tenant, ids } of parkedTypes) {
      if (ids.length) await db.tenantQueryForTenant(tenant, 'UPDATE internships__type SET is_active = true WHERE id = ANY($1::bigint[])', [ids]);
    }
  };

  const events: EventEnvelope[] = [];
  for (const type of [
    'internships.internship.created',
    'internships.internship.evaluated',
    'internships.report.submitted',
    'internships.magic-link.created',
  ]) {
    await bus.subscribe(eventSubscriptionSubject(type, 1), async (env) => {
      events.push(env);
    });
  }

  const token = (tenantId: string, email = `${tenantId}@e2e.test`) =>
    jwt.sign({ userId: `e2e-${email}`, email, tenantId }, secret, { algorithm: 'HS256', expiresIn: 3600 });
  const acme = token('acme');
  const globex = token('globex');

  const PORT = Number(process.env.E2E_INTERNSHIPS_PORT ?? 4123);
  await app.listen(PORT);
  const B = `http://localhost:${PORT}`;
  const send = async (method: string, path: string, tok?: string, body?: unknown, extraHeaders: Record<string, string> = {}) => {
    const r = await fetch(`${B}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: `Bearer ${tok}` } : {}), ...extraHeaders },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    return { status: r.status, ok: r.ok, body: (await r.json().catch(() => ({}))) as any };
  };
  const sendPdf = async (path: string, tok: string) => {
    const r = await fetch(`${B}${path}`, { headers: { Authorization: `Bearer ${tok}` } });
    const buf = Buffer.from(await r.arrayBuffer());
    return { status: r.status, type: r.headers.get('content-type'), source: r.headers.get('x-document-source'), buf };
  };
  const adminToken = jwt.sign({ userId: 'e2e-admin', email: 'admin@acme.test', tenantId: 'acme', role: 'Admin' }, secret, { algorithm: 'HS256', expiresIn: 3600 });
  const studentToken = jwt.sign({ userId: 'e2e-ada', email: 'ada@acme.test', tenantId: 'acme', role: 'Student' }, secret, { algorithm: 'HS256', expiresIn: 3600 });

  // The lifecycle below uses short stages on fixed 2026 dates: the school widens its period bounds
  // and its date window for the run. Section 1b restores the default (4-6 months) to test the rule itself.
  const WIDE_DATES = { maxPastDays: 3650, futureAcademicYears: 5 };
  await send('PUT', '/internships/settings', acme, { durationMonths: { min: 0, max: 36 }, dates: WIDE_DATES });
  await send('PUT', '/internships/settings', globex, { durationMonths: { min: 0, max: 36 }, dates: WIDE_DATES });
  /** A staff-created file starts in validation (QA L6): the office approves it to run it. */
  const approve = (id: string, tok = acme) => send('POST', `/internships/${id}/transition`, tok, { status: 'approved' });

  const ada = (await send('POST', '/students', acme, { name: 'Ada Lovelace', email: 'ada@acme.test' })).body.student;
  // Two live stages of one student may not overlap (QA L3): side files get a student of their own.
  let freshN = 0;
  const freshStudent = async () => (await send('POST', '/students', acme, { name: `Side Student ${++freshN}`, email: `side${freshN}@acme.test` })).body.student as { id: string };
  const mentor = (await send('POST', '/teachers', acme, { name: 'Mentor One', email: 'mentor@acme.test' })).body.teacher;

  // ==========================================================================
  banner('1. Create + bus-validated refs + name resolution');
  const created = await send('POST', '/internships', acme, {
    studentId: ada.id,
    supervisorTeacherId: mentor.id,
    company: 'TechCorp',
    subject: 'Web platform revamp',
    startDate: '2026-06-01',
    endDate: '2026-08-31',
    compensation: 600,
  });
  const stage = created.body.internship;
  check('create → 2xx + resolved names', created.ok && stage?.studentName === 'Ada Lovelace' && stage?.supervisorTeacherName === 'Mentor One');
  check('create: a staff-created file starts in validation (submitted), no report, not validated', stage.status === 'submitted' && stage.reportSubmitted === false && stage.validated === false);
  check('unknown studentId → 404', (await send('POST', '/internships', acme, { studentId: '999999', company: 'X', subject: 'Y', startDate: '2026-06-01', endDate: '2026-07-01' })).status === 404);
  check('unknown teacherId → 404', (await send('POST', '/internships', acme, { studentId: ada.id, supervisorTeacherId: '999999', company: 'X', subject: 'Y', startDate: '2026-06-01', endDate: '2026-07-01' })).status === 404);
  check('endDate before startDate → 400', (await send('POST', '/internships', acme, { studentId: ada.id, company: 'X', subject: 'Y', startDate: '2026-08-01', endDate: '2026-07-01' })).status === 400);

  // ==========================================================================
  banner('2. Read + update + delete');
  check('getById → 200', (await send('GET', `/internships/${stage.id}`, acme)).status === 200);
  const appr = await approve(stage.id);
  check('the office approves it: a type-less file has no requirement, so it is ready', appr.ok && appr.body.internship?.status === 'ready');
  const upd = await send('PATCH', `/internships/${stage.id}`, acme, { status: 'in-progress', compensation: 700 });
  check('update patches status + compensation', upd.ok && upd.body.internship.status === 'in-progress' && upd.body.internship.compensation === 700);
  check('update with bad range → 400', (await send('PATCH', `/internships/${stage.id}`, acme, { endDate: '2026-01-01' })).status === 400);
  const tmp = (await send('POST', '/internships', acme, { studentId: (await freshStudent()).id, company: 'DeleteMe', subject: 'tmp', startDate: '2026-06-01', endDate: '2026-06-30' })).body.internship;
  check('delete → 2xx then 404', (await send('DELETE', `/internships/${tmp.id}`, acme)).ok && (await send('GET', `/internships/${tmp.id}`, acme)).status === 404);

  // ==========================================================================
  banner('3. Report + evaluation lifecycle');
  const rep = await send('POST', `/internships/${stage.id}/submit-report`, acme);
  check('submit-report sets reportSubmitted', rep.ok && rep.body.internship.reportSubmitted === true);
  const ev = await send('POST', `/internships/${stage.id}/evaluate`, acme, { evaluationGrade: 16.5, validated: true });
  check('evaluate stores grade + validated + completes', ev.ok && ev.body.internship.evaluationGrade === 16.5 && ev.body.internship.validated === true && ev.body.internship.status === 'completed');
  check('evaluate grade > 20 → 400', (await send('POST', `/internships/${stage.id}/evaluate`, acme, { evaluationGrade: 25 })).status === 400);

  // ==========================================================================
  banner('4. getByStudent / getByTeacher + stats');
  const byStudent = (await send('GET', `/internships/student/${ada.id}`, acme)).body.internships as any[];
  const byTeacher = (await send('GET', `/internships/teacher/${mentor.id}`, acme)).body.internships as any[];
  check('getByStudent returns her internships', byStudent.length === 1 && byStudent[0].id === stage.id);
  check('getByTeacher returns supervised internships', byTeacher.length === 1 && byTeacher[0].id === stage.id);
  const stats = (await send('GET', '/internships/stats', acme)).body.stats;
  check('stats: total=1, completed=1, validated=1', stats.total === 1 && stats.byStatus.completed === 1 && stats.validated === 1);

  // The admin's files screen filters on the student's filière: the list must carry its id and name.
  const suffix = String(Date.now()).slice(-6);
  const progRes = await send('POST', '/programs', acme, { name: `E2E Filière ${suffix}`, code: `E2E-${suffix}`, durationYears: 2 });
  const prog = progRes.body.program;
  const grace = (await send('POST', '/students', acme, { name: 'Grace Hopper', email: `grace${suffix}@acme.test`, programId: prog?.id })).body.student;
  const graceStage = (await send('POST', '/internships', acme, { studentId: grace.id, company: 'NavyCorp', subject: 'Compilers', startDate: '2026-06-01', endDate: '2026-08-31' })).body.internship;
  const listed = (await send('GET', '/internships', acme)).body.internships?.find((i: { id: string }) => i.id === graceStage?.id);
  check('internship list names the student\'s filière (programId + programName)', !!prog?.id && listed?.programId === String(prog.id) && listed?.programName === `E2E Filière ${suffix}`);
  check('a student without a filière/class gets nulls, not a failure', stage.programName === null && stage.className === null);

  // ==========================================================================
  banner('1b. Period rule: EVERY stage (type-less included) lasts 4-6 months unless the school or its type says otherwise');
  await send('PUT', '/internships/settings', acme, { durationMonths: { min: 4, max: 6 } });
  const mkStage = async (extra: Record<string, unknown>) => send('POST', '/internships', acme, { studentId: (await freshStudent()).id, company: 'PeriodCorp', subject: 'Period', ...extra });
  const oneWeek = await mkStage({ startDate: '2026-06-01', endDate: '2026-06-08' });
  check('a type-less stage of one week is refused (default minimum 4 months) → 400', oneWeek.status === 400 && /at least 4 months/.test(JSON.stringify(oneWeek.body)));
  const nineMonths = await mkStage({ startDate: '2026-06-01', endDate: '2027-02-28' });
  check('a type-less stage of nine months is refused (default maximum 6 months) → 400', nineMonths.status === 400 && /at most 6 months/.test(JSON.stringify(nineMonths.body)));
  const fiveMonths = await mkStage({ startDate: '2026-06-01', endDate: '2026-10-31' });
  check('a type-less stage of five months is accepted', fiveMonths.ok);
  await approve(fiveMonths.body.internship?.id);
  const shrink = await send('PATCH', `/internships/${fiveMonths.body.internship?.id}`, acme, { endDate: '2026-06-08' });
  check('shortening an existing stage below the minimum is refused → 400', shrink.status === 400 && /at least 4 months/.test(JSON.stringify(shrink.body)));
  const shortType = (await send('POST', '/internships/types', acme, { code: 'e2e-short', label: 'E2E short stage', minMonths: 0, maxMonths: 2 })).body.type;
  const typedShort = await mkStage({ typeId: shortType?.id, startDate: '2026-06-01', endDate: '2026-06-20' });
  check('a type can set its own bounds: 3 weeks accepted on a 0-2 month type', !!shortType?.id && typedShort.ok);
  const typedLong = await mkStage({ typeId: shortType?.id, startDate: '2026-06-01', endDate: '2026-10-31' });
  check('... and 5 months is refused by that type (max 2) → 400', typedLong.status === 400 && /at most 2 months/.test(JSON.stringify(typedLong.body)));
  const typeList = (await send('GET', '/internships/types', acme)).body.types as Array<{ code: string; periodMonths?: { min: number; max: number } | null }>;
  check('the type list reports each type\'s effective period', JSON.stringify(typeList.find((x) => x.code === 'e2e-short')?.periodMonths) === JSON.stringify({ min: 0, max: 2 }));
  // QA L6: with an active type, the office cannot create a file without one.
  const noType = await send('POST', '/internships', acme, { studentId: (await freshStudent()).id, company: 'NoTypeCorp', subject: 'No type', startDate: '2026-06-01', endDate: '2026-10-31' });
  check('QA L6: a school with an active type refuses a staff file without one → 400', noType.status === 400 && /an internship type is required/.test(JSON.stringify(noType.body)));
  await send('PATCH', `/internships/types/${shortType?.id}`, acme, { isActive: false });
  await send('PUT', '/internships/settings', acme, { durationMonths: { min: 0, max: 36 } });

  // ==========================================================================
  banner('5. Portal self-views (identity by JWT email)');
  const adaToken = token('acme', 'ada@acme.test');
  const mentorToken = token('acme', 'mentor@acme.test');
  const studentView = await send('GET', '/portal/student/internships', adaToken);
  check('student portal → own internships', studentView.status === 200 && (studentView.body.internships as any[]).some((i) => i.id === stage.id));
  const teacherView = await send('GET', '/portal/teacher/internships', mentorToken);
  check('teacher portal → supervised internships', teacherView.status === 200 && (teacherView.body.internships as any[]).some((i) => i.id === stage.id));

  // ==========================================================================
  banner('6. Tenant isolation');
  const gStudent = (await send('POST', '/students', globex, { name: 'Globex Kid', email: 'gk@globex.test' })).body.student;
  await send('POST', '/internships', globex, { studentId: gStudent.id, company: 'GlobexCo', subject: 'Ops', startDate: '2026-06-01', endDate: '2026-06-30' });
  const acmeAll = (await send('GET', '/internships', acme)).body.internships as any[];
  const globexAll = (await send('GET', '/internships', globex)).body.internships as any[];
  check('each tenant sees only its own internships', globexAll.length === 1 && !acmeAll.some((i) => i.company === 'GlobexCo'));
  // NB: BIGSERIAL restarts per schema, so globex's student can share acme's student id —
  // assert schema-level row counts instead of cross-tenant id lookups.
  const acmeDb = Number((await db.tenantQueryForTenant<{ c: string }>('acme', 'SELECT count(*)::int AS c FROM internships__internship'))[0]?.c);
  const globexDb = Number((await db.tenantQueryForTenant<{ c: string }>('globex', 'SELECT count(*)::int AS c FROM internships__internship'))[0]?.c);
  check('row counts isolated per schema (t_globex=1)', globexDb === 1 && acmeDb >= 1);

  // ==========================================================================
  banner('7. Authentication');
  check('GET /internships without token → 401', (await send('GET', '/internships')).status === 401);
  check('POST /internships with forged token → 401', (await send('POST', '/internships', `${acme}TAMPER`, {})).status === 401);

  // ==========================================================================
  banner('8. Events emitted on the backbone');
  const gotCreated = await waitFor(() => events.some((e) => e.type === 'internships.internship.created' && e.tenantId === 'acme'));
  check(
    'created + evaluated + report.submitted all published',
    gotCreated && events.some((e) => e.type === 'internships.internship.evaluated') && events.some((e) => e.type === 'internships.report.submitted'),
  );

  // ==========================================================================
  banner('9. Internship paperwork PDFs (M2)');
  const kinds = ['convention', 'demande', 'attestation-assurance', 'livret', 'journal', 'fiche-evaluation', 'autorisation-pfe', 'charte', 'cahier-charges'] as const;
  const conventionTemplatePdf = await PDFDocument.create();
  const conventionTemplatePage = conventionTemplatePdf.addPage();
  conventionTemplatePdf.getForm().createTextField('studentName').addToPage(conventionTemplatePage, { x: 40, y: 700, width: 220, height: 24 });
  const templateUpload = await send('POST', '/documents/generated-templates/internship-convention', adminToken, {
    originalName: 'convention.pdf',
    mimeType: 'application/pdf',
    dataBase64: Buffer.from(await conventionTemplatePdf.save()).toString('base64'),
  });
  check('Admin configures a tenant-wide internship template', templateUpload.ok);
  for (const k of kinds) {
    const pdf = await sendPdf(`/internships/${stage.id}/documents/${k}`, adminToken);
    check(
      k === 'convention' ? 'internship convention uses its configured template' : `pdf ${k} → 200 application/pdf with %PDF header`,
      pdf.status === 200 &&
        pdf.type === 'application/pdf' &&
        pdf.buf.length > 1000 &&
        pdf.buf.subarray(0, 4).toString('latin1') === '%PDF' &&
        (k !== 'convention' || pdf.source === 'template'),
    );
  }
  check('unknown kind → 400', (await sendPdf(`/internships/${stage.id}/documents/nonsense`, adminToken)).status === 400);
  check('unknown internship → 404', (await sendPdf(`/internships/999999/documents/convention`, adminToken)).status === 404);
  check('pdf without token → 401', (await sendPdf(`/internships/${stage.id}/documents/convention`, '')).status === 401);
  const own = await sendPdf(`/internships/${stage.id}/documents/convention`, studentToken);
  check('a student can print their own convention', own.status === 200 && own.buf.subarray(0, 4).toString('latin1') === '%PDF');
  await send('DELETE', '/documents/generated-templates/internship-convention', adminToken);

  // ==========================================================================
  banner('10. Internship document upload + e-signature (P3)');
  const payload = '%PDF-1.4 fake-signed-convention-v1';
  const up = await send('POST', `/internships/${stage.id}/documents`, adminToken, { kind: 'convention', filename: 'convention-signed.pdf', base64: Buffer.from(payload).toString('base64') });
  check('upload → 2xx with kind + filename', up.ok && up.body.id && up.body.kind === 'convention' && up.body.filename === 'convention-signed.pdf');
  const docId = up.body.id as string;
  const list = await send('GET', `/internships/${stage.id}/documents`, adminToken);
  check('list documents returns the upload', (list.body.documents as any[]).some((d) => d.id === docId));
  const f = await fetch(`${B}/internships/documents/${docId}/file`, { headers: { Authorization: `Bearer ${adminToken}` } });
  check('download returns the raw file', f.status === 200 && Buffer.from(await f.arrayBuffer()).toString() === payload);
  const signed = await send('POST', `/internships/${stage.id}/documents/${docId}/sign`, adminToken, {});
  check('sign → signedBy + signedAt set', signed.ok && signed.body.signedAt && typeof signed.body.signedBy === 'string' && signed.body.signedBy.length > 0);
  check('re-sign an already-signed doc → 400', (await send('POST', `/internships/${stage.id}/documents/${docId}/sign`, adminToken, {})).status === 400);
  const gone = await send('DELETE', `/internships/documents/${docId}`, adminToken);
  const after = await send('GET', `/internships/${stage.id}/documents`, adminToken);
  check('delete removes the upload', gone.ok && !(after.body.documents as any[]).some((d) => d.id === docId));
  check('upload to unknown internship → 404', (await send('POST', `/internships/999999/documents`, adminToken, { kind: 'convention', filename: 'x.pdf', base64: 'AAA=' })).status === 404);
  check('upload with bad kind → 400', (await send('POST', `/internships/${stage.id}/documents`, adminToken, { kind: 'nonsense', filename: 'x.pdf', base64: 'AAA=' })).status === 400);
  check('file for unknown doc → 404', (await fetch(`${B}/internships/documents/nope/file`, { headers: { Authorization: `Bearer ${adminToken}` } })).status === 404);

  // ==========================================================================
  banner('11. Internship report upload + download (P4)');
  const repFile = '%PDF-1.4 fake-memoire-de-stage-v2';
  const upRep = await send('PUT', `/internships/${stage.id}/report`, adminToken, { filename: 'memoire.pdf', base64: Buffer.from(repFile).toString('base64') });
  check('upload report → reportSubmitted + filename set', upRep.ok && upRep.body.reportSubmitted === true && upRep.body.reportFilename === 'memoire.pdf');
  const repFetch = await fetch(`${B}/internships/${stage.id}/report/file`, { headers: { Authorization: `Bearer ${adminToken}` } });
  check('download report returns the raw file', repFetch.status === 200 && Buffer.from(await repFetch.arrayBuffer()).toString() === repFile);
  check('report uploadedAt is set', upRep.ok && !!upRep.body.reportUploadedAt);
  const repBad = await send('PUT', `/internships/${stage.id}/report`, adminToken, { filename: 'x.pdf', base64: '' });
  check('uploading an empty report file → 400', !repBad.ok && repBad.status === 400);
  check('report file for unknown internship → 404', (await fetch(`${B}/internships/999999/report/file`, { headers: { Authorization: `Bearer ${adminToken}` } })).status === 404);

  // ==========================================================================
  banner('12. Weekly logbook + magic-link + convention hydration');
  // fresh planned internship for logbook/magic flows (stage from banner 3 is completed)
  const stage2 = (await send('POST', '/internships', acme, {
    studentId: ada.id,
    supervisorTeacherId: mentor.id,
    company: 'TechCorp',
    subject: 'Data pipeline',
    startDate: '2026-09-01',
    endDate: '2026-11-30',
    compensation: 500,
  })).body.internship;
  check('stage2 created', !!stage2?.id);
  await approve(stage2.id);

  const lbCreate = await send('POST', `/internships/${stage2.id}/logbook`, studentToken, {
    studentId: ada.id,
    weekNumber: 1,
    startDate: '2026-09-01',
    endDate: '2026-09-07',
    tasksSummary: 'Onboarding and setup',
    skillsUsed: 'Git, SQL',
    hoursLogged: 35,
  });
  check('student creates logbook entry (own internship)', lbCreate.ok && lbCreate.body.entry?.status === 'submitted' && lbCreate.body.entry?.weekNumber === 1);
  const lbList = await send('GET', `/internships/${stage2.id}/logbook`, adminToken);
  check('list logbook entries returns created entry', lbList.ok && (lbList.body.entries as any[]).length === 1);
  const entryId = lbCreate.body.entry.id as string;
  const lbReview = await send('PATCH', `/internships/${stage2.id}/logbook/${entryId}/review`, adminToken, { status: 'approved', supervisorFeedback: 'Good start' });
  check('admin reviews logbook entry', lbReview.ok && lbReview.body.entry?.status === 'approved' && lbReview.body.entry?.supervisorFeedback === 'Good start');
  const lbForbidden = await send('POST', `/internships/${stage2.id}/logbook`, adminToken, { studentId: ada.id, weekNumber: 2, startDate: '2026-09-08', endDate: '2026-09-14', tasksSummary: 'x', skillsUsed: 'y', hoursLogged: 1 });
  check('non-student cannot create logbook entry', lbForbidden.status === 400 || lbForbidden.status === 403);

  // convention hydration stores a hydrated convention document
  const hydrated = await send('POST', `/internships/${stage2.id}/convention/hydrate`, adminToken, {});
  check('convention hydration creates convention document', hydrated.ok && hydrated.body.document?.kind === 'convention' && hydrated.body.hydrated?.studentName === 'Ada Lovelace');
  const convDocs = await send('GET', `/internships/${stage2.id}/documents`, adminToken);
  check('hydrated convention appears in documents', (convDocs.body.documents as any[]).some((d) => d.kind === 'convention'));

  // magic link for final evaluation (public access + evaluate)
  const ml = await send('POST', `/internships/${stage2.id}/magic-link`, adminToken, { email: 'external@corp.test', purpose: 'final_evaluation' });
  check('generate magic link returns token', ml.ok && typeof ml.body.token === 'string' && ml.body.token.length === 64);
  const gotMagicCreated = await waitFor(() => events.some((e) => e.type === 'internships.magic-link.created' && e.tenantId === 'acme'));
  check('magic-link.created event emitted', gotMagicCreated);
  // A magic link is opened from {tenant}.domain; here the tenant is supplied by header, as the SPA does on the apex.
  const PUBLIC = { 'X-Tenant-Code': 'acme' };
  const extPreview = await send('GET', `/internships/external/access/${ml.body.token}`, undefined, undefined, PUBLIC);
  check('external preview valid for token', extPreview.ok && extPreview.body.valid === true && extPreview.body.internship?.id === stage2.id);
  const extEval = await send('POST', `/internships/external/evaluate/${ml.body.token}`, undefined, { evaluationGrade: 15, validated: true }, PUBLIC);
  check('external evaluation completes internship', extEval.ok);
  const stage2After = await send('GET', `/internships/${stage2.id}`, adminToken);
  check('internship marked completed/validated by external eval', stage2After.ok && stage2After.body.internship?.status === 'completed' && stage2After.body.internship?.evaluationGrade === 15);
  const extReuse = await send('POST', `/internships/external/evaluate/${ml.body.token}`, undefined, { evaluationGrade: 10, validated: false }, PUBLIC);
  check('reusing magic token fails', !extReuse.ok && extReuse.status === 400);

  // ==========================================================================
  banner('Internships plugin — E2E');
  await restoreTypes();
  const allPass = Object.values(results).every(Boolean);
  console.log(allPass ? '\nALL CHECKS PASSED ✅' : '\nSOME CHECKS FAILED ❌');
  await app.close();
  process.exit(allPass ? 0 : 1);
}

let restoreTypes: () => Promise<void> = async () => undefined;

main().catch(async (err) => {
  console.error(err);
  await restoreTypes().catch(() => undefined);
  process.exit(1);
});
