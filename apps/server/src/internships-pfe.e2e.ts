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
} from '@eduscola/core';
import studentsPlugin from '@eduscola/plugin-students';
import teachersPlugin from '@eduscola/plugin-teachers';
import internshipsPlugin from '@eduscola/plugin-internships';
import documentsPlugin from '@eduscola/plugin-documents';
import * as jwt from 'jsonwebtoken';
import { GatewayModule } from '../../gateway/src/gateway.module';

/* eslint-disable no-console */
/**
 * Internships PFE workflow end-to-end suite (contracts/internship-pfe.ts).
 *
 * One PFE dossier through the five phases, driven by every role that touches it:
 * document review → assignment letter; PFE form (period rule, speciality copied)
 * → company-supervisor account with a set-password link; dual matching under a
 * transactional teacher quota; daily journal → progress → company authorization
 * → mid-term defense; final report gate → jury PV own-row edits → Admin lock.
 * Plus what must NOT be possible, the audit trail, and tenant isolation.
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
/** start + n months − 1 day (the inclusive end of an n-month stage). */
const endAfterMonths = (start: string, n: number): string => {
  const d = new Date(`${start}T00:00:00Z`);
  const e = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, d.getUTCDate()));
  return new Date(e.getTime() - 86400000).toISOString().slice(0, 10);
};
const pdf = (label: string): string => Buffer.from(`%PDF-1.4\n% ${label}\n%%EOF`).toString('base64');

const PFE_TABLES = [
  'internships__pv_jury', 'internships__pv', 'internships__defense', 'internships__milestone', 'internships__supervision_request',
  'internships__event', 'internships__external_token', 'internships__logbook_entry', 'internships__document', 'internships__application',
  'internships__internship', 'internships__teacher_quota', 'internships__settings', 'students__student', 'teachers__teacher',
];

