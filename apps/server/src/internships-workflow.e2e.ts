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
  Database,
} from '@eduscola/core';
import studentsPlugin from '@eduscola/plugin-students';
import teachersPlugin from '@eduscola/plugin-teachers';
import internshipsPlugin from '@eduscola/plugin-internships';
import documentsPlugin from '@eduscola/plugin-documents';
import * as jwt from 'jsonwebtoken';
import { GatewayModule } from '../../gateway/src/gateway.module';

/* eslint-disable no-console */
/**
 * Internship workflow end-to-end suite.
 *
 * The typed lifecycle (declare → submit → approve → agreement → ready → start →
 * logbook → completed → evaluated → closed) driven by the three roles that touch
 * it, plus everything that must NOT be possible: a student moving their own
 * status, reading another student's paperwork, a teacher evaluating a stage they
 * do not supervise, a file that is not what it says it is, a transition the graph
 * forbids, a requirement skipped without a written override. Also configuration
 * (types), the history, the "needs attention" view, the deadline sweep and tenant
 * isolation.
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
const pdf = (label: string): string => Buffer.from(`%PDF-1.4\n% ${label}\n%%EOF`).toString('base64');

async function main(): Promise<void> {
  loadDotenv(process.cwd());
  // Log-only mail: approving a file now mails its professional supervisor a set-password link (feedback #520).
  process.env.MAIL_ENABLED = 'false';
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error('AUTH_SECRET must be set to run the internships-workflow e2e');

  const app = await NestFactory.create(TestBackendModule, { logger: false });
  const migrations = app.get(MigrationRunner);
  const repo = app.get(ControlPlaneRepo);
  const provisioning = app.get(ProvisioningService);
  const runtime = app.get(PluginRuntime);
  const db = app.get(Database);

  await migrations.runControlPlane();
  for (const [id, name] of [
    ['acme', 'Acme Institute'],
    ['globex', 'Globex Academy'],
  ] as const) {
    if (!(await repo.getTenant(id))) await provisioning.provisionTenant(id, name);
  }
  const plugins = [studentsPlugin, teachersPlugin, internshipsPlugin, documentsPlugin];
  for (const p of plugins) await runtime.register(p);
  for (const t of ['acme', 'globex']) await repo.updateSubscription(t, 'enterprise');
  for (const t of ['acme', 'globex']) {
    for (const p of plugins) {
      await repo.grantEntitlement(t, p.manifest.entitlement);
      await runtime.enableForTenant(t, p.manifest.id);
    }
    for (const tbl of ['internships__external_token', 'internships__logbook_entry', 'internships__document', 'internships__application', 'internships__internship', 'students__student', 'teachers__teacher']) {
      await db.tenantQueryForTenant(t, `DELETE FROM ${tbl}`);
    }
    await db.tenantQueryForTenant(t, `DELETE FROM internships__type WHERE code LIKE 'e2e-%'`);
  }

  // The professional supervisor's account this suite causes (every type gets one, feedback #520).
  const SUP_EMAIL = 'ben.salah@techcorp.tn';
  const dropSupervisorAccount = async () => {
    for (const u of await db.controlQuery<{ id: string }>(`SELECT id FROM users WHERE lower(email) = $1`, [SUP_EMAIL])) {
      await db.controlQuery(`DELETE FROM user_tenants WHERE user_id = $1`, [u.id]);
      await db.controlQuery(`DELETE FROM users WHERE id = $1`, [u.id]);
    }
  };
  await dropSupervisorAccount();

  const PORT = Number(process.env.E2E_INTERNSHIPS_WF_PORT ?? 4124);
  await app.listen(PORT);
  const B = `http://localhost:${PORT}`;
  const send = async (method: string, path: string, tok?: string, body?: unknown, extra: Record<string, string> = {}) => {
    const r = await fetch(`${B}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: `Bearer ${tok}` } : {}), ...extra },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    return { status: r.status, ok: r.ok, body: (await r.json().catch(() => ({}))) as any, headers: r.headers };
  };
  const fetchFile = async (path: string, tok: string, extra: Record<string, string> = {}) => {
    const r = await fetch(`${B}${path}`, { headers: { ...(tok ? { Authorization: `Bearer ${tok}` } : {}), ...extra } });
    return { status: r.status, headers: r.headers, buf: Buffer.from(await r.arrayBuffer()) };
  };
  const tok = (userId: string, email: string, tenantId: string, role: string) =>
    jwt.sign({ userId, email, tenantId, role }, secret, { algorithm: 'HS256', expiresIn: 3600 });
  const adminT = tok('wf-admin', 'admin@acme.test', 'acme', 'Admin');
  const managerT = tok('wf-manager', 'manager@acme.test', 'acme', 'Manager');
  const adaT = tok('wf-ada', 'ada@acme.test', 'acme', 'Student');
  const bobT = tok('wf-bob', 'bob@acme.test', 'acme', 'Student');
  const mentorT = tok('wf-mentor', 'mentor@acme.test', 'acme', 'Teacher');
  const otherT = tok('wf-other', 'other@acme.test', 'acme', 'Teacher');
  const globexAdminT = tok('wf-gadmin', 'admin@globex.test', 'globex', 'Admin');
  const plain = tok('wf-plain', 'acme@e2e.test', 'acme', '');

  const ada = (await send('POST', '/students', plain, { name: 'Ada Lovelace', email: 'ada@acme.test' })).body.student;
  const bob = (await send('POST', '/students', plain, { name: 'Bob Builder', email: 'bob@acme.test' })).body.student;
  const mentor = (await send('POST', '/teachers', plain, { name: 'Mentor One', email: 'mentor@acme.test' })).body.teacher;
  await send('POST', '/teachers', plain, { name: 'Other Teacher', email: 'other@acme.test' });

  // ==========================================================================
  // The period rule (default 4-6 months, every stage) is covered by e2e:internships and e2e:internships-pfe.
  // This suite drives the lifecycle with short stages, so the school widens its bounds for the run.
  await send('PUT', '/internships/settings', adminT, { durationMonths: { min: 0, max: 36 } });

  banner('1. Internship types (configuration)');
  const typesList = await send('GET', '/internships/types', adminT);
  const seeded = (typesList.body.types as any[]) ?? [];
  check('a new tenant starts with the seeded types (PFE, PFA, alternance…)', ['pfe', 'pfa', 'alternance', 'initiation', 'facultatif'].every((c) => seeded.some((t) => t.code === c)));
  check('seeded types carry NO invented minimum duration', seeded.every((t) => t.minWeeks === null && t.minHours === null));

  const typeBody = {
    code: 'e2e-pfe', label: 'E2E PFE', isDiploma: true,
    requiresConvention: true, requiresAcademicSupervisor: true, requiresCompanySupervisor: true,
    requiresLogbook: true, requiresReport: true, requiresDefense: true,
    minHours: 10, requiredDocuments: ['attestation-paiement'], completionDocuments: [],
  };
  const mk = await send('POST', '/internships/types', adminT, typeBody);
  check('Admin creates a type', mk.ok && mk.body.type?.code === 'e2e-pfe' && mk.body.type?.minHours === 10);
  const typeId = mk.body.type?.id as string;
  check('duplicate type code → 400', (await send('POST', '/internships/types', adminT, typeBody)).status === 400);
  check('invalid type code → 400', (await send('POST', '/internships/types', adminT, { ...typeBody, code: 'Bad Code!' })).status === 400);
  check('Manager cannot create a type → 403', (await send('POST', '/internships/types', managerT, { ...typeBody, code: 'e2e-m' })).status === 403);
  check('Student cannot create a type → 403', (await send('POST', '/internships/types', adaT, { ...typeBody, code: 'e2e-s' })).status === 403);
  check('Teacher cannot create a type → 403', (await send('POST', '/internships/types', mentorT, { ...typeBody, code: 'e2e-t' })).status === 403);
  const upd = await send('PATCH', `/internships/types/${typeId}`, adminT, { label: 'E2E PFE (edited)', legalReference: 'référence interne' });
  check('Admin edits a type', upd.ok && upd.body.type?.label === 'E2E PFE (edited)' && upd.body.type?.legalReference === 'référence interne');
  await send('POST', '/internships/types', adminT, { ...typeBody, code: 'e2e-inactive', isActive: false });
  const studentTypes = await send('GET', '/internships/types', adaT);
  check('a student sees only ACTIVE types', studentTypes.ok && (studentTypes.body.types as any[]).every((t) => t.isActive) && !(studentTypes.body.types as any[]).some((t) => t.code === 'e2e-inactive'));

  // ==========================================================================
  banner('2. Student declares a request (own record only)');
  const noType = await send('POST', '/internships/declare', adaT, { company: 'TechCorp', subject: 'X', startDate: iso(-1), endDate: iso(20) });
  check('declare without a type (types exist) → 400', noType.status === 400);
  const decl = await send('POST', '/internships/declare', adaT, {
    typeId, company: 'TechCorp', subject: 'Plateforme RH', startDate: iso(-1), endDate: iso(20), submit: true,
    studentId: bob.id, status: 'in-progress', supervisorTeacherId: mentor.id, // all must be ignored / refused
  });
  const stage = decl.body.internship;
  check('declare + submit → submitted', decl.ok && stage?.status === 'submitted');
  check('declare forces the caller\'s OWN student id (a forged studentId is ignored)', String(stage?.studentId) === String(ada.id));
  check('a forged supervisor is not accepted on declare', stage?.supervisorTeacherId === null);
  check('stage carries its type', stage?.typeCode === 'e2e-pfe');
  check('only staff can use POST /internships', (await send('POST', '/internships', adaT, { studentId: ada.id, company: 'x', subject: 'y', startDate: iso(0), endDate: iso(5) })).status === 403);

  // ==========================================================================
  banner('3. Authorization: what a student / teacher / stranger must NOT do');
  check('student cannot approve their own request → 403', (await send('POST', `/internships/${stage.id}/transition`, adaT, { status: 'approved' })).status === 403);
  check('student cannot set status via PATCH (ignored: not editable once submitted)', (await send('PATCH', `/internships/${stage.id}`, adaT, { status: 'in-progress', subject: 'hacked' })).status === 403);
  check('student cannot evaluate → 403', (await send('POST', `/internships/${stage.id}/evaluate`, adaT, { evaluationGrade: 20 })).status === 403);
  check('another student cannot read the request → 404', (await send('GET', `/internships/${stage.id}`, bobT)).status === 404);
  check('another student cannot read the overview → 404', (await send('GET', `/internships/${stage.id}/overview`, bobT)).status === 404);
  check('an unassigned teacher cannot read the request → 404', (await send('GET', `/internships/${stage.id}`, otherT)).status === 404);
  check('a teacher cannot move a status → 403/404', [403, 404].includes((await send('POST', `/internships/${stage.id}/transition`, mentorT, { status: 'approved' })).status));
  check('graph: submitted → closed is refused → 400', (await send('POST', `/internships/${stage.id}/transition`, adminT, { status: 'closed' })).status === 400);
  check('/internships/attention is staff only (teacher → 403)', (await send('GET', '/internships/attention', mentorT)).status === 403);
  check('/internships/sweep is staff only (student → 403)', (await send('POST', '/internships/sweep', adaT, {})).status === 403);
  const adaStats = await send('GET', '/internships/stats', adaT);
  check('student stats cover only their own stage', adaStats.ok && adaStats.body.stats?.total === 1);

  // ==========================================================================
  banner('4. Approval chains to agreement_pending; requirements are named');
  check('reject needs a written reason → 400', (await send('POST', `/internships/${stage.id}/transition`, adminT, { status: 'rejected' })).status === 400);
  const appr = await send('POST', `/internships/${stage.id}/transition`, adminT, { status: 'approved' });
  check('approve → chains to agreement_pending (paperwork missing)', appr.ok && appr.body.internship?.status === 'agreement_pending');
  const req1 = await send('GET', `/internships/${stage.id}/requirements`, adminT);
  const keys1 = ((req1.body.requirements?.requirements as any[]) ?? []).filter((r) => !r.met).map((r) => r.key);
  check('missing: academic supervisor, company supervisor, convention, payment certificate', ['academic_supervisor', 'company_supervisor', 'convention', 'document:attestation-paiement'].every((k) => keys1.includes(k)));
  const ov = await send('GET', `/internships/${stage.id}/overview`, adaT);
  check('student next action is "upload the convention"', ov.ok && ov.body.nextAction?.code === 'upload_convention');
  const forceNoReason = await send('POST', `/internships/${stage.id}/transition`, adminT, { status: 'ready', override: true });
  check('override without a reason → 400', forceNoReason.status === 400);
  const noOverride = await send('POST', `/internships/${stage.id}/transition`, adminT, { status: 'ready' });
  check('ready is refused while requirements are unmet → 400 "requirements not met"', noOverride.status === 400 && /requirements not met/.test(JSON.stringify(noOverride.body)));
  check('student cannot override → still 403', (await send('POST', `/internships/${stage.id}/transition`, adaT, { status: 'ready', override: true, reason: 'please' })).status === 403);

  // ==========================================================================
  banner('5. Paperwork: file safety, ownership, auto-advance to ready');
  const text = await send('POST', `/internships/${stage.id}/documents`, adaT, { kind: 'convention', filename: 'convention.pdf', base64: Buffer.from('just some text').toString('base64') });
  check('a text file renamed .pdf is rejected → 400', text.status === 400);
  const html = await send('POST', `/internships/${stage.id}/documents`, adaT, { kind: 'convention', filename: 'x.pdf', base64: Buffer.from('<script>alert(1)</script>').toString('base64') });
  check('an HTML payload is rejected → 400', html.status === 400);
  check('a stranger cannot upload to this stage → 404', (await send('POST', `/internships/${stage.id}/documents`, bobT, { kind: 'convention', filename: 'c.pdf', base64: pdf('x') })).status === 404);
  const conv = await send('POST', `/internships/${stage.id}/documents`, adaT, { kind: 'convention', filename: 'convention-signée.pdf', base64: pdf('convention') });
  check('the student uploads the signed convention', conv.ok && conv.body.kind === 'convention');
  const ins = await send('POST', `/internships/${stage.id}/documents`, adaT, { kind: 'attestation-paiement', filename: 'paiement.pdf', base64: pdf('paiement') });
  check('the student uploads the insurance certificate', ins.ok);
  const docId = conv.body.id as string;
  const own = await fetchFile(`/internships/documents/${docId}/file`, adaT);
  check('owner downloads the file as application/pdf + nosniff', own.status === 200 && own.headers.get('content-type') === 'application/pdf' && own.headers.get('x-content-type-options') === 'nosniff');
  check('another student cannot download the file by id → 404 (no IDOR)', (await fetchFile(`/internships/documents/${docId}/file`, bobT)).status === 404);
  check('an unassigned teacher cannot download the file by id → 404', (await fetchFile(`/internships/documents/${docId}/file`, otherT)).status === 404);
  check('another student cannot delete the document → 404', (await send('DELETE', `/internships/documents/${docId}`, bobT)).status === 404);
  check('another student cannot sign it → 404', (await send('POST', `/internships/${stage.id}/documents/${docId}/sign`, bobT, {})).status === 404);

  // Admin completes the supervisors; the last missing piece promotes the stage by itself.
  const sup = await send('PATCH', `/internships/${stage.id}`, adminT, {
    supervisorTeacherId: mentor.id, professionalSupervisorName: 'M. Ben Salah', professionalSupervisorEmail: SUP_EMAIL,
  });
  const supAccount = await repo.getUserByEmail(SUP_EMAIL);
  check('a non-PFE file’s professional supervisor gets an account too (feedback #520)', !!supAccount
    && (await db.tenantQueryForTenant<{ u: string | null }>('acme', `SELECT company_supervisor_user_id AS u FROM internships__internship WHERE id = $1`, [stage.id]))[0]?.u === supAccount.id);
  const dir = await send('GET', '/internships/company-supervisors', adminT);
  const dirLine = ((dir.body.supervisors as any[]) ?? []).find((x) => x.email === SUP_EMAIL);
  check('…listed for staff with its account and no file left to provision', dir.ok && dirLine?.userId === supAccount?.id && dirLine?.missingInternshipIds?.length === 0 && dirLine?.name === 'M. Ben Salah'
    && JSON.stringify(dirLine?.internshipIds) === JSON.stringify([String(stage.id)]));
  check('a teacher cannot read the supervisors directory → 403', (await send('GET', '/internships/company-supervisors', mentorT)).status === 403);
  check('a student cannot create supervisor accounts → 403', (await send('POST', '/internships/company-supervisors/accounts', adaT, {})).status === 403);
  // A file approved while accounts were not created for its type: the link is gone, staff catch up.
  await db.tenantQueryForTenant('acme', `UPDATE internships__internship SET company_supervisor_user_id = NULL WHERE id = $1`, [stage.id]);
  const missing = ((await send('GET', '/internships/company-supervisors', adminT)).body.supervisors as any[]).find((x) => x.email === SUP_EMAIL);
  const catchUp = await send('POST', '/internships/company-supervisors/accounts', adminT, {});
  check('staff create the missing accounts: the known e-mail is linked, not duplicated', missing?.missingInternshipIds?.length === 1 && catchUp.ok && catchUp.body.linked === 1 && catchUp.body.created === 0
    && (await db.controlQuery<{ n: number }>(`SELECT count(*)::int AS n FROM users WHERE lower(email) = $1`, [SUP_EMAIL]))[0].n === 1);
  check('Admin assigns the academic + company supervisors', sup.ok && sup.body.internship?.supervisorTeacherId === String(mentor.id));
  check('paperwork + supervisors complete → stage promoted to ready automatically', sup.body.internship?.status === 'ready');

  // ==========================================================================
  banner('6. Deadline sweep starts a ready stage on its start date');
  const sweep = await send('POST', '/internships/sweep', adminT, {});
  check('sweep reports one stage started', sweep.ok && sweep.body.started >= 1);
  const afterSweep = await send('GET', `/internships/${stage.id}`, adminT);
  check('stage is now in-progress', afterSweep.body.internship?.status === 'in-progress');
  const sweep2 = await send('POST', '/internships/sweep', adminT, {});
  check('sweep is idempotent (nothing more to start)', sweep2.ok && sweep2.body.started === 0);

  // ==========================================================================
  banner('7. Logbook: submit, send back, correct, approve — and the hours gate');
  const e1 = await send('POST', `/internships/${stage.id}/logbook`, adaT, { weekNumber: 1, startDate: iso(-1), endDate: iso(-1), tasksSummary: 'Mise en place', skillsUsed: 'SQL', hoursLogged: 6 });
  check('student logs week 1', e1.ok && e1.body.entry?.status === 'submitted');
  check('hours above a week (169) are refused → 400', (await send('POST', `/internships/${stage.id}/logbook`, adaT, { weekNumber: 9, startDate: iso(0), endDate: iso(0), tasksSummary: 'x', skillsUsed: 'y', hoursLogged: 169 })).status === 400);
  check('a week outside the internship dates is refused → 400', (await send('POST', `/internships/${stage.id}/logbook`, adaT, { weekNumber: 9, startDate: iso(-400), endDate: iso(-399), tasksSummary: 'x', skillsUsed: 'y', hoursLogged: 5 })).status === 400);
  check('an unassigned teacher cannot review → 404', (await send('PATCH', `/internships/${stage.id}/logbook/${e1.body.entry.id}/review`, otherT, { status: 'approved' })).status === 404);
  const back = await send('PATCH', `/internships/${stage.id}/logbook/${e1.body.entry.id}/review`, mentorT, { status: 'needs_revision', supervisorFeedback: 'Précisez les tâches' });
  check('the assigned teacher sends the entry back', back.ok && back.body.entry?.status === 'needs_revision');
  const ovBack = await send('GET', `/internships/${stage.id}/overview`, adaT);
  check('student next action is "fix the logbook"', ovBack.body.nextAction?.code === 'fix_logbook');
  const fix = await send('PATCH', `/internships/${stage.id}/logbook/${e1.body.entry.id}`, adaT, { tasksSummary: 'Mise en place de la base', hoursLogged: 6 });
  check('student corrects it → resubmitted', fix.ok && fix.body.entry?.status === 'submitted');
  check('an approved/unsent entry cannot be edited (only needs_revision)', (await send('PATCH', `/internships/${stage.id}/logbook/${e1.body.entry.id}`, adaT, { hoursLogged: 7 })).status === 400);
  check('the review id must belong to THIS stage (wrong stage → 404)', (await send('PATCH', `/internships/${stage.id}/logbook/00000000-0000-4000-8000-000000000000/review`, mentorT, { status: 'approved' })).status === 404);
  await send('PATCH', `/internships/${stage.id}/logbook/${e1.body.entry.id}/review`, mentorT, { status: 'approved' });
  const tooEarly = await send('POST', `/internships/${stage.id}/transition`, adminT, { status: 'completed' });
  check('completed refused: only 6 validated hours of the 10 required → 400', tooEarly.status === 400 && /min_hours/.test(JSON.stringify(tooEarly.body)));
  const e2 = await send('POST', `/internships/${stage.id}/logbook`, adaT, { weekNumber: 2, startDate: iso(0), endDate: iso(0), tasksSummary: 'Développement', skillsUsed: 'TS', hoursLogged: 6 });
  await send('PATCH', `/internships/${stage.id}/logbook/${e2.body.entry.id}/review`, adminT, { status: 'approved' });
  const done = await send('POST', `/internships/${stage.id}/transition`, adminT, { status: 'completed' });
  check('12 validated hours ≥ 10 → completed', done.ok && done.body.internship?.status === 'completed');
  check('a bare status change to "evaluated" (no grade) is refused → 400', (await send('POST', `/internships/${stage.id}/transition`, adminT, { status: 'evaluated' })).status === 400);

  // ==========================================================================
  banner('8. Evaluation needs the report and a held defense; supervision notes stay internal');
  const evalEarly = await send('POST', `/internships/${stage.id}/evaluate`, mentorT, { evaluationGrade: 16, validated: true });
  check('evaluation refused without report / defense → 400', evalEarly.status === 400 && /report/.test(JSON.stringify(evalEarly.body)));
  check('report: a non-PDF/DOCX is refused → 400', (await send('PUT', `/internships/${stage.id}/report`, adaT, { filename: 'r.png', base64: Buffer.from('89504e470d0a1a0a', 'hex').toString('base64') })).status === 400);
  const rep = await send('PUT', `/internships/${stage.id}/report`, adaT, { filename: 'rapport.pdf', base64: pdf('rapport') });
  check('student uploads the report', rep.ok && rep.body.reportSubmitted === true);
  const defPatch = await send('PATCH', `/internships/${stage.id}`, adminT, { defenseDate: `${iso(-1)}T10:00:00Z`, defenseLocation: 'Salle B12', defenseJury: 'Pr. A, Pr. B' });
  check('Admin schedules the defense', defPatch.ok && defPatch.body.internship?.defenseLocation === 'Salle B12');
  check('student cannot schedule a defense → 403', (await send('PATCH', `/internships/${stage.id}`, adaT, { defenseDate: `${iso(5)}T10:00:00Z` })).status === 403);
  const note = await send('POST', `/internships/${stage.id}/notes`, mentorT, { text: 'Réunion de suivi : bon avancement', category: 'meeting' });
  check('the assigned teacher records a supervision note', note.ok);
  check('an unassigned teacher cannot add a note → 404', (await send('POST', `/internships/${stage.id}/notes`, otherT, { text: 'x' })).status === 404);
  check('a student cannot add a note → 403', (await send('POST', `/internships/${stage.id}/notes`, adaT, { text: 'x' })).status === 403);
  const ev = await send('POST', `/internships/${stage.id}/evaluate`, mentorT, { evaluationGrade: 16, validated: true });
  check('assigned teacher evaluates → evaluated', ev.ok && ev.body.internship?.status === 'evaluated' && ev.body.internship?.evaluationGrade === 16);
  check('an unassigned teacher cannot evaluate → 404', (await send('POST', `/internships/${stage.id}/evaluate`, otherT, { evaluationGrade: 1 })).status === 404);
  const evTeacher = await send('GET', `/internships/${stage.id}/events`, mentorT);
  const evStudent = await send('GET', `/internships/${stage.id}/events`, adaT);
  check('the teacher sees the supervision note in the history', (evTeacher.body.events as any[]).some((e) => e.kind === 'note'));
  check('the student never sees internal notes', !(evStudent.body.events as any[]).some((e) => e.kind === 'note'));
  check('the student never sees who acted (actor hidden)', (evStudent.body.events as any[]).every((e) => e.actorName === null));
  const evAdmin = await send('GET', `/internships/${stage.id}/events`, adminT);
  const kinds = (evAdmin.body.events as any[]).map((e) => e.kind);
  check('history records created, status changes, documents, supervisors, evaluation', ['created', 'status_changed', 'document_added', 'supervisor_changed', 'evaluated', 'defense_scheduled'].every((k) => kinds.includes(k)));
  check('history shows WHO moved the stage and automatic steps as system', (evAdmin.body.events as any[]).some((e) => e.actorName === 'admin@acme.test') && (evAdmin.body.events as any[]).some((e) => e.actorRole === 'System'));

  // ==========================================================================
  banner('9. Close; closed is final');
  const closed = await send('POST', `/internships/${stage.id}/transition`, adminT, { status: 'closed' });
  check('evaluated → closed', closed.ok && closed.body.internship?.status === 'closed');
  check('a closed stage can no longer be edited → 400', (await send('PATCH', `/internships/${stage.id}`, adminT, { subject: 'late edit' })).status === 400);
  check('a closed stage cannot be deleted → 400', (await send('DELETE', `/internships/${stage.id}`, adminT)).status === 400);
  check('no document can be added to a closed stage → 400', (await send('POST', `/internships/${stage.id}/documents`, adminT, { kind: 'autre', filename: 'a.pdf', base64: pdf('late') })).status === 400);
  check('closed has no further transitions', (await send('POST', `/internships/${stage.id}/transition`, adminT, { status: 'in-progress' })).status === 400);

  // ==========================================================================
  banner('10. Student withdraws; override is recorded; dates need a reason once started');
  const s2 = (await send('POST', '/internships/declare', bobT, { typeId, company: 'Ooredoo', subject: 'Réseau', startDate: iso(30), endDate: iso(60), submit: true })).body.internship;
  check('second student request is submitted', s2?.status === 'submitted' && String(s2.studentId) === String(bob.id));
  // QA L17: the student WITHDRAWS (→ withdrawn); cancelling is the office's.
  check('a student cannot CANCEL (only withdraw) → 403', (await send('POST', `/internships/${s2.id}/transition`, bobT, { status: 'cancelled', reason: 'x' })).status === 403);
  check('another student cannot withdraw it → 404', (await send('POST', `/internships/${s2.id}/transition`, adaT, { status: 'withdrawn' })).status === 404);
  check('the office cannot withdraw a request in the student\'s place → 403', (await send('POST', `/internships/${s2.id}/transition`, adminT, { status: 'withdrawn' })).status === 403);

  const s3 = (await send('POST', '/internships', adminT, { studentId: ada.id, company: 'Orange', subject: 'Cloud', startDate: iso(-3), endDate: iso(40), typeId })).body.internship;
  // QA L6: a staff-created file goes through validation like a request — never straight to « planned ».
  check('a staff-created stage starts in validation (submitted)', s3?.status === 'submitted');
  const s3ok = await send('POST', `/internships/${s3.id}/transition`, adminT, { status: 'approved' });
  check('the office approves it; paperwork missing → waiting for the agreement', s3ok.ok && s3ok.body.internship?.status === 'agreement_pending');
  const forced = await send('POST', `/internships/${s3.id}/transition`, adminT, { status: 'in-progress', override: true, reason: 'Démarrage anticipé accordé par la direction' });
  check('Admin overrides missing requirements with a written reason', forced.ok && forced.body.internship?.status === 'in-progress');
  const ev3 = await send('GET', `/internships/${s3.id}/events`, adminT);
  check('the override is recorded with its reason and what was missing', (ev3.body.events as any[]).some((e) => e.kind === 'override' && /anticipé/.test(e.reason ?? '') && Array.isArray(e.details?.missing) && e.details.missing.length > 0));
  check('a Manager can move a stage (suspend with a reason)', (await send('POST', `/internships/${s3.id}/transition`, managerT, { status: 'suspended', reason: 'Pause' })).ok);
  const resumed = await send('POST', `/internships/${s3.id}/transition`, adminT, { status: 'in-progress', override: true, reason: 'Reprise validée' });
  check('suspended → in-progress (resume)', resumed.ok);
  check('changing dates of a started stage without a reason → 400', (await send('PATCH', `/internships/${s3.id}`, adminT, { endDate: iso(55) })).status === 400);
  const ext = await send('PATCH', `/internships/${s3.id}`, adminT, { endDate: iso(55), reason: 'Prolongation de 2 semaines accordée' });
  check('extension with a reason is accepted', ext.ok && ext.body.internship?.endDate === iso(55));

  // The office's three decisions on a file (validate, report a problem, cancel): « report a problem »
  // reaches the student without touching the status, except a request under validation goes back for changes.
  check('a student cannot report a problem → 403', (await send('POST', `/internships/${s3.id}/problem`, adaT, { message: 'x' })).status === 403);
  check('a teacher cannot report a problem → 403/404', [403, 404].includes((await send('POST', `/internships/${s3.id}/problem`, mentorT, { message: 'x' })).status));
  check('a problem needs a message → 400', (await send('POST', `/internships/${s3.id}/problem`, adminT, { message: '  ' })).status === 400);
  const prob = await send('POST', `/internships/${s3.id}/problem`, managerT, { message: 'La convention n’est pas signée par l’entreprise.' });
  check('staff report a problem on a running stage: status untouched', prob.ok && prob.body.sentBack === false
    && (await send('GET', `/internships/${s3.id}`, adminT)).body.internship?.status === 'in-progress');
  const evProbStudent = await send('GET', `/internships/${s3.id}/events`, adaT);
  check('the student reads the problem in the history, with its words', (evProbStudent.body.events as any[]).some((e) => e.kind === 'problem_reported' && /convention/.test(e.reason ?? '')));
  const evExt = await send('GET', `/internships/${s3.id}/events`, adminT);
  check('the extension is in the history with old and new dates', (evExt.body.events as any[]).some((e) => e.kind === 'dates_changed' && e.details?.from?.endDate === iso(40) && e.details?.to?.endDate === iso(55)));
  const ch = await send('PATCH', `/internships/${s3.id}`, adminT, { supervisorTeacherId: mentor.id, reason: 'Affectation' });
  check('assigning a supervisor is recorded', ch.ok && (await send('GET', `/internships/${s3.id}/events`, adminT)).body.events.some((e: any) => e.kind === 'supervisor_changed'));

  // ==========================================================================
  banner('11. "Needs attention" and the dashboard');
  const att = await send('GET', '/internships/attention', adminT);
  check('attention returns counts per flag', att.ok && typeof att.body.attention?.counts?.pending_review === 'number');
  check('the pending request of the second student is flagged "pending_review"', (att.body.attention?.items as any[]).some((i) => String(i.internshipId) === String(s2.id) && i.flags.includes('pending_review')));
  const dash = await send('GET', '/internships/dashboard', adminT);
  check('dashboard exposes exact status counts + pipeline', dash.ok && dash.body.dashboard?.internships?.byStatusAll?.closed === 1 && dash.body.dashboard?.internships?.pipeline >= 1);
  check('legacy four-bucket view still present', typeof dash.body.dashboard?.internships?.byStatus?.completed === 'number');
  check('a student cannot read the school dashboard → 403', (await send('GET', '/internships/dashboard', adaT)).status === 403);

  // ==========================================================================
  banner('11b. Archive: staff file away any dossier, any status, and restore it (feedback #509)');
  check('a student cannot archive their own request → 403', (await send('POST', `/internships/${s2.id}/archive`, bobT, { archived: true })).status === 403);
  check('a teacher cannot archive a stage → 403/404', [403, 404].includes((await send('POST', `/internships/${s2.id}/archive`, mentorT, { archived: true })).status));
  check('archived must be a boolean → 400', (await send('POST', `/internships/${s2.id}/archive`, adminT, { archived: 'yes' })).status === 400);
  const arch = await send('POST', `/internships/${s2.id}/archive`, adminT, { archived: true });
  check('Admin archives a SUBMITTED request (any status) and its status is untouched', arch.ok && !!arch.body.internship?.archivedAt && arch.body.internship?.status === 'submitted');
  check('archiving twice is a no-op, still archived', (await send('POST', `/internships/${s2.id}/archive`, adminT, { archived: true })).body.internship?.archivedAt === arch.body.internship.archivedAt);
  const listArch = await send('GET', '/internships', adminT);
  check('the list still returns it, flagged archivedAt', (listArch.body.internships as any[]).some((i) => String(i.id) === String(s2.id) && i.archivedAt));
  const attArch = await send('GET', '/internships/attention', adminT);
  check('an archived file leaves « needs attention »', !(attArch.body.attention?.items as any[]).some((i) => String(i.internshipId) === String(s2.id)));
  const evArch = await send('GET', `/internships/${s2.id}/events`, adminT);
  check('archiving is in the history with who did it', (evArch.body.events as any[]).some((e) => e.kind === 'archived' && e.actorRole === 'Admin'));
  const unarch = await send('POST', `/internships/${s2.id}/archive`, managerT, { archived: false });
  check('a Manager restores it; status still submitted', unarch.ok && unarch.body.internship?.archivedAt === null && unarch.body.internship?.status === 'submitted');
  check('restoring is in the history', (await send('GET', `/internships/${s2.id}/events`, adminT)).body.events.some((e: any) => e.kind === 'unarchived'));
  const probBack = await send('POST', `/internships/${s2.id}/problem`, adminT, { message: 'Le sujet est trop vague, précisez-le.' });
  // QA L16: sent back = « À corriger » (returned), distinct from a draft never submitted.
  check('a problem on a request under validation sends it back to the student (→ returned)', probBack.ok && probBack.body.sentBack === true
    && (await send('GET', `/internships/${s2.id}`, adminT)).body.internship?.status === 'returned');

  // ==========================================================================
  banner('12. Types in use cannot be deleted; tenant isolation');
  check('deleting a type that is in use → 400 (deactivate instead)', (await send('DELETE', `/internships/types/${typeId}`, adminT)).status === 400);
  const spare = (await send('POST', '/internships/types', adminT, { ...typeBody, code: 'e2e-spare' })).body.type;
  check('an unused type can be deleted', (await send('DELETE', `/internships/types/${spare.id}`, adminT)).ok);
  check('another tenant cannot read this stage → 404', (await send('GET', `/internships/${stage.id}`, globexAdminT)).status === 404);
  const gTypes = await send('GET', '/internships/types', globexAdminT);
  check('another tenant does not see this tenant\'s custom types', gTypes.ok && !(gTypes.body.types as any[]).some((t) => t.code === 'e2e-pfe'));
  check('no token → 401', (await send('GET', '/internships/types')).status === 401);
  check('a stage cannot be created with an unknown type → 404/400', [400, 404].includes((await send('POST', '/internships', adminT, { studentId: ada.id, company: 'x', subject: 'y', startDate: iso(0), endDate: iso(3), typeId: '999999' })).status));

  // ==========================================================================
  banner('13. External supervisor link (public: no sign-in, tenant from the host)');
  const PUBLIC = { 'X-Tenant-Code': 'acme' };
  const w1 = (await send('POST', `/internships/${s3.id}/logbook`, adaT, { weekNumber: 1, startDate: iso(-2), endDate: iso(-2), tasksSummary: 'Veille technologique', skillsUsed: 'Cloud', hoursLogged: 7 })).body.entry;
  const w2 = (await send('POST', `/internships/${s3.id}/logbook`, adaT, { weekNumber: 2, startDate: iso(-1), endDate: iso(-1), tasksSummary: 'Déploiement', skillsUsed: 'CI', hoursLogged: 7 })).body.entry;
  const lbLink = (await send('POST', `/internships/${s3.id}/magic-link`, adminT, { email: 'dg@orange.tn', purpose: 'logbook_review' })).body;
  check('another student cannot mint a link for this stage → 404', (await send('POST', `/internships/${s3.id}/magic-link`, bobT, { email: 'x@y.tn', purpose: 'logbook_review' })).status === 404);
  const prevLb = await send('GET', `/internships/external/access/${lbLink.token}`, undefined, undefined, PUBLIC);
  check('logbook link: the preview lists the entries to review and nothing else', prevLb.ok && prevLb.body.entries?.length === 2 && prevLb.body.documents === undefined);
  const rv1 = await send('POST', `/internships/external/access/${lbLink.token}/execute`, undefined, { action: 'review_logbook', entryId: w1.id, status: 'approved', supervisorFeedback: 'Très bien' }, PUBLIC);
  const rv2 = await send('POST', `/internships/external/access/${lbLink.token}/execute`, undefined, { action: 'review_logbook', entryId: w2.id, status: 'needs_revision', supervisorFeedback: 'Détaillez' }, PUBLIC);
  check('one logbook link reviews several entries (not consumed by the first)', rv1.ok && rv2.ok);
  const lbAfter = await send('GET', `/internships/${s3.id}/logbook`, adminT);
  check('the reviews landed on the entries', (lbAfter.body.entries as any[]).find((e) => e.id === w1.id)?.status === 'approved' && (lbAfter.body.entries as any[]).find((e) => e.id === w2.id)?.supervisorFeedback === 'Détaillez');
  check('a logbook link cannot sign an agreement (purpose mismatch) → 400', (await send('POST', `/internships/external/access/${lbLink.token}/execute`, undefined, { action: 'sign_convention', documentId: '1', signedBy: 'X' }, PUBLIC)).status === 400);
  const foreign = ((await send('GET', `/internships/${stage.id}/logbook`, adminT)).body.entries as any[])[0];
  check('an entry of ANOTHER internship cannot be reviewed through this link', foreign && [400, 404].includes((await send('POST', `/internships/external/access/${lbLink.token}/execute`, undefined, { action: 'review_logbook', entryId: foreign.id, status: 'approved' }, PUBLIC)).status));
  check('a made-up token → 400', (await send('GET', '/internships/external/access/not-a-token', undefined, undefined, PUBLIC)).status === 400);

  const cdoc = (await send('POST', `/internships/${s3.id}/documents`, adaT, { kind: 'convention', filename: 'convention.pdf', base64: pdf('convention-s3') })).body;
  const cvLink = (await send('POST', `/internships/${s3.id}/magic-link`, adminT, { email: 'dg@orange.tn', purpose: 'convention_sign' })).body;
  const prevCv = await send('GET', `/internships/external/access/${cvLink.token}`, undefined, undefined, PUBLIC);
  check('agreement link: the preview lists the agreement, not the logbook', prevCv.ok && prevCv.body.documents?.length === 1 && prevCv.body.entries === undefined);
  const dl = await fetchFile(`/internships/external/access/${cvLink.token}/documents/${cdoc.id}`, '', PUBLIC);
  check('the supervisor can read the agreement before signing it (PDF, nosniff)', dl.status === 200 && dl.headers.get('content-type') === 'application/pdf' && dl.headers.get('x-content-type-options') === 'nosniff');
  check('a logbook link cannot download documents → 400', (await fetchFile(`/internships/external/access/${lbLink.token}/documents/${cdoc.id}`, '', PUBLIC)).status === 400);
  const sg = await send('POST', `/internships/external/access/${cvLink.token}/execute`, undefined, { action: 'sign_convention', documentId: cdoc.id, signedBy: 'M. Directeur Orange' }, PUBLIC);
  check('the company signs the agreement', sg.ok);
  check('a signature link works once → 400 on reuse', (await send('POST', `/internships/external/access/${cvLink.token}/execute`, undefined, { action: 'sign_convention', documentId: cdoc.id, signedBy: 'Encore' }, PUBLIC)).status === 400);
  const docsAfter = await send('GET', `/internships/${s3.id}/documents`, adminT);
  check('the signature is recorded on the document', (docsAfter.body.documents as any[]).some((d) => d.id === cdoc.id && d.signedBy === 'M. Directeur Orange'));

  // ==========================================================================
  banner('Internships workflow — E2E');
  const failed = Object.entries(results).filter(([, ok]) => !ok).map(([k]) => k);
  const allPass = failed.length === 0;
  console.log(allPass ? `\nALL ${Object.keys(results).length} CHECKS PASSED ✅` : `\nSOME CHECKS FAILED ❌ (${failed.length})`);
  await dropSupervisorAccount();
  await app.close();
  process.exit(allPass ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
