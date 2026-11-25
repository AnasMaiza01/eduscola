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
  MailService,
  EventBus,
  InternshipReminderJob,
} from '@eduscola/core';
import studentsPlugin from '@eduscola/plugin-students';
import teachersPlugin from '@eduscola/plugin-teachers';
import internshipsPlugin from '@eduscola/plugin-internships';
import documentsPlugin from '@eduscola/plugin-documents';
import notificationsPlugin from '@eduscola/plugin-notifications';
import * as jwt from 'jsonwebtoken';
import { GatewayModule } from '../../gateway/src/gateway.module';
import { endAfterMonths, pdf, seedInternshipsDemo } from './fixtures/internships-demo-seed';
import { STAGES_MANAGEMENT_PERMISSIONS } from '@eduscola/contracts';

/* eslint-disable no-console */
/**
 * Internships / PFE — multi-tenant isolation and the integration scenarios of
 * the specification, on TWO throwaway tenants:
 *   A = an iTeam-like school seeded by fixtures/internships-demo-seed.ts
 *       (1 admin, 3 teachers, 5 students at different stages, 1 company supervisor);
 *   B = another school with its own stage.
 * Nothing of A may be read, changed, notified, attached or downloaded from B (and
 * the reverse); configurations, quotas and mail templates are per school; the
 * daily job acts per tenant; a school with the module switched off gets 404s.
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
const iso = (offsetDays: number): string => new Date(Date.now() + offsetDays * 86400000).toISOString().slice(0, 10);

const A = 'e2e_pfe_a';
const B = 'e2e_pfe_b';
const TABLES = [
  'internships__journal_comment', 'internships__reminder_log', 'internships__pv_jury', 'internships__pv', 'internships__defense',
  'internships__milestone', 'internships__supervision_request', 'internships__event', 'internships__external_token',
  'internships__logbook_entry', 'internships__document', 'internships__application', 'internships__internship',
  'internships__teacher_quota', 'internships__settings', 'internships__role_grant', 'students__student', 'teachers__teacher', 'notifications__notification',
];

async function main(): Promise<void> {
  loadDotenv(process.cwd());
  process.env.MAIL_ENABLED = 'false';
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error('AUTH_SECRET must be set to run the internships-pfe-tenants e2e');

  const app = await NestFactory.create(TestBackendModule, { logger: false, bodyParser: false });
  app.use('/internships', json({ limit: '15mb' }));
  app.use(json({ limit: '5mb' }));
  const repo = app.get(ControlPlaneRepo);
  const provisioning = app.get(ProvisioningService);
  const runtime = app.get(PluginRuntime);
  const db = app.get(Database);
  const mail = app.get(MailService);
  const bus = app.get(EventBus);

  await app.get(MigrationRunner).runControlPlane();
  for (const [id, name] of [[A, 'École démo A (e2e)'], [B, 'École démo B (e2e)']] as const) {
    if (!(await repo.getTenant(id))) await provisioning.provisionTenant(id, name);
  }
  const plugins = [studentsPlugin, teachersPlugin, internshipsPlugin, documentsPlugin, notificationsPlugin];
  for (const p of plugins) await runtime.register(p);
  for (const t of [A, B]) {
    await repo.updateSubscription(t, 'enterprise');
    for (const p of plugins) {
      await repo.grantEntitlement(t, p.manifest.entitlement);
      await runtime.enableForTenant(t, p.manifest.id);
    }
    for (const tbl of TABLES) await db.tenantQueryForTenant(t, `DELETE FROM ${tbl}`);
    await db.tenantQueryForTenant(t, `DELETE FROM internships__type WHERE code LIKE 'e2e-%'`);
  }

  const run = Date.now().toString(36);
  const PORT = Number(process.env.E2E_INTERNSHIPS_TENANTS_PORT ?? 4127);
  await app.listen(PORT);
  const BASE = `http://localhost:${PORT}`;
  const send = async (method: string, path: string, tok?: string, body?: unknown, headers: Record<string, string> = {}) => {
    const r = await fetch(`${BASE}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: `Bearer ${tok}` } : {}), ...headers },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    return { status: r.status, ok: r.ok, body: (await r.json().catch(() => ({}))) as any };
  };
  const fileOf = async (path: string, tok: string) => {
    const r = await fetch(`${BASE}${path}`, { headers: { Authorization: `Bearer ${tok}` } });
    return { status: r.status, buf: Buffer.from(await r.arrayBuffer()) };
  };
  const tok = (userId: string, email: string, tenantId: string, role: string) =>
    jwt.sign({ userId, email, tenantId, role }, secret, { algorithm: 'HS256', expiresIn: 3600 });
  const adminA = tok(`a-admin-${run}`, `admin-${run}@a.test`, A, 'Admin');
  const adminB = tok(`b-admin-${run}`, `admin-${run}@b.test`, B, 'Admin');
  const plainA = tok(`a-plain-${run}`, `plain-${run}@a.test`, A, '');
  const plainB = tok(`b-plain-${run}`, `plain-${run}@b.test`, B, '');
  const proEmails: string[] = [];

  try {
    // ========================================================================
    banner('1. Tenant A: demo seed (1 admin, 3 teachers, 5 students at different stages, 1 company supervisor)');
    const mails0 = mail.sentLog.length;
    const seed = await seedInternshipsDemo({
      send, token: (u, e, r) => tok(u, e, A, r), adminToken: adminA, plainToken: plainA, domain: 'demo-a.test', run,
    });
    proEmails.push(seed.professional.email);
    const statusOf = async (id: string) => (await send('GET', `/internships/${id}`, adminA)).body.internship?.status;
    check('seed: five stages at five different steps',
      (await statusOf(seed.internships.draft)) === 'draft' && (await statusOf(seed.internships.submitted)) === 'submitted'
      && ['approved', 'ready', 'planned'].includes(await statusOf(seed.internships.letter)) && (await statusOf(seed.internships.in_progress)) === 'in-progress'
      && (await statusOf(seed.internships.completed)) === 'evaluated');
    check('documents validated → assignment letter generated (integration)', !!seed.letterDocumentId);
    const pro = await repo.getUserByEmail(seed.professional.email);
    const proMail = mail.sentLog.slice(mails0).find((m) => m.to === seed.professional.email);
    check('unknown professional → account created in A with a set-password link e-mail (integration)',
      !!pro && !!proMail && /\/reset-password\?token=[0-9a-f]{64}/.test(proMail.text) && (await repo.getUserForTenant(pro.id, A).catch(() => null))?.role === 'Company supervisor');
    check('…one account for one professional with three interns', mail.sentLog.slice(mails0).filter((m) => m.to === seed.professional.email && /reset-password/.test(m.text)).length === 1);
    const pvA = await send('GET', `/internships/${seed.internships.completed}/pv`, adminA);
    check('PV validated → grades locked and PDF generated (integration)', pvA.body.pv?.status === 'locked' && !!pvA.body.pv?.documentId && pvA.body.pv?.finalGrade === 16);

    // B: its own school, its own stage.
    const sB = (await send('POST', '/students', plainB, { name: 'Élève B', email: `eleve-${run}@b.test`, specialization: 'Mécanique' })).body.student;
    const tB = (await send('POST', '/teachers', plainB, { name: 'Prof B', email: `prof-${run}@b.test` })).body.teacher;
    const typeB = (await send('POST', '/internships/types', adminB, {
      code: `e2e-b-pfe-${run}`, label: 'PFE B', pfeWorkflow: true, requiresConvention: true, requiresAcademicSupervisor: true,
      requiresCompanySupervisor: false, requiredDocuments: ['demande', 'convention', 'attestation-paiement'], completionDocuments: [],
    })).body.type;
    const startB = iso(-30);
    const stB = (await send('POST', '/internships', adminB, { studentId: sB.id, typeId: typeB.id, company: 'Société B', subject: 'Sujet B', startDate: startB, endDate: endAfterMonths(startB, 4) })).body.internship;
    // A staff file starts in validation (QA L6): B's office approves it before filing its paperwork.
    await send('POST', `/internships/${stB?.id}/transition`, adminB, { status: 'approved' });
    const docB = (await send('POST', `/internships/${stB.id}/documents`, adminB, { kind: 'demande', filename: 'b.pdf', base64: pdf(`B-secret-${run}`) })).body;
    check('tenant B has its own dossier', !!stB?.id && !!docB?.id);

    // ========================================================================
    banner('2. No cross-tenant read, write, attachment or download');
    const aId = seed.internships.in_progress;
    const aDocs = ((await send('GET', `/internships/${aId}/documents`, adminA)).body.documents as any[]) ?? [];
    const aDoc = aDocs.find((d) => d.kind === 'convention');
    const aDocBytes = (await fileOf(`/internships/documents/${aDoc.id}/file`, adminA)).buf;
    // Ids are per-schema sequences: the SAME id may name something else in B. What matters is
    // that B never reaches A's row — it gets a 404 or its own data, never A's.
    const bGet = await send('GET', `/internships/${aId}`, adminB);
    check('B reads A’s internship → 404 or its own row, never A’s', bGet.status === 404 || bGet.body.internship?.subject !== 'Sujet in_progress');
    const bPfe = await send('GET', `/internships/${aId}/pfe`, adminB);
    check('B’s PFE overview of that id never shows A’s dossier', bPfe.status === 404 || bPfe.body.pfe?.companySupervisor?.email !== seed.professional.email);
    const bPatch = await send('PATCH', `/internships/${aId}`, adminB, { subject: 'hacked' });
    check('B cannot modify A’s internship', (await send('GET', `/internships/${aId}`, adminA)).body.internship?.subject === 'Sujet in_progress' && (bPatch.status === 404 || bPatch.status === 400 || bPatch.ok));
    const bFile = await fileOf(`/internships/documents/${aDoc.id}/file`, adminB);
    check('B downloads A’s document id → never A’s bytes', bFile.status === 404 || !bFile.buf.equals(aDocBytes));
    const bReport = await fileOf(`/internships/${seed.internships.completed}/report/file`, adminB);
    check('B cannot fetch A’s report', bReport.status === 404 || bReport.status === 400);
    const bUpload = await send('POST', `/internships/${aId}/documents`, adminB, { kind: 'autre', filename: 'x.pdf', base64: pdf('intrus') });
    const aDocsAfter = ((await send('GET', `/internships/${aId}/documents`, adminA)).body.documents as any[]) ?? [];
    check('B cannot attach a file to A’s dossier', aDocsAfter.length === aDocs.length && (bUpload.status === 404 || bUpload.status === 400 || bUpload.ok));
    const aStudentT = tok(`demo-in_progress-${run}`, seed.students.find((s) => s.stage === 'in_progress')!.email, A, 'Student');
    const forged = tok(`demo-in_progress-${run}`, seed.students.find((s) => s.stage === 'in_progress')!.email, B, 'Student');
    check('A’s student with a token for B sees nothing in B', ((await send('GET', '/internships', forged)).body.internships ?? []).length === 0);
    check('A’s student sees their own dossier in A', ((await send('GET', '/internships', aStudentT)).body.internships ?? []).length === 1);
    const linkA = await send('POST', `/internships/documents/${aDoc.id}/link`, adminA, {});
    check('a signed link of A is refused on B’s host → 404', (await fetch(`${BASE}${linkA.body.url}`, { headers: { 'X-Tenant-Code': B } })).status === 404);
    const viaA = await fetch(`${BASE}${linkA.body.url}`, { headers: { 'X-Tenant-Code': A } });
    check('…and opens on A’s host', viaA.status === 200 && Buffer.from(await viaA.arrayBuffer()).equals(aDocBytes));
    const proT = tok(pro?.id ?? 'x', seed.professional.email, A, 'Company supervisor');
    check('the company supervisor sees exactly their three interns in A', ((await send('GET', '/internships', proT)).body.internships ?? []).length === 3);
    check('…and nothing in B with the same e-mail', ((await send('GET', '/internships', tok(pro?.id ?? 'x', seed.professional.email, B, 'Company supervisor'))).body.internships ?? []).length === 0);

    // ========================================================================
    banner('3. Configuration, quotas and templates are per school');
    await send('PUT', '/internships/settings', adminA, {
      durationMonths: { min: 2, max: 3 }, defaultTeacherQuota: 1,
      mail: { templates: { assignment_letter: { fr: { subject: `A-only subject ${run}`, body: 'Lettre A {{studentName}}' } } } },
    });
    const setB = (await send('GET', '/internships/settings', adminB)).body.settings;
    check('A’s settings change leaves B on the platform defaults', setB?.durationMonths?.min === 4 && setB?.defaultTeacherQuota === 6 && !setB?.mail?.templates?.assignment_letter);
    const sA = seed.students.find((s) => s.stage === 'draft')!;
    const sAT = tok(`demo-draft-${run}`, sA.email, A, 'Student');
    const st4 = iso(30);
    check('durations follow A’s configuration: 4 months refused in A (max 3)',
      (await send('PUT', `/internships/${seed.internships.draft}/pfe-form`, sAT, { company: 'X', subject: 'Y', startDate: st4, endDate: endAfterMonths(st4, 4), companySupervisor: { firstName: 'a', lastName: 'b', email: `x-${run}@x.test`, phone: '+216 71 000 000', position: 'p' } })).status === 400);
    check('…3 months accepted in A',
      (await send('PUT', `/internships/${seed.internships.draft}/pfe-form`, sAT, { company: 'X', subject: 'Y', startDate: st4, endDate: endAfterMonths(st4, 3), companySupervisor: { firstName: 'a', lastName: 'b', email: `x-${run}@x.test`, phone: '+216 71 000 000', position: 'p' } })).ok);
    const declB = await send('POST', '/internships/declare', tok(`b-stu-${run}`, `eleve-${run}@b.test`, B, 'Student'), { typeId: typeB.id, company: 'Z', subject: 'W', startDate: st4, endDate: endAfterMonths(st4, 4) });
    check('…while 4 months stays valid in B (default 4–6)', declB.ok);
    // Quota: A's teacher[0] already supervises one live PFE dossier; A's quota is now 1.
    const capA = (await send('GET', '/internships/supervision/teachers', adminA)).body.teachers as any[];
    const t0 = capA.find((t) => t.teacherId === seed.teachers[0].id);
    check('quota reached in A: the teacher shows 0 places left', t0?.quota === 1 && t0?.remaining === 0);
    const full = await send('POST', `/internships/${seed.internships.submitted}/supervision-requests`, tok(`demo-submitted-${run}`, seed.students.find((s) => s.stage === 'submitted')!.email, A, 'Student'), { teacherId: seed.teachers[0].id });
    check('quota reached → proposal refused (409) (integration)', full.status === 409);
    await send('PUT', `/internships/teachers/${seed.teachers[1].id}/quota`, adminA, { maxStudents: 9 });
    const capB = (await send('GET', '/internships/supervision/teachers', adminB)).body.teachers as any[];
    check('A’s quota and override do not reach B’s teachers', capB.length === 1 && capB[0].teacherId === String(tB.id) && capB[0].quota === 6 && capB[0].overridden === false);
    // Templates: B's letter mail uses the default, A's the override.
    const mB = mail.sentLog.length;
    await send('POST', `/internships/${stB.id}/documents`, adminB, { kind: 'convention', filename: 'c.pdf', base64: pdf('cB') });
    await send('POST', `/internships/${stB.id}/documents`, adminB, { kind: 'attestation-paiement', filename: 'a.pdf', base64: pdf('aB') });
    const bLetterMail = mail.sentLog.slice(mB).find((m) => m.to === `eleve-${run}@b.test`);
    check('B’s letter mail uses B’s (default) template, not A’s override', !!bLetterMail && /lettre d’affectation/i.test(bLetterMail.subject) && !bLetterMail.subject.includes('A-only'));

    // ========================================================================
    banner('4. Notifications stay in their school');
    // « Report a problem » (the office's word to the student): a notification and an e-mail with the office's words.
    const ipStudent = seed.students.find((s) => s.stage === 'in_progress')!;
    const mP = mail.sentLog.length;
    const prob = await send('POST', `/internships/${seed.internships.in_progress}/problem`, adminA, { message: `Problème E2E ${run} : journal incomplet.` });
    const probMail = mail.sentLog.slice(mP).find((m) => m.to === ipStudent.email);
    check('a reported problem e-mails the student, with the office’s words', prob.ok && prob.body.sentBack === false && !!probMail && /problème/i.test(probMail.subject) && probMail.text.includes(`Problème E2E ${run}`));
    const probNote = await db.tenantQueryForTenant<{ n: number }>(A, `SELECT count(*)::int AS n FROM notifications__notification WHERE user_email = $1 AND message LIKE $2`, [ipStudent.email, `%Problème E2E ${run}%`]);
    check('…and notifies them in the app', probNote[0].n === 1);
    // Cancelling reaches the student by e-mail too, with the reason (the draft file is not used after this point).
    const draftStudent = seed.students.find((s) => s.stage === 'draft')!;
    const mC = mail.sentLog.length;
    const cancel = await send('POST', `/internships/${seed.internships.draft}/transition`, adminA, { status: 'cancelled', reason: `Annulation E2E ${run}` });
    const cancelMail = mail.sentLog.slice(mC).find((m) => m.to === draftStudent.email);
    check('cancelling e-mails the student with the reason', cancel.ok && !!cancelMail && /annulé/i.test(cancelMail.subject) && cancelMail.text.includes(`Annulation E2E ${run}`));
    const aStudentEmails = seed.students.map((s) => s.email);
    const nA = await db.tenantQueryForTenant<{ n: number }>(A, `SELECT count(*)::int AS n FROM notifications__notification WHERE user_email = ANY($1::text[])`, [aStudentEmails]);
    const nBleak = await db.tenantQueryForTenant<{ n: number }>(B, `SELECT count(*)::int AS n FROM notifications__notification WHERE user_email = ANY($1::text[])`, [aStudentEmails]);
    check('A’s students got their PFE notifications in A', nA[0].n > 0);
    check('…and not one of them landed in B', nBleak[0].n === 0);
    // Events reach the notifications plugin through the outbox: give the relay a moment.
    let nB = [{ n: 0 }];
    for (let i = 0; i < 20 && nB[0].n === 0; i++) {
      nB = await db.tenantQueryForTenant<{ n: number }>(B, `SELECT count(*)::int AS n FROM notifications__notification WHERE user_email = $1`, [`eleve-${run}@b.test`]);
      if (nB[0].n === 0) await new Promise((r) => setTimeout(r, 500));
    }
    const nAleak = await db.tenantQueryForTenant<{ n: number }>(A, `SELECT count(*)::int AS n FROM notifications__notification WHERE user_email = $1`, [`eleve-${run}@b.test`]);
    check('B’s student is notified in B only', nB[0].n > 0 && nAleak[0].n === 0);

    // ========================================================================
    banner('5. Jobs carry and check their tenant');
    // The stages started 60 days ago with only a few journal days: yesterday's entry is missing.
    const job = new InternshipReminderJob(bus, repo);
    const out = await job.runOnce({ only: [A, B] });
    const outA = out.find((o) => o.tenantId === A);
    const outB = out.find((o) => o.tenantId === B);
    check('the daily job runs once per tenant with the module', !!outA && !!outB && !outA.error && !outB.error);
    const ledA = await db.tenantQueryForTenant<{ internship_id: string }>(A, `SELECT internship_id::text AS internship_id FROM internships__reminder_log`);
    const aIds = new Set(Object.values(seed.internships));
    check('A’s ledger only holds A’s stages', ledA.length >= 1 && ledA.every((r) => aIds.has(r.internship_id)));
    check('a second run the same day reminds nobody', (await job.runOnce({ only: [A, B] })).every((o) => o.reminded === 0));
    const crossJob = await bus.request({
      targetPlugin: 'internships', operation: 'pfe.journal.remind', version: 1, tenantId: B, source: 'e2e', correlationId: `j-${run}`, payload: { tenantId: A },
    });
    check('a job addressed to B carrying A is refused', !crossJob.ok && /another tenant/.test(crossJob.error?.message ?? ''));
    await send('PUT', '/internships/settings', adminB, { journal: { dailyReminder: false } });
    const offB = await bus.request({
      targetPlugin: 'internships', operation: 'pfe.journal.remind', version: 1, tenantId: B, source: 'e2e', correlationId: `k-${run}`, payload: { tenantId: B, today: iso(1) },
    });
    check('a school that turned the reminder off gets none', offB.ok && (offB.payload as any)?.skipped === 'disabled');

    // ========================================================================
    banner('6. Integration: report gate, PV completeness');
    const ipT = tok(`demo-in_progress-${run}`, seed.students.find((s) => s.stage === 'in_progress')!.email, A, 'Student');
    const rep = await send('PUT', `/internships/${aId}/report`, ipT, { filename: 'rapport.pdf', base64: pdf('rapport') });
    check('report without the company authorization → refused (integration)', rep.status === 400 && /authorization/.test(JSON.stringify(rep.body)));
    await send('POST', `/internships/${aId}/transition`, adminA, { status: 'completed' });
    await send('POST', `/internships/${aId}/defenses/final`, adminA, {
      scheduledAt: `${iso(-1)}T14:00:00Z`, location: 'Salle 2', jury: [{ teacherId: seed.teachers[1].id, role: 'president' }, { teacherId: seed.teachers[2].id, role: 'rapporteur' }, { teacherId: seed.teachers[0].id, role: 'member' }],
    });
    await send('PUT', `/internships/${aId}/pv/my-row`, tok(`t1-${run}`, seed.teachers[1].email, A, 'Teacher'), { scores: { technical: 12 }, submit: true });
    const incomplete = await send('POST', `/internships/${aId}/pv/lock`, adminA, {});
    check('PV with a member still to submit → not validatable (integration)', incomplete.status === 400 && /submit a grade/.test(JSON.stringify(incomplete.body)));

    // ========================================================================
    banner('7. Module switched off for B');
    await runtime.disableForTenant(B, 'internships');
    check('B: list → 404', (await send('GET', '/internships', adminB)).status === 404);
    check('B: its own dossier → 404', (await send('GET', `/internships/${stB.id}`, adminB)).status === 404);
    check('B: settings → 404', (await send('GET', '/internships/settings', adminB)).status === 404);
    check('B: upload → 404', (await send('POST', `/internships/${stB.id}/documents`, adminB, { kind: 'autre', filename: 'x.pdf', base64: pdf('x') })).status === 404);
    const lB = await send('POST', `/internships/documents/${docB.id}/link`, adminB, {});
    check('B: no file link can be minted → 404', lB.status === 404);
    check('A is unaffected', (await send('GET', '/internships', adminA)).ok);
    const offRun = await new InternshipReminderJob(bus, repo).runOnce({ only: [A, B] });
    check('the daily job skips the school with the module off', !offRun.some((o) => o.tenantId === B));
    await runtime.enableForTenant(B, 'internships');
    check('re-enabled: B works again', (await send('GET', `/internships/${stB.id}`, adminB)).ok);

    // ========================================================================
    banner('8. Permissions: per school, never a role name, same verdicts for API and UI');
    const uiAdmin = (await send('GET', '/internships/ui', adminA)).body;
    const spaceIds = (ui: any) => ((ui?.spaces ?? []) as any[]).map((sp) => sp.id).join();
    const menuOf = (ui: any, id: string) => (((ui?.spaces ?? []) as any[]).find((sp) => sp.id === id)?.menu ?? []).map((e: any) => e.id) as string[];
    check('an unrestricted role (Admin) holds the 5 management permissions and gets the Validations space only',
      JSON.stringify([...(uiAdmin?.permissions ?? [])].sort()) === JSON.stringify([...STAGES_MANAGEMENT_PERMISSIONS].sort())
      && spaceIds(uiAdmin) === 'validations');
    check('…whose own menu opens on the dashboard, then the files (no « To validate » tab, feedback #663), and includes the configuration screens',
      menuOf(uiAdmin, 'validations')[0] === 'dashboard' && menuOf(uiAdmin, 'validations')[1] === 'files' && !menuOf(uiAdmin, 'validations').includes('queue') && ['types', 'settings', 'permissions'].every((x) => menuOf(uiAdmin, 'validations').includes(x)));
    const stuT = tok(`demo-submitted-${run}`, seed.students.find((s) => s.stage === 'submitted')!.email, A, 'Student');
    const uiStu = (await send('GET', '/internships/ui', stuT)).body;
    check('a student: dossier + journal + propose, the student space only (journey, file, form, journal…)',
      JSON.stringify([...(uiStu?.permissions ?? [])].sort()) === JSON.stringify(['stages.dossier.own', 'stages.encadrement.propose', 'stages.journal.write'])
      && spaceIds(uiStu) === 'student' && menuOf(uiStu, 'student').join() === 'all,offers,overview,dossier,form,supervision,journal,progress,closing');
    const t0Tok = tok(`perm-t0-${run}`, seed.teachers[0].email, A, 'Teacher');
    const uiT = (await send('GET', '/internships/ui', t0Tok)).body;
    check('a teacher: supervision + juror permissions, no management', uiT?.permissions?.includes('stages.pv.note') && uiT.permissions.includes('stages.encadrement.manage') && !uiT.permissions.includes('stages.documents.validate'));
    check('a teacher who sits on a jury: two separate spaces (supervision, jury), menus not merged',
      spaceIds(uiT) === 'supervision,jury' && menuOf(uiT, 'jury').join() === 'defenses' && !menuOf(uiT, 'supervision').includes('defenses'));
    const tNoJury = tok(`perm-tnj-${run}`, `nojury-${run}@a.test`, A, 'Teacher');
    check('a teacher on no jury is not offered the jury space (relation checked server-side)', spaceIds((await send('GET', '/internships/ui', tNoJury)).body) === 'supervision');
    const matrix = (await send('GET', '/internships/permissions', adminA)).body.roles as any[];
    const teacherRole = matrix?.find((r) => r.roleName === 'Teacher');
    const managerRole = matrix?.find((r) => r.roleName === 'Manager');
    check('the matrix lists the school’s roles with their installation defaults', !!teacherRole && !teacherRole.stored && !!managerRole && managerRole.permissions.includes('stages.documents.validate') && !managerRole.permissions.includes('stages.config.manage'));
    const mgrT = tok(`perm-mgr-${run}`, `mgr-${run}@a.test`, A, 'Manager');
    check('a Manager reads the settings (management) but not the permission matrix → 403',
      (await send('GET', '/internships/settings', mgrT)).ok && (await send('GET', '/internships/permissions', mgrT)).status === 403);
    const uiMgr = (await send('GET', '/internships/ui', mgrT)).body;
    check('a Manager gets the Validations space without the configuration screens (menu filtered server-side)',
      spaceIds(uiMgr) === 'validations' && menuOf(uiMgr, 'validations').includes('files') && !['types', 'settings', 'permissions'].some((x) => menuOf(uiMgr, 'validations').includes(x)));
    check('a student cannot read the matrix → 403', (await send('GET', '/internships/permissions', stuT)).status === 403);
    check('before: the teacher may browse unassigned students', (await send('GET', '/internships/supervision/unassigned', t0Tok)).ok);
    const revoked = await send('PUT', `/internships/permissions/${teacherRole.roleId}`, adminA, { permissions: teacherRole.permissions.filter((p: string) => p !== 'stages.encadrement.propose') });
    check('the school revokes "propose a supervision" from Teacher', revoked.ok && revoked.body.role?.stored === true && !revoked.body.role.permissions.includes('stages.encadrement.propose'));
    check('…the API refuses it at once → 403', (await send('GET', '/internships/supervision/unassigned', t0Tok)).status === 403);
    const uiRevoked = (await send('GET', '/internships/ui', t0Tok)).body;
    check('…and the UI contribution no longer grants it, nor its menu entry', !(uiRevoked.permissions as string[]).includes('stages.encadrement.propose') && !menuOf(uiRevoked, 'supervision').includes('unassigned'));
    const matrixB = (await send('GET', '/internships/permissions', adminB)).body.roles as any[];
    check('B’s Teacher keeps its own default (mapping is per school)', matrixB.find((r) => r.roleName === 'Teacher')?.permissions.includes('stages.encadrement.propose'));
    check('B cannot edit one of A’s roles → 404', (await send('PUT', `/internships/permissions/${teacherRole.roleId}`, adminB, { permissions: [] })).status === 404);
    const adminRole = matrix.find((r) => r.unrestricted);
    check('the matrix shows the unrestricted role with its default (management only)', !!adminRole && !adminRole.stored && !adminRole.permissions.includes('stages.dossier.own'));
    const narrowed = await send('PUT', `/internships/permissions/${adminRole.roleId}`, adminA, { permissions: [] });
    check('an unrestricted role can be narrowed but keeps stages.config.manage', narrowed.ok && JSON.stringify(narrowed.body.role?.permissions) === JSON.stringify(['stages.config.manage']));
    check('…so the school can still open its configuration', (await send('GET', '/internships/permissions', adminA)).ok);
    const widened = await send('PUT', `/internships/permissions/${adminRole.roleId}`, adminA, { permissions: [...adminRole.permissions, 'stages.dossier.own'] });
    const uiWide = (await send('GET', '/internships/ui', adminA)).body;
    check('the school may give Admin a personal space: the student space then appears beside Validations', widened.ok && spaceIds(uiWide) === 'validations,student');
    await send('PUT', `/internships/permissions/${adminRole.roleId}`, adminA, { permissions: adminRole.permissions });
    check('restored → the Validations space only again', spaceIds((await send('GET', '/internships/ui', adminA)).body) === 'validations');
    check('an unknown permission is refused → 400', (await send('PUT', `/internships/permissions/${teacherRole.roleId}`, adminA, { permissions: ['stages.everything'] })).status === 400);
    await send('PUT', `/internships/permissions/${teacherRole.roleId}`, adminA, { permissions: teacherRole.permissions });
    check('restored → allowed again', (await send('GET', '/internships/supervision/unassigned', t0Tok)).ok);
    await runtime.enableForTenant(A, 'internships');
    await runtime.enableForTenant(A, 'internships');
    const again = (await send('GET', '/internships/permissions', adminA)).body.roles as any[];
    check('provisioning replayed twice: same mapping, nothing duplicated or reset', again.length === matrix.length && again.find((r) => r.roleId === teacherRole.roleId)?.stored === true);
  } finally {
    for (const email of proEmails) {
      const u = await repo.getUserByEmail(email).catch(() => null);
      if (u) {
        await db.controlQuery(`DELETE FROM user_tenants WHERE user_id = $1`, [u.id]).catch(() => undefined);
        await db.controlQuery(`DELETE FROM users WHERE id = $1`, [u.id]).catch(() => undefined);
      }
    }
    for (const t of [A, B]) {
      await runtime.enableForTenant(t, 'internships').catch(() => undefined);
      for (const tbl of TABLES) await db.tenantQueryForTenant(t, `DELETE FROM ${tbl}`).catch(() => undefined);
      await db.tenantQueryForTenant(t, `DELETE FROM internships__type WHERE code LIKE 'e2e-%'`).catch(() => undefined);
    }
    await app.close();
  }

  const total = Object.keys(results).length;
  const passed = Object.values(results).filter(Boolean).length;
  console.log(`\n${passed}/${total} checks passed`);
  if (passed !== total) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