async function main(): Promise<void> {
  loadDotenv(process.cwd());
  // Log-only mail: the suite reads what WOULD have been sent, nothing leaves the box.
  process.env.MAIL_ENABLED = 'false';
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error('AUTH_SECRET must be set to run the internships-pfe e2e');

  const app = await NestFactory.create(TestBackendModule, { logger: false, bodyParser: false });
  // As the real gateway (main.ts) — the default 100 kB parser would answer the size probe instead of the plugin.
  app.use(json({ limit: '5mb' }));
  const migrations = app.get(MigrationRunner);
  const repo = app.get(ControlPlaneRepo);
  const provisioning = app.get(ProvisioningService);
  const runtime = app.get(PluginRuntime);
  const db = app.get(Database);
  const mail = app.get(MailService);

  await migrations.runControlPlane();
  for (const [id, name] of [['acme', 'Acme Institute'], ['globex', 'Globex Academy']] as const) {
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
    for (const tbl of PFE_TABLES) await db.tenantQueryForTenant(t, `DELETE FROM ${tbl}`);
    await db.tenantQueryForTenant(t, `DELETE FROM internships__type WHERE code LIKE 'e2e-%'`);
    await db.tenantQueryForTenant(t, `DELETE FROM internships__document_type WHERE code LIKE 'e2e-%'`);
  }

  const run = Date.now().toString(36);
  const supEmail = `sup-${run}@company.test`;
  const createdUsers: string[] = [];

  const PORT = Number(process.env.E2E_INTERNSHIPS_PFE_PORT ?? 4126);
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
  const fetchFile = async (path: string, tok: string) => {
    const r = await fetch(`${B}${path}`, { headers: { Authorization: `Bearer ${tok}` } });
    return { status: r.status, buf: Buffer.from(await r.arrayBuffer()) };
  };
  const tok = (userId: string, email: string, tenantId: string, role: string) =>
    jwt.sign({ userId, email, tenantId, role }, secret, { algorithm: 'HS256', expiresIn: 3600 });
  const adminT = tok('pfe-admin', 'admin@acme.test', 'acme', 'Admin');
  const managerT = tok('pfe-manager', 'manager@acme.test', 'acme', 'Manager');
  const adaT = tok('pfe-ada', 'ada@acme.test', 'acme', 'Student');
  const bobT = tok('pfe-bob', 'bob@acme.test', 'acme', 'Student');
  const mentorT = tok('pfe-mentor', 'mentor@acme.test', 'acme', 'Teacher');
  const otherT = tok('pfe-other', 'other@acme.test', 'acme', 'Teacher');
  const thirdT = tok('pfe-third', 'third@acme.test', 'acme', 'Teacher');
  const globexAdminT = tok('pfe-gadmin', 'admin@globex.test', 'globex', 'Admin');
  const plain = tok('pfe-plain', 'acme@e2e.test', 'acme', '');

  try {
    await (await send('POST', '/students', plain, { name: 'Ada Lovelace', email: 'ada@acme.test', specialization: 'Génie logiciel' }));
    const bob = (await send('POST', '/students', plain, { name: 'Bob Builder', email: 'bob@acme.test' })).body.student;
    const cyd = (await send('POST', '/students', plain, { name: 'Cyd Charisse', email: 'cyd@acme.test' })).body.student;
    const mentor = (await send('POST', '/teachers', plain, { name: 'Mentor One', email: 'mentor@acme.test' })).body.teacher;
    const other = (await send('POST', '/teachers', plain, { name: 'Other Teacher', email: 'other@acme.test' })).body.teacher;
    await send('POST', '/teachers', plain, { name: 'Third Teacher', email: 'third@acme.test' });

    // ========================================================================
    banner('1. Tenant settings');
    const s0 = await send('GET', '/internships/settings', adminT);
    check('defaults: 4–6 months, threshold 60, phases on', s0.ok && s0.body.settings?.durationMonths?.min === 4 && s0.body.settings?.durationMonths?.max === 6 && s0.body.settings?.midTermThresholdPct === 60 && s0.body.settings?.phases?.pv === true);
    check('min > max is refused → 400', (await send('PUT', '/internships/settings', adminT, { durationMonths: { min: 7, max: 6 } })).status === 400);
    check('a Manager cannot change settings → 403', (await send('PUT', '/internships/settings', managerT, { midTermThresholdPct: 10 })).status === 403);
    check('a Teacher cannot read settings → 403', (await send('GET', '/internships/settings', mentorT)).status === 403);
    const s1 = await send('PUT', '/internships/settings', adminT, { defaultTeacherQuota: 1, journal: { defaultDailyHours: 7 } });
    check('Admin patches settings (deep merge keeps siblings)', s1.ok && s1.body.settings?.defaultTeacherQuota === 1 && s1.body.settings?.journal?.defaultDailyHours === 7 && s1.body.settings?.journal?.companyMayValidate === false);

    // ========================================================================
    banner('2. Document types (configuration)');
    const dts = await send('GET', '/internships/document-types', adaT);
    const dtList = (dts.body.documentTypes as any[]) ?? [];
    check('built-ins are listed, generated ones flagged', dtList.some((d) => d.code === 'lettre-affectation' && d.generated) && dtList.some((d) => d.code === 'cahier-charges' && !d.generated));
    const dtNew = await send('POST', '/internships/document-types', adminT, { code: 'e2e-attestation-banque', label: 'Attestation bancaire', formats: ['pdf'], maxMb: 1 });
    check('Admin adds a custom document type', dtNew.ok && dtNew.body.documentType?.code === 'e2e-attestation-banque' && dtNew.body.documentType?.builtIn === false);
    check('a Student cannot add one → 403', (await send('POST', '/internships/document-types', adaT, { code: 'e2e-x', label: 'X' })).status === 403);
    check('a built-in cannot be deleted → 400', (await send('DELETE', '/internships/document-types/convention', adminT)).status === 400);
    check('a type naming an unknown document is refused → 400',
      (await send('POST', '/internships/types', adminT, { code: 'e2e-bad', label: 'Bad', requiredDocuments: ['no-such-doc'] })).status === 400);

    const typeRes = await send('POST', '/internships/types', adminT, {
      code: 'e2e-pfe-flow', label: 'E2E PFE flow', isDiploma: true, pfeWorkflow: true,
      requiresConvention: true, requiresAcademicSupervisor: true, requiresCompanySupervisor: true,
      requiresLogbook: false, requiresReport: true, requiresDefense: true,
      requiredDocuments: ['demande', 'convention', 'attestation-assurance', 'cahier-charges'], completionDocuments: ['fiche-eval-scan'],
    });
    check('a type opts into the PFE workflow (config, not code)', typeRes.ok && typeRes.body.type?.pfeWorkflow === true);
    const typeId = typeRes.body.type?.id as string;

    // ========================================================================
    banner('3. Phase 2 rules: period + speciality');
    const start = iso(-40);
    const tooShort = await send('POST', '/internships/declare', adaT, { typeId, company: 'TechCorp', subject: 'Plateforme', startDate: start, endDate: endAfterMonths(start, 3) });
    check('a 3-month PFE is refused (min 4) → 400', tooShort.status === 400 && /at least 4 months/.test(JSON.stringify(tooShort.body)));
    const decl = await send('POST', '/internships/declare', adaT, { typeId, company: 'TechCorp', subject: 'Plateforme', startDate: start, endDate: endAfterMonths(start, 5) });
    check('a 5-month PFE is accepted as a draft', decl.ok && decl.body.internship?.status === 'draft');
    const stage = decl.body.internship;
    const sid = stage.id as string;
    const supervisor = { firstName: 'Sam', lastName: 'Supervisor', email: supEmail, phone: '+216 71 000 000', position: 'CTO' };
    check('PFE form with a 7-month period → 400',
      (await send('PUT', `/internships/${sid}/pfe-form`, adaT, { company: 'TechCorp', subject: 'Plateforme', startDate: start, endDate: endAfterMonths(start, 7), companySupervisor: supervisor })).status === 400);
    check('exactly 6 months is still accepted (inclusive bound)',
      (await send('PUT', `/internships/${sid}/pfe-form`, adaT, { company: 'TechCorp', subject: 'Plateforme', startDate: start, endDate: endAfterMonths(start, 6), companySupervisor: supervisor })).ok);
    const form = await send('PUT', `/internships/${sid}/pfe-form`, adaT, {
      company: 'TechCorp SA', subject: 'Plateforme de suivi', startDate: start, endDate: endAfterMonths(start, 5), companySupervisor: supervisor,
      speciality: 'Forged speciality',
    });
    check('PFE form saved; speciality COPIED from the record, the body value ignored',
      form.ok && form.body.internship?.speciality === 'Génie logiciel' && form.body.internship?.companySupervisorFirstName === 'Sam');
    check('another student cannot fill this form → 404', (await send('PUT', `/internships/${sid}/pfe-form`, bobT, { company: 'x', subject: 'x', startDate: start, endDate: endAfterMonths(start, 5), companySupervisor: supervisor })).status === 404);
    await send('POST', `/internships/${sid}/transition`, adaT, { status: 'submitted' });
    check('the form is frozen once submitted → 400',
      (await send('PUT', `/internships/${sid}/pfe-form`, adaT, { company: 'Other', subject: 'x', startDate: start, endDate: endAfterMonths(start, 5), companySupervisor: supervisor })).status === 400);

    // ========================================================================
    banner('4. Phase 1: document review + assignment letter');
    const up = async (t: string, kind: string) => send('POST', `/internships/${sid}/documents`, t, { kind, filename: `${kind}.pdf`, base64: pdf(kind) });
    const docs: Record<string, any> = {};
    for (const k of ['demande', 'convention', 'attestation-assurance', 'cahier-charges']) docs[k] = (await up(adaT, k)).body;
    check('a student upload waits for review (pending)', Object.values(docs).every((d) => d?.reviewStatus === 'pending'));
    check('a generated document cannot be uploaded → 400', (await up(adminT, 'lettre-affectation')).status === 400);
    check('a custom type enforces its own size limit (1 MB) → 400',
      (await send('POST', `/internships/${sid}/documents`, adaT, { kind: 'e2e-attestation-banque', filename: 'b.pdf', base64: Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(1_200_000, 0x20)]).toString('base64') })).status === 400);
    const rev = (docId: string, t: string, body: unknown) => send('POST', `/internships/${sid}/documents/${docId}/review`, t, body);
    check('rejecting without a reason → 400', (await rev(docs.demande.id, adminT, { decision: 'rejected' })).status === 400);
    check('a teacher cannot review → 403/404', [403, 404].includes((await rev(docs.demande.id, mentorT, { decision: 'validated' })).status));
    check('the student cannot review their own → 403', (await rev(docs.demande.id, adaT, { decision: 'validated' })).status === 403);
    check('staff reject with a reason', (await rev(docs.demande.id, adminT, { decision: 'rejected', reason: 'Signature manquante' })).ok);
    check('a rejected document cannot then be validated → 409', (await rev(docs.demande.id, adminT, { decision: 'validated' })).status === 409);
    const demande2 = (await up(adaT, 'demande')).body;
    check('the new version points at the rejected one', demande2?.supersedesId === String(docs.demande.id));
    for (const k of ['convention', 'attestation-assurance']) await rev(docs[k].id, adminT, { decision: 'validated' });
    const pre = await send('GET', `/internships/${sid}/pfe`, adaT);
    check('overview: two pending, no letter yet', pre.ok && pre.body.pfe?.documents?.pending?.length === 2 && pre.body.pfe?.letterDocumentId === null && pre.body.pfe?.phase === 1);
    check('the letter cannot be fetched before it is due → 404', (await fetchFile(`/internships/${sid}/assignment-letter`, adaT)).status === 404);
    await rev(demande2.id, adminT, { decision: 'validated' });
    const mailsBefore = mail.sentLog.length;
    const last = await rev(docs['cahier-charges'].id, managerT, { decision: 'validated' });
    check('the LAST validation issues the assignment letter', last.ok && !!last.body.letterDocumentId);
    const letter = await fetchFile(`/internships/${sid}/assignment-letter`, adaT);
    check('the student downloads the letter (a PDF)', letter.status === 200 && letter.buf.subarray(0, 5).toString() === '%PDF-');
    const letter2 = await fetchFile(`/internships/${sid}/assignment-letter`, adminT);
    check('the letter is immutable: the same bytes every time', letter2.buf.equals(letter.buf));
    const docList = ((await send('GET', `/internships/${sid}/documents`, adminT)).body.documents as any[]) ?? [];
    const letterDoc = docList.find((d) => d.kind === 'lettre-affectation');
    check('exactly one letter, locked, with its sha256', docList.filter((d) => d.kind === 'lettre-affectation').length === 1 && letterDoc?.locked === true && /^[0-9a-f]{64}$/.test(letterDoc?.sha256 ?? ''));
    check('the letter cannot be deleted → 400', (await send('DELETE', `/internships/documents/${letterDoc?.id}`, adminT)).status === 400);
    check('a reviewed-and-validated document cannot be deleted → 400', (await send('DELETE', `/internships/documents/${docs.convention.id}`, adaT)).status === 400);
    check('the student was mailed about the letter', mail.sentLog.slice(mailsBefore).some((m) => m.to === 'ada@acme.test' && /lettre d’affectation/i.test(m.subject)));

    // ========================================================================
    banner('5. Phase 2: approval provisions the company supervisor');
    const m0 = mail.sentLog.length;
    const appr = await send('POST', `/internships/${sid}/transition`, adminT, { status: 'approved' });
    check('approval creates the company account', appr.ok && appr.body.companyAccount?.created === true);
    const supUser = await repo.getUserByEmail(supEmail);
    if (supUser) createdUsers.push(supUser.id);
    const setupMail = mail.sentLog.slice(m0).find((m) => m.to === supEmail);
    check('the account mail carries a single-use set-password link, NO password', !!setupMail && /\/reset-password\?token=[0-9a-f]{64}/.test(setupMail.text) && !/mot de passe\s*:/i.test(setupMail.text));
    const role = await repo.getRoleByName('acme', 'Company supervisor');
    const perms = role?.permissions as any;
    check('the company role exists and is restricted to internships', !!role && JSON.stringify(perms?.view) === '["internships"]' && JSON.stringify(perms?.write) === '["internships"]');
    const re = await send('PATCH', `/internships/${sid}`, adminT, { professionalSupervisorEmail: supEmail });
    check('re-provisioning the same e-mail is a no-op (still one account)', re.ok && (await db.controlQuery<{ n: number }>(`SELECT count(*)::int AS n FROM users WHERE email = $1`, [supEmail]))[0].n === 1);
    const companyT = tok(supUser?.id ?? 'x', supEmail, 'acme', 'Company supervisor');
    const compList = await send('GET', '/internships', companyT);
    check('the company supervisor sees exactly their intern', compList.ok && (compList.body.internships as any[]).length === 1 && String(compList.body.internships[0].id) === String(sid));
    check('…and nothing outside internships (students → 403)', (await send('GET', '/students', companyT)).status === 403);
    check('…and cannot review documents → 403', (await rev(docs.convention.id, companyT, { decision: 'validated' })).status === 403);

    // ========================================================================
    banner('6. Phase 3: dual matching + transactional quota');
    const bobStage = (await send('POST', '/internships', adminT, { studentId: bob.id, typeId, company: 'B Corp', subject: 'Data', startDate: start, endDate: endAfterMonths(start, 4), status: 'approved' })).body.internship;
    const cydStage = (await send('POST', '/internships', adminT, { studentId: cyd.id, typeId, company: 'C Corp', subject: 'Cloud', startDate: start, endDate: endAfterMonths(start, 4), status: 'approved' })).body.internship;
    const cap = await send('GET', '/internships/supervision/teachers', adaT);
    check('a student sees who has room, not colleagues’ loads', cap.ok && (cap.body.teachers as any[]).every((t) => t.active === undefined && typeof t.remaining === 'number'));
    const reqA = await send('POST', `/internships/${sid}/supervision-requests`, adaT, { teacherId: mentor.id });
    check('flow A: the student proposes a teacher (initiator recorded)', reqA.ok && reqA.body.request?.initiator === 'student' && reqA.body.request?.status === 'pending');
    check('a duplicate proposal → 409', (await send('POST', `/internships/${sid}/supervision-requests`, adaT, { teacherId: mentor.id })).status === 409);
    const reqBobByMentor = await send('POST', `/internships/${bobStage.id}/supervision-requests`, mentorT, {});
    check('flow B: a teacher selects an unassigned student', reqBobByMentor.ok && reqBobByMentor.body.request?.initiator === 'teacher');
    const unassigned = await send('GET', '/internships/supervision/unassigned', otherT);
    check('the unassigned list shows minimal fields only', unassigned.ok && (unassigned.body.internships as any[]).length === 3 && (unassigned.body.internships as any[]).every((i) => i.studentName && i.professionalSupervisorEmail === undefined && i.studentId === undefined));
    check('a teacher cannot decide → 403', (await send('POST', `/internships/supervision-requests/${reqA.body.request.id}/decide`, mentorT, { decision: 'validated' })).status === 403);
    const okA = await send('POST', `/internships/supervision-requests/${reqA.body.request.id}/decide`, adminT, { decision: 'validated' });
    check('Admin validates: the supervisor is set', okA.ok && okA.body.request?.status === 'validated');
    const quotaHit = await send('POST', `/internships/supervision-requests/${reqBobByMentor.body.request.id}/decide`, adminT, { decision: 'validated' });
    check('quota (1) reached: validating a second student for the same teacher → 409', quotaHit.status === 409 && /quota reached/.test(JSON.stringify(quotaHit.body)));
    check('…and the request is still pending (the refused validation rolled back)',
      (await send('GET', `/internships/supervision-requests?internshipId=${bobStage.id}`, adminT)).body.requests?.[0]?.status === 'pending');
    check('a full teacher cannot even select more → 409', (await send('POST', `/internships/${cydStage.id}/supervision-requests`, mentorT, {})).status === 409);
    check('a teacher cannot set quotas → 403', (await send('PUT', `/internships/teachers/${mentor.id}/quota`, mentorT, { maxStudents: 9 })).status === 403);
    const ov = await send('PUT', `/internships/teachers/${mentor.id}/quota`, adminT, { maxStudents: 2 });
    check('a per-teacher override beats the default', ov.ok && ov.body.teacher?.quota === 2 && ov.body.teacher?.overridden === true);
    check('with room again, the pending validation succeeds', (await send('POST', `/internships/supervision-requests/${reqBobByMentor.body.request.id}/decide`, adminT, { decision: 'validated' })).ok);
    // Race: two pending requests for the last seat of one teacher, validated at the same moment.
    const cydReq = await send('POST', `/internships/${cydStage.id}/supervision-requests`, otherT, {});
    const extra = (await send('POST', '/internships', adminT, { studentId: cyd.id, typeId, company: 'D Corp', subject: 'Race', startDate: start, endDate: endAfterMonths(start, 4), status: 'approved' })).body.internship;
    const raceReq = await send('POST', `/internships/${extra.id}/supervision-requests`, otherT, {});
    const race = await Promise.all([
      send('POST', `/internships/supervision-requests/${cydReq.body.request?.id}/decide`, adminT, { decision: 'validated' }),
      send('POST', `/internships/supervision-requests/${raceReq.body.request?.id}/decide`, managerT, { decision: 'validated' }),
    ]);
    check('concurrent validations for the last seat: exactly one wins, one 409', race.filter((r) => r.ok).length === 1 && race.filter((r) => r.status === 409).length === 1);
    await send('PUT', '/internships/settings', adminT, { matching: { teacherToStudent: false } });
    check('flow B can be switched off per tenant → 400', (await send('POST', `/internships/${extra.id}/supervision-requests`, thirdT, {})).status === 400);
    await send('PUT', '/internships/settings', adminT, { matching: { teacherToStudent: true } });

    // ========================================================================
    banner('7. Phase 4: milestones, journal, progress, authorization, mid-term');
    const st = await send('GET', `/internships/${sid}`, adminT);
    check('supervisor + validated paperwork → the stage is ready', st.body.internship?.status === 'ready' && String(st.body.internship?.supervisorTeacherId) === String(mentor.id));
    const msA = await send('POST', `/internships/${sid}/milestones`, adaT, { title: 'Analyse', weight: 3 });
    const msB = await send('POST', `/internships/${sid}/milestones`, adaT, { title: 'Déploiement', weight: 1 });
    check('the student plans milestones before the start', msA.ok && msB.ok);
    await send('POST', `/internships/${sid}/transition`, adminT, { status: 'in-progress' });
    check('…but not once the stage has started → 403', (await send('POST', `/internships/${sid}/milestones`, adaT, { title: 'Late', weight: 9 })).status === 403);
    check('the academic supervisor still can', (await send('PATCH', `/internships/${sid}/milestones/${msB.body.milestone.id}`, mentorT, { title: 'Déploiement final' })).ok);
    const j1 = await send('POST', `/internships/${sid}/journal`, adaT, { entryDate: iso(-10), tasks: 'Spécifications', skills: 'UML', workMode: 'on_site', milestoneIds: [msA.body.milestone.id] });
    check('daily journal entry created', j1.ok && !!j1.body.entryId);
    check('one entry per day → 409', (await send('POST', `/internships/${sid}/journal`, adaT, { entryDate: iso(-10), tasks: 'again', workMode: 'remote' })).status === 409);
    check('a future date → 400', (await send('POST', `/internships/${sid}/journal`, adaT, { entryDate: iso(2), tasks: 'x', workMode: 'remote' })).status === 400);
    check('a date outside the period → 400', (await send('POST', `/internships/${sid}/journal`, adaT, { entryDate: iso(-60), tasks: 'x', workMode: 'remote' })).status === 400);
    check('a teacher cannot write the journal → 403', (await send('POST', `/internships/${sid}/journal`, mentorT, { entryDate: iso(-9), tasks: 'x', workMode: 'remote' })).status === 403);
    const p0 = await send('GET', `/internships/${sid}/progress`, adaT);
    check('an entry not yet validated counts for nothing (0 %)', p0.body.progress?.pct === 0);
    check('mid-term blocked: progress AND company authorization missing', /progress_below_threshold.*company_authorization/.test(JSON.stringify((await send('POST', `/internships/${sid}/defenses`, adaT, {})).body)));
    const lb = ((await send('GET', `/internships/${sid}/logbook`, mentorT)).body.entries as any[]) ?? [];
    check('the company supervisor cannot validate entries by default → 403', (await send('PATCH', `/internships/${sid}/logbook/${lb[0]?.id}/review`, companyT, { status: 'approved' })).status === 403);
    await send('PATCH', `/internships/${sid}/logbook/${lb[0]?.id}/review`, mentorT, { status: 'approved' });
    const p1 = await send('GET', `/internships/${sid}/progress`, companyT);
    check('validated entry → 75 % (3 of 4), visible to the company supervisor', p1.ok && p1.body.progress?.pct === 75 && p1.body.progress?.series?.length === 1);
    const midNoAuth = await send('POST', `/internships/${sid}/defenses`, adaT, {});
    check('mid-term still blocked without company authorization', midNoAuth.status === 400 && /company_authorization/.test(JSON.stringify(midNoAuth.body)) && !/progress_below/.test(JSON.stringify(midNoAuth.body)));
    check('final report blocked without company authorization → 400', (await send('PUT', `/internships/${sid}/report`, adaT, { filename: 'rapport.pdf', base64: pdf('report') })).status === 400);
    check('the student cannot authorize on the company’s behalf → 403', (await send('POST', `/internships/${sid}/company-authorization`, adaT, { authorized: true })).status === 403);
    check('the company supervisor authorizes', (await send('POST', `/internships/${sid}/company-authorization`, companyT, { authorized: true })).body.pfe?.companyAuthorized === true);
    await send('PUT', '/internships/settings', adminT, { midTermThresholdPct: 75 });
    check('progress must be STRICTLY above the threshold (75 is not > 75) → 400', (await send('POST', `/internships/${sid}/defenses`, adaT, {})).status === 400);
    await send('PUT', '/internships/settings', adminT, { midTermThresholdPct: 60 });
    const mid = await send('POST', `/internships/${sid}/defenses`, adaT, {});
    check('both conditions met → the mid-term request is filed', mid.ok && mid.body.defense?.status === 'requested');
    check('a second request → 409', (await send('POST', `/internships/${sid}/defenses`, adaT, {})).status === 409);
    const m1 = mail.sentLog.length;
    const midOk = await send('POST', `/internships/defenses/${mid.body.defense.id}/decide`, adminT, { decision: 'validated' });
    check('staff accept it; the student is mailed', midOk.body.defense?.status === 'accepted' && mail.sentLog.slice(m1).some((m) => m.to === 'ada@acme.test'));
    check('the final report can now be filed', (await send('PUT', `/internships/${sid}/report`, adaT, { filename: 'rapport.pdf', base64: pdf('report') })).ok);
    check('authorization cannot be withdrawn after the report → 400', (await send('POST', `/internships/${sid}/company-authorization`, companyT, { authorized: false, reason: 'changed mind' })).status === 400);

    // ========================================================================
    banner('8. Phase 5: evaluation sheet, final defense, jury PV');
    const sheet = (await up(adaT, 'fiche-eval-scan')).body;
    check('completion blocked while the signed sheet awaits review → 400', (await send('POST', `/internships/${sid}/transition`, adminT, { status: 'completed' })).status === 400);
    await rev(sheet.id, adminT, { decision: 'validated' });
    check('sheet validated → completed', (await send('POST', `/internships/${sid}/transition`, adminT, { status: 'completed' })).ok);
    check('the final defense is scheduled by staff', (await send('POST', `/internships/${sid}/defenses/final`, adminT, { scheduledAt: `${iso(-1)}T09:00:00Z`, location: 'Salle B12' })).body.defense?.status === 'accepted');
    check('a student cannot set the jury → 403', (await send('PUT', `/internships/${sid}/pv/jury`, adaT, { members: [{ teacherId: mentor.id, role: 'president' }] })).status === 403);
    check('two presidents → 400', (await send('PUT', `/internships/${sid}/pv/jury`, adminT, { members: [{ teacherId: mentor.id, role: 'president' }, { teacherId: other.id, role: 'president' }] })).status === 400);
    const jury = await send('PUT', `/internships/${sid}/pv/jury`, adminT, { members: [{ teacherId: mentor.id, role: 'president' }, { teacherId: other.id, role: 'rapporteur' }] });
    check('jury set; PV open', jury.ok && jury.body.pv?.status === 'open' && jury.body.pv?.missingRoles?.length === 0);
    check('a jury member who is not the supervisor can read the PV', (await send('GET', `/internships/${sid}/pv`, otherT)).ok);
    check('…and the final report', (await fetchFile(`/internships/${sid}/report/file`, otherT)).status === 200);
    check('a teacher off the jury cannot → 404', (await send('GET', `/internships/${sid}/pv`, thirdT)).status === 404);
    const row = await send('PUT', `/internships/${sid}/pv/my-row`, otherT, { grade: 14, comment: 'Bon travail', teacherId: mentor.id });
    const rowsAfter = (row.body.pv?.rows as any[]) ?? [];
    check('own row only: a body teacherId is ignored', row.ok && rowsAfter.find((r) => r.teacherId === String(other.id))?.grade === 14 && rowsAfter.find((r) => r.teacherId === String(mentor.id))?.grade === null);
    check('a non-jury teacher cannot write a row → 404', (await send('PUT', `/internships/${sid}/pv/my-row`, thirdT, { grade: 20 })).status === 404);
    check('lock refused until every member graded → 400', (await send('POST', `/internships/${sid}/pv/lock`, adminT, {})).status === 400);
    await send('PUT', `/internships/${sid}/pv/my-row`, mentorT, { grade: 17 });
    const draftPdf = await fetchFile(`/internships/${sid}/pv.pdf`, otherT);
    check('a draft PV PDF can be previewed before the lock', draftPdf.status === 200 && draftPdf.buf.subarray(0, 5).toString() === '%PDF-');
    check('a Teacher cannot lock → 403', (await send('POST', `/internships/${sid}/pv/lock`, mentorT, {})).status === 403);
    const m2 = mail.sentLog.length;
    const locked = await send('POST', `/internships/${sid}/pv/lock`, adminT, {});
    check('Admin locks: final grade = mean (15.50)', locked.ok && locked.body.pv?.status === 'locked' && locked.body.pv?.finalGrade === 15.5 && !!locked.body.pv?.documentId);
    check('the internship is evaluated with that grade', (await send('GET', `/internships/${sid}`, adminT)).body.internship?.evaluationGrade === 15.5);
    check('after the lock no jury member can edit → 400', (await send('PUT', `/internships/${sid}/pv/my-row`, otherT, { grade: 20 })).status === 400);
    check('the jury cannot be changed after the lock → 400', (await send('PUT', `/internships/${sid}/pv/jury`, adminT, { members: [{ teacherId: mentor.id, role: 'president' }] })).status === 400);
    const pv1 = await fetchFile(`/internships/${sid}/pv.pdf`, adaT);
    const pv2 = await fetchFile(`/internships/${sid}/pv.pdf`, otherT);
    check('the locked PV PDF is stored once and served unchanged', pv1.status === 200 && pv1.buf.equals(pv2.buf));
    check('the student and both jury members were mailed', ['ada@acme.test', 'mentor@acme.test', 'other@acme.test'].every((to) => mail.sentLog.slice(m2).some((m) => m.to === to)));

    // ========================================================================
    banner('9. Audit trail + isolation');
    const events = ((await send('GET', `/internships/${sid}/events`, adminT)).body.events as any[]) ?? [];
    const kinds = new Set(events.map((e) => e.kind));
    check('every sub-workflow move is in the history',
      ['document_reviewed', 'letter_issued', 'company_account', 'supervision_requested', 'supervision_decided', 'company_authorization', 'journal_entry', 'defense_requested', 'defense_decided', 'pv_jury_set', 'pv_row_saved', 'pv_locked'].every((k) => kinds.has(k)));
    const reviewEv = events.find((e) => e.kind === 'document_reviewed' && e.details?.to === 'rejected');
    check('…with who, from→to and the reason', reviewEv?.actorRole === 'Admin' && reviewEv?.details?.from === 'pending' && reviewEv?.reason === 'Signature manquante');
    const studentView = ((await send('GET', `/internships/${sid}/events`, adaT)).body.events as any[]) ?? [];
    check('the student does not see who acted', studentView.length > 0 && studentView.every((e) => e.actorId === null && e.actorName === null));
    check('another tenant cannot reach the dossier → 404', (await send('GET', `/internships/${sid}/pfe`, globexAdminT)).status === 404);
  } finally {
    for (const id of createdUsers) {
      await db.controlQuery(`DELETE FROM user_tenants WHERE user_id = $1`, [id]).catch(() => undefined);
      await db.controlQuery(`DELETE FROM users WHERE id = $1`, [id]).catch(() => undefined);
    }
    for (const tbl of PFE_TABLES) await db.tenantQueryForTenant('acme', `DELETE FROM ${tbl}`).catch(() => undefined);
    await db.tenantQueryForTenant('acme', `DELETE FROM internships__type WHERE code LIKE 'e2e-%'`).catch(() => undefined);
    await db.tenantQueryForTenant('acme', `DELETE FROM internships__document_type WHERE code LIKE 'e2e-%'`).catch(() => undefined);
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
