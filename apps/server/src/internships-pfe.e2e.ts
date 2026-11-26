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
  MockAiProvider,
} from '@eduscola/core';
import studentsPlugin from '@eduscola/plugin-students';
import teachersPlugin from '@eduscola/plugin-teachers';
import internshipsPlugin from '@eduscola/plugin-internships';
import documentsPlugin from '@eduscola/plugin-documents';
import notificationsPlugin from '@eduscola/plugin-notifications';
import * as jwt from 'jsonwebtoken';
import { randomUUID } from 'crypto';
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
  'internships__company_fallback_access',
  'internships__journal_comment', 'internships__reminder_log', 'internships__pv_jury', 'internships__pv', 'internships__defense', 'internships__milestone', 'internships__supervision_request',
  'internships__event', 'internships__external_token', 'internships__logbook_entry', 'internships__document', 'internships__application',
  'internships__internship', 'internships__teacher_quota', 'internships__settings', 'students__student', 'teachers__teacher',
  'notifications__notification',
];

async function main(): Promise<void> {
  loadDotenv(process.cwd());
  // The Admin makes well over 100 calls a minute here (RATE_LIMIT_AUTH is per user, read per
  // request): past it the late reads 429 and the audit checks see an empty history.
  process.env.RATE_LIMIT_AUTH = '100000';
  // Log-only mail: the suite reads what WOULD have been sent, nothing leaves the box.
  process.env.MAIL_ENABLED = 'false';
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error('AUTH_SECRET must be set to run the internships-pfe e2e');

  const app = await NestFactory.create(TestBackendModule, { logger: false, bodyParser: false });
  // As the real gateway (main.ts) — the default 100 kB parser would answer the size probe instead of the plugin.
  app.use('/internships', json({ limit: '15mb' }));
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
  const plugins = [studentsPlugin, teachersPlugin, internshipsPlugin, documentsPlugin, notificationsPlugin];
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
  // Every file now lists its company: the ones this run added are removed with the files.
  const runStarted = new Date().toISOString();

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
    const d0 = s0.body.settings ?? {};
    check('defaults of the brief: quota 6, 50/50, no edit window, reminder on, 10 MB, PDF/JPG/PNG/DOCX, 3 jurors, mean, technical /20, 15 days',
      d0.defaultTeacherQuota === 6 && d0.progress?.tasksPct === 50 && d0.progress?.journalPct === 50 && d0.journal?.editWindowHours === undefined
      && d0.journal?.dailyReminder === true && d0.uploads?.defaultMaxMb === 10 && JSON.stringify(d0.uploads?.allowedFormats) === '["pdf","jpg","png","docx"]'
      && d0.pv?.minJurors === 3 && d0.pv?.gradeMode === 'mean' && d0.pv?.grid?.[0]?.max === 20 && d0.pv?.grid?.[0]?.technical === true
      && d0.evaluationSheet?.windowDays === 15 && d0.companyAuthorization?.requiredForMidTerm === true && d0.companyAuthorization?.requiredForReport === true);
    check('min > max is refused → 400', (await send('PUT', '/internships/settings', adminT, { durationMonths: { min: 7, max: 6 } })).status === 400);
    check('weights not totalling 100 % → 400', (await send('PUT', '/internships/settings', adminT, { progress: { tasksPct: 60, journalPct: 30 } })).status === 400);
    check('a threshold above 100 → 400', (await send('PUT', '/internships/settings', adminT, { midTermThresholdPct: 120 })).status === 400);
    check('fewer jurors than the required roles → 400', (await send('PUT', '/internships/settings', adminT, { pv: { minJurors: 1 } })).status === 400);
    check('a Manager cannot change settings → 403', (await send('PUT', '/internships/settings', managerT, { midTermThresholdPct: 10 })).status === 403);
    check('a Teacher cannot read settings → 403', (await send('GET', '/internships/settings', mentorT)).status === 403);
    const s1 = await send('PUT', '/internships/settings', adminT, { defaultTeacherQuota: 1, journal: { defaultDailyHours: 7 } });
    check('Admin patches settings (deep merge keeps siblings)', s1.ok && s1.body.settings?.defaultTeacherQuota === 1 && s1.body.settings?.journal?.defaultDailyHours === 7 && s1.body.settings?.journal?.companyMayValidate === false);
    const stored = (await db.tenantQueryForTenant<{ value: any }>('acme', `SELECT value FROM internships__settings WHERE key = 'default'`))[0]?.value ?? {};
    check('only the school’s overrides are stored (platform defaults stay live)', stored.defaultTeacherQuota === 1 && stored.pv === undefined && stored.uploads === undefined);
    // The scenario's PFE started 40 days ago: the school widens its date window (QA L2) for the run.
    await send('PUT', '/internships/settings', adminT, { dates: { maxPastDays: 3650, futureAcademicYears: 5 } });
    const realAdminEmail = `pfe-admin-${run}@acme.test`;
    const realAdminId = randomUUID();
    await repo.insertUser(realAdminId, realAdminEmail, 'x', 'acme');
    await repo.assignRoleByName('acme', realAdminId, 'Admin');
    createdUsers.push(realAdminId);

    // ========================================================================
    banner('2. Document types (configuration)');
    const dts = await send('GET', '/internships/document-types', adaT);
    const dtList = (dts.body.documentTypes as any[]) ?? [];
    check('built-ins are listed, generated ones flagged', dtList.some((d) => d.code === 'lettre-affectation' && d.generated) && dtList.some((d) => d.code === 'cahier-charges' && !d.generated));
    // Feedback #632: the shipped list matches the internship office's paperwork.
    const allDts = ((await send('GET', '/internships/document-types', adminT)).body.documentTypes as any[]) ?? [];
    const dt = (code: string) => allDts.find((d) => d.code === code);
    check('#632: « Autorisation de dépôt PFE »', dt('autorisation-pfe')?.label === 'Autorisation de dépôt PFE');
    check('#632: « Attestation de stage (copie conforme) »', dt('attestation-stage')?.label === 'Attestation de stage (copie conforme)');
    check('#632: « Fiche d’évaluation entreprise »', dt('fiche-evaluation')?.label === 'Fiche d’évaluation entreprise');
    check('#632: « Attestation de paiement » exists and is active', dt('attestation-paiement')?.isActive === true && dt('attestation-paiement')?.label === 'Attestation de paiement');
    check('#632: insurance certificate and livret are switched off', dt('attestation-assurance')?.isActive === false && dt('livret')?.isActive === false);
    check('#632: a student no longer sees them', !dtList.some((d) => d.code === 'attestation-assurance' || d.code === 'livret'));
    const seededPfe = (((await send('GET', '/internships/types', adminT)).body.types as any[]) ?? []).find((t) => t.code === 'pfe');
    check('#632: no type requires the insurance certificate', !seededPfe || !(seededPfe.requiredDocuments ?? []).includes('attestation-assurance'));
    const dtNew = await send('POST', '/internships/document-types', adminT, { code: 'e2e-attestation-banque', label: 'Attestation bancaire', formats: ['pdf'], maxMb: 1 });
    check('Admin adds a custom document type', dtNew.ok && dtNew.body.documentType?.code === 'e2e-attestation-banque' && dtNew.body.documentType?.builtIn === false);
    check('a Student cannot add one → 403', (await send('POST', '/internships/document-types', adaT, { code: 'e2e-x', label: 'X' })).status === 403);
    check('a built-in cannot be deleted → 400', (await send('DELETE', '/internships/document-types/convention', adminT)).status === 400);
    check('a type naming an unknown document is refused → 400',
      (await send('POST', '/internships/types', adminT, { code: 'e2e-bad', label: 'Bad', requiredDocuments: ['no-such-doc'] })).status === 400);
    // Feedback #671: a document switched off while a type still listed it (possible before QA C2) must not
    // block every later edit of that type; only ADDING a switched-off document is refused.
    await send('POST', '/internships/document-types', adminT, { code: 'e2e-legacy-off', label: 'Legacy', formats: ['pdf'] });
    await send('POST', '/internships/document-types', adminT, { code: 'e2e-legacy-off2', label: 'Legacy 2', formats: ['pdf'] });
    const legacy = (await send('POST', '/internships/types', adminT, { code: 'e2e-legacy', label: 'Legacy type', requiredDocuments: ['demande'], completionDocuments: ['e2e-legacy-off'] })).body.type;
    await db.tenantQueryForTenant('acme', `UPDATE internships__document_type SET is_active = false WHERE code IN ('e2e-legacy-off', 'e2e-legacy-off2')`);
    check('#671: a type still listing a switched-off document can be edited',
      (await send('PATCH', `/internships/types/${legacy?.id}`, adminT, { label: 'Legacy type 2', requiredDocuments: ['demande', 'convention'], completionDocuments: ['e2e-legacy-off'] })).ok);
    check('#671: …but a switched-off document cannot be added → 400',
      (await send('PATCH', `/internships/types/${legacy?.id}`, adminT, { completionDocuments: ['e2e-legacy-off', 'e2e-legacy-off2'] })).status === 400);
    const unticked = await send('PATCH', `/internships/types/${legacy?.id}`, adminT, { completionDocuments: [] });
    check('#671: …and it can be unticked', unticked.ok && (unticked.body.type?.completionDocuments ?? []).length === 0);

    const typeRes = await send('POST', '/internships/types', adminT, {
      code: 'e2e-pfe-flow', label: 'E2E PFE flow', isDiploma: true, pfeWorkflow: true,
      requiresConvention: true, requiresAcademicSupervisor: true, requiresCompanySupervisor: true,
      requiresLogbook: false, requiresReport: true, requiresDefense: true,
      requiredDocuments: ['demande', 'convention', 'attestation-paiement', 'cahier-charges'], completionDocuments: ['fiche-eval-scan'],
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
    await db.tenantQueryForTenant('acme', `INSERT INTO internships__company (name) VALUES ($1)`, [`Sofrecom ${run}`]).catch(() => undefined);
    const sugg = await send('GET', `/internships/companies/suggest?q=${encodeURIComponent('sofre')}`, adaT);
    check('company suggestions come from this school’s own companies', sugg.ok && (sugg.body.companies as string[]).includes(`Sofrecom ${run}`));
    check('…never another school’s', !(((await send('GET', `/internships/companies/suggest?q=${encodeURIComponent('sofre')}`, globexAdminT)).body.companies as string[]) ?? []).includes(`Sofrecom ${run}`));
    await send('POST', `/internships/${sid}/transition`, adaT, { status: 'submitted' });
    check('the form is frozen once submitted → 400',
      (await send('PUT', `/internships/${sid}/pfe-form`, adaT, { company: 'Other', subject: 'x', startDate: start, endDate: endAfterMonths(start, 5), companySupervisor: supervisor })).status === 400);

    // ========================================================================
    banner('4. Phase 1: document review + assignment letter');
    const up = async (t: string, kind: string) => send('POST', `/internships/${sid}/documents`, t, { kind, filename: `${kind}.pdf`, base64: pdf(kind) });
    const docs: Record<string, any> = {};
    for (const k of ['demande', 'convention', 'attestation-paiement', 'cahier-charges']) docs[k] = (await up(adaT, k)).body;
    check('a student upload waits for review (pending)', Object.values(docs).every((d) => d?.reviewStatus === 'pending'));
    // Feedback #669: each pending upload reaches the validators' bell, linked to the file on the desk.
    const filedNotes = await db.tenantQueryForTenant<{ n: number }>('acme',
      `SELECT count(*)::int AS n FROM notifications__notification WHERE user_email = $1 AND kind = 'internship.update' AND link = $2`,
      [realAdminEmail, `/dashboard/internships/validations/files/${sid}`]);
    check('…and the office is notified in-app of each one (feedback #669)', filedNotes[0]?.n === 4);
    check('a generated document cannot be uploaded → 400', (await up(adaT, 'lettre-affectation')).status === 400);
    // Feedback #644: under validation the office reviews, the student corrects.
    check('staff may not upload on the student’s behalf while the request is under validation → 403', (await up(adminT, 'demande')).status === 403);
    check('staff may not rewrite the student’s request under validation → 403', (await send('PATCH', `/internships/${sid}`, adminT, { subject: 'Changed by the office' })).status === 403);
    check('staff may not rewrite the PFE form under validation → 403', (await send('PUT', `/internships/${sid}/pfe-form`, adminT, { subject: 'Changed by the office' })).status === 403);
    check('staff may not delete a student document under validation → 403', (await send('DELETE', `/internships/documents/${docs.demande?.id}`, adminT)).status === 403);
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
    const vq = await send('GET', '/internships/validations', adminT);
    check('validations desk: pending current documents listed, the re-filed one flagged, the rejected version gone',
      vq.ok && (vq.body.documents as any[]).some((d) => d.documentId === String(demande2.id) && d.resubmitted === true && d.studentName)
      && !(vq.body.documents as any[]).some((d) => d.documentId === String(docs.demande.id)));
    check('…a student or a teacher cannot read the desk → 403',
      (await send('GET', '/internships/validations', adaT)).status === 403 && (await send('GET', '/internships/validations', mentorT)).status === 403);
    for (const k of ['convention', 'attestation-paiement']) await rev(docs[k].id, adminT, { decision: 'validated' });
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
    check('the letter cannot be deleted → 400', (await send('DELETE', `/internships/documents/${letterDoc?.id}`, adaT)).status === 400);
    check('a reviewed-and-validated document cannot be deleted → 400', (await send('DELETE', `/internships/documents/${docs.convention.id}`, adaT)).status === 400);
    check('the student was mailed about the letter', mail.sentLog.slice(mailsBefore).some((m) => m.to === 'ada@acme.test' && /lettre d’affectation/i.test(m.subject)));
    check('…and about each document decision', mail.sentLog.some((m) => m.to === 'ada@acme.test' && /document de stage refusé/i.test(m.subject)));
    check('the mail carries the school’s name as its header', /Acme Institute/.test(mail.sentLog.slice(mailsBefore).find((m) => m.to === 'ada@acme.test')?.html ?? ''));

    // Replacing a VALIDATED document after the letter: letter "to regenerate", staff notified, old versions kept.
    const conv2 = await up(adaT, 'convention');
    const ov1 = (await send('GET', `/internships/${sid}/pfe`, adminT)).body.pfe;
    check('replacing a validated document flags the letter to regenerate', conv2.ok && ov1?.letterNeedsRegeneration === true && ov1?.documents?.pending?.includes('convention'));
    const staffNote = await db.tenantQueryForTenant<{ n: number }>('acme', `SELECT count(*)::int AS n FROM notifications__notification WHERE user_email = $1 AND kind = 'internship.update' AND link = '/dashboard/internships'`, [realAdminEmail]);
    check('the administration is notified in-app (once: the letter note, not a second « to review » one)', staffNote[0]?.n === 1);
    check('the student still holds the old letter meanwhile', (await fetchFile(`/internships/${sid}/assignment-letter`, adaT)).buf.equals(letter.buf));
    check('the replaced version cannot be reviewed any more → 400', (await rev(docs.convention.id, adminT, { decision: 'rejected', reason: 'old' })).status === 400);
    const regen = await rev(conv2.body.id, adminT, { decision: 'validated' });
    check('validating the new version regenerates the letter (v2)', regen.ok && regen.body.letterAction === 'regenerate' && !!regen.body.letterDocumentId && regen.body.letterDocumentId !== letterDoc?.id);
    const docList2 = ((await send('GET', `/internships/${sid}/documents`, adminT)).body.documents as any[]) ?? [];
    check('both letter versions are kept; one is current', docList2.filter((d) => d.kind === 'lettre-affectation').length === 2 && docList2.filter((d) => d.kind === 'lettre-affectation' && !d.supersededAt).length === 1);
    check('…and every convention version too', docList2.filter((d) => d.kind === 'convention').length === 2 && !!docList2.find((d) => String(d.id) === String(docs.convention.id))?.supersededAt);
    check('the new letter is served now', !(await fetchFile(`/internships/${sid}/assignment-letter`, adaT)).buf.equals(letter.buf));

    // Formats, size, signed links.
    const docx = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(200, 1)]).toString('base64');
    const docxUp = await send('POST', `/internships/${sid}/documents`, adaT, { kind: 'autre', filename: 'note.docx', base64: docx });
    check('a DOCX is accepted on a PFE dossier by default (feedback #511)', docxUp.ok);
    const narrowed = await send('PUT', '/internships/settings', adminT, { uploads: { allowedFormats: ['pdf', 'jpg', 'png'] } });
    const docxRefused = await send('POST', `/internships/${sid}/documents`, adaT, { kind: 'autre', filename: 'note2.docx', base64: docx });
    check('a school that narrows its formats to PDF, JPG, PNG refuses a DOCX → 400', narrowed.ok && docxRefused.status === 400 && /PDF, JPG, PNG/.test(JSON.stringify(docxRefused.body)));
    await send('PUT', '/internships/settings', adminT, { uploads: { allowedFormats: ['pdf', 'jpg', 'png', 'docx'] } });
    const big = (mb: number) => Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(Math.floor(mb * 1024 * 1024), 0x20)]).toString('base64');
    check('a 6 MB file is accepted (10 MB default)', (await send('POST', `/internships/${sid}/documents`, adaT, { kind: 'autre', filename: 'annexe.pdf', base64: big(6) })).ok);
    check('an 11 MB file is refused → 400', (await send('POST', `/internships/${sid}/documents`, adaT, { kind: 'autre', filename: 'trop.pdf', base64: big(11) })).status === 400);
    const lk = await send('POST', `/internships/documents/${letterDoc?.id}/link`, adaT, {});
    check('a short-lived signed link is minted for a file the caller may read', lk.ok && /^\/internships\/files\//.test(lk.body.url) && Date.parse(lk.body.expiresAt) > Date.now());
    const viaLink = await fetch(`${B}${lk.body.url}`);
    check('the link opens the file without a session', viaLink.status === 200 && Buffer.from(await viaLink.arrayBuffer()).subarray(0, 5).toString() === '%PDF-');
    check('a tampered link → 404', (await fetch(`${B}${String(lk.body.url).replace(/.$/, (c: string) => (c === 'A' ? 'B' : 'A'))}`)).status === 404);
    check('the link is refused on another school’s host → 404', (await fetch(`${B}${lk.body.url}`, { headers: { 'X-Tenant-Code': 'globex' } })).status === 404);
    check('another student cannot mint a link to it → 404', (await send('POST', `/internships/documents/${letterDoc?.id}/link`, bobT, {})).status === 404);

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
    const compUi = await send('GET', '/internships/ui', companyT);
    check('the company supervisor gets ONLY the company space (feedback #523)', compUi.ok && JSON.stringify((compUi.body.spaces as any[] ?? []).map((x) => x.id)) === '["company"]');
    const asSup = await send('POST', '/users/impersonate', adminT, { userId: supUser?.id });
    check('an Admin can log in as the company supervisor', asSup.ok && asSup.body.user?.role === 'Company supervisor' && asSup.body.user?.userId === supUser?.id && typeof asSup.body.token === 'string');
    // Supervision notes (feedback #524): the company supervisor writes them; the student never sees any.
    // QA L12: until the office verifies the company and this e-mail, the supervisor only READS the file.
    check('QA L12: an unverified company supervisor cannot act (read-only fallback) → 403',
      (await send('POST', `/internships/${sid}/notes`, companyT, { text: 'avant vérification', category: 'feedback' })).status === 403);
    const fallbackLog = await send('GET', '/internships/company-fallback-accesses', adminT);
    check('QA L12: each read through the fallback is logged (who, which file)', fallbackLog.ok
      && (fallbackLog.body.accesses as any[]).some((a) => a.email === supEmail && String(a.internshipId) === String(sid)));
    check('QA L12: the company supervisor cannot read the fallback log → 403', (await send('GET', '/internships/company-fallback-accesses', companyT)).status === 403);
    const verified = await send('POST', `/internships/${sid}/company/verify`, managerT, { legalRepresentative: 'M. Le Directeur', address: '1 rue du Lac, Tunis' });
    check('QA L12: the office verifies the company and its supervisor', verified.ok && verified.body.internship?.companySupervisorVerified === true);
    check('the company supervisor writes a supervision note', (await send('POST', `/internships/${sid}/notes`, companyT, { text: 'Bonne intégration dans l’équipe', category: 'feedback' })).ok);
    await send('POST', `/internships/${sid}/notes`, adminT, { text: 'Note interne du service', category: 'meeting' });
    const notesOf = async (tk: string) => (((await send('GET', `/internships/${sid}/events`, tk)).body.events as any[]) ?? []).filter((e) => e.kind === 'note').map((e) => e.reason);
    const compNotes = await notesOf(companyT);
    check('…sees their own note back, not the school’s', compNotes.length === 1 && compNotes[0] === 'Bonne intégration dans l’équipe');
    check('…the school sees both notes', (await notesOf(adminT)).length === 2);
    check('…the student sees none', (await notesOf(adaT)).length === 0);
    check('the student cannot write a supervision note → 403', (await send('POST', `/internships/${sid}/notes`, adaT, { text: 'moi', category: 'feedback' })).status === 403);
    check('…and the session sees exactly their intern', ((await send('GET', '/internships', asSup.body.token)).body.internships as any[] ?? []).map((x) => String(x.id)).join() === String(sid));
    check('…and cannot review documents → 403', (await rev(docs.convention.id, companyT, { decision: 'validated' })).status === 403);

    // ========================================================================
    banner('6. Phase 3: dual matching + transactional quota');
    /**
     * The office's own files for the scenario. A staff file starts in validation (QA L6) and is
     * approved here when the scenario needs it running. Bob holds several files over the same months
     * on purpose: the office keeps them with the recorded override the date rules allow (QA L3).
     */
    const staffFile = async (body: Record<string, unknown>) => {
      const { status, ...rest } = body;
      const why = 'e2e: parallel scenario files';
      const created = await send('POST', '/internships', adminT, { ...rest, override: true, overrideReason: why });
      if (!created.ok || status !== 'approved') return created;
      return send('POST', `/internships/${created.body.internship.id}/transition`, adminT, { status: 'approved', override: true, reason: why });
    };
    const bobStage = (await staffFile({ studentId: bob.id, typeId, company: 'B Corp', subject: 'Data', startDate: start, endDate: endAfterMonths(start, 4), status: 'approved' })).body.internship;
    const cydStage = (await staffFile({ studentId: cyd.id, typeId, company: 'C Corp', subject: 'Cloud', startDate: start, endDate: endAfterMonths(start, 4), status: 'approved' })).body.internship;
    const cap = await send('GET', '/internships/supervision/teachers', adaT);
    check('a student sees who has room, not colleagues’ loads', cap.ok && (cap.body.teachers as any[]).every((t) => t.active === undefined && typeof t.remaining === 'number'));
    const capMentor = await send('GET', '/internships/supervision/teachers', mentorT);
    check('a teacher sees their own quota only', capMentor.ok && (capMentor.body.teachers as any[]).length === 1
      && String(capMentor.body.teachers[0].teacherId) === String(mentor.id) && typeof capMentor.body.teachers[0].quota === 'number');
    const reqA = await send('POST', `/internships/${sid}/supervision-requests`, adaT, { teacherId: mentor.id });
    check('flow A: the student proposes a teacher (initiator recorded)', reqA.ok && reqA.body.request?.initiator === 'student' && reqA.body.request?.status === 'pending');
    check('a duplicate proposal → 409', (await send('POST', `/internships/${sid}/supervision-requests`, adaT, { teacherId: mentor.id })).status === 409);
    const reqBobByMentor = await send('POST', `/internships/${bobStage.id}/supervision-requests`, mentorT, {});
    check('flow B: a teacher selects an unassigned student', reqBobByMentor.ok && reqBobByMentor.body.request?.initiator === 'teacher');
    const unassigned = await send('GET', '/internships/supervision/unassigned', otherT);
    check('the unassigned list shows minimal fields only', unassigned.ok && (unassigned.body.internships as any[]).filter((i) => [sid, bobStage.id, cydStage.id].map(String).includes(String(i.internshipId))).length === 3 && (unassigned.body.internships as any[]).every((i) => i.studentName && i.professionalSupervisorEmail === undefined && i.studentId === undefined));
    check('a teacher cannot decide a request addressed to someone else → 403', (await send('POST', `/internships/supervision-requests/${reqA.body.request.id}/decide`, otherT, { decision: 'validated' })).status === 403);
    check('a teacher cannot decide a request they filed themselves (flow B) → 403', (await send('POST', `/internships/supervision-requests/${reqBobByMentor.body.request.id}/decide`, mentorT, { decision: 'validated' })).status === 403);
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
    const extra = (await staffFile({ studentId: cyd.id, typeId, company: 'D Corp', subject: 'Race', startDate: start, endDate: endAfterMonths(start, 4), status: 'approved' })).body.internship;
    const raceReq = await send('POST', `/internships/${extra.id}/supervision-requests`, otherT, {});
    const race = await Promise.all([
      send('POST', `/internships/supervision-requests/${cydReq.body.request?.id}/decide`, adminT, { decision: 'validated' }),
      send('POST', `/internships/supervision-requests/${raceReq.body.request?.id}/decide`, managerT, { decision: 'validated' }),
    ]);
    check('concurrent validations for the last seat: exactly one wins, one 409', race.filter((r) => r.ok).length === 1 && race.filter((r) => r.status === 409).length === 1);
    // A change of supervisor is a NEW proposal validated by the administration; never a direct edit.
    check('a direct PATCH of the supervisor on a PFE stage is refused → 400', (await send('PATCH', `/internships/${sid}`, adminT, { supervisorTeacherId: other.id })).status === 400);
    const third = (await send('GET', '/internships/supervision/teachers', adminT)).body.teachers.find((t: any) => t.teacherName === 'Third Teacher');
    const chg = await send('POST', `/internships/${sid}/supervision-requests`, adaT, { teacherId: third.teacherId });
    check('the student proposes a change of supervisor (pending)', chg.ok && chg.body.request?.status === 'pending');
    check('the current supervisor stays until it is validated', String((await send('GET', `/internships/${sid}`, adminT)).body.internship?.supervisorTeacherId) === String(mentor.id));
    await send('POST', `/internships/supervision-requests/${chg.body.request.id}/decide`, adminT, { decision: 'validated' });
    const afterChg = (await send('GET', `/internships/supervision-requests?internshipId=${sid}`, adminT)).body.requests as any[];
    check('validated: new supervisor, the previous supervision kept as replaced — one validated at a time',
      String((await send('GET', `/internships/${sid}`, adminT)).body.internship?.supervisorTeacherId) === String(third.teacherId)
      && afterChg.filter((r) => r.status === 'validated').length === 1 && afterChg.some((r) => r.status === 'replaced'));
    const back = await send('POST', `/internships/${sid}/supervision-requests`, adminT, { teacherId: mentor.id });
    check('staff may file a proposal too', back.ok && back.body.request?.initiator === 'staff');
    await send('POST', `/internships/supervision-requests/${back.body.request.id}/decide`, adminT, { decision: 'validated' });
    await send('PUT', '/internships/settings', adminT, { matching: { teacherToStudent: false } });
    check('flow B can be switched off per tenant → 400', (await send('POST', `/internships/${extra.id}/supervision-requests`, thirdT, {})).status === 400);
    await send('PUT', '/internships/settings', adminT, { matching: { teacherToStudent: true } });

    // ========================================================================
    banner('6b. Matching on a stage that does NOT follow the PFE workflow (feedback #492)');
    const plainType = (await send('POST', '/internships/types', adminT, { code: 'e2e-plain', label: 'E2E plain', pfeWorkflow: false })).body.type;
    const plainStage = (await staffFile({ studentId: bob.id, typeId: plainType?.id, company: 'P Corp', subject: 'Plain', startDate: start, endDate: endAfterMonths(start, 4), status: 'approved' })).body.internship;
    check('a non-PFE stage exists for the scenario', !!plainStage?.id);
    // The company a file names joins the school's list, once: case and legal form do not make a second one.
    const coName = `E2E Comp ${Date.now().toString(36)}`;
    const coA = (await staffFile({ studentId: bob.id, typeId: plainType?.id, company: coName, subject: 'Co A', startDate: start, endDate: endAfterMonths(start, 4), status: 'draft' })).body.internship;
    const coB = (await staffFile({ studentId: bob.id, typeId: plainType?.id, company: `  ${coName.toLowerCase()} sarl `, subject: 'Co B', startDate: start, endDate: endAfterMonths(start, 4), status: 'draft' })).body.internship;
    const coList = ((await send('GET', '/internships/companies', adminT)).body.companies as any[]) ?? [];
    check('a company typed on a file is added to the companies list', !!coA?.companyId && coList.some((c) => String(c.id) === String(coA.companyId) && c.name === coName));
    check('the same company typed in lowercase with « SARL » is linked, not added twice',
      String(coB?.companyId) === String(coA?.companyId) && coB?.company === coName
      && coList.filter((c) => String(c.name).toLowerCase().startsWith(coName.toLowerCase())).length === 1);
    await db.tenantQueryForTenant('acme', `DELETE FROM notifications__notification WHERE user_email = 'third@acme.test'`).catch(() => undefined);
    const plainReq = await send('POST', `/internships/${plainStage.id}/supervision-requests`, bobT, { teacherId: third.teacherId });
    check('the student proposes a teacher on a non-PFE stage (pending)', plainReq.ok && plainReq.body.request?.status === 'pending' && plainReq.body.request?.initiator === 'student');
    const notes = await db.tenantQueryForTenant<{ n: number }>('acme', `SELECT count(*)::int AS n FROM notifications__notification WHERE user_email = 'third@acme.test' AND kind = 'internship.update'`);
    check('the proposed teacher is notified in-app', (notes[0]?.n ?? 0) >= 1);
    const plainOv = await send('GET', `/internships/${plainStage.id}/pfe`, bobT);
    check('the student sees the proposal on the non-PFE file', plainOv.ok && plainOv.body.pfe?.enabled === false && (plainOv.body.pfe?.supervisionRequests as any[])?.length === 1);
    // Every internship keeps the daily journal, not only a PFE file (feedback #529).
    check('a non-PFE file has the daily journal (overview flag + calendar data)',
      (await send('GET', `/internships/${plainStage.id}/overview`, adminT)).body.dailyJournal === true && Array.isArray(plainOv.body.pfe?.progress?.calendar));
    const plainJournal = await send('GET', `/internships/${plainStage.id}/journal`, adminT);
    check('the office reads the journal of a non-PFE file', plainJournal.ok && Array.isArray(plainJournal.body.entries));
    const plainWrite = await send('POST', `/internships/${plainStage.id}/journal`, bobT, { entryDate: start, tasks: 'Set up the workstation', skills: 'Linux', workMode: 'on_site', milestoneIds: [] });
    check('a journal entry on a non-PFE file is judged on the stage, not refused for its type',
      !/PFE workflow/.test(JSON.stringify(plainWrite.body ?? {})));
    const thirdInbox = await send('GET', '/internships/supervision-requests?status=pending', thirdT);
    check('the teacher lists the proposal naming them (read-only)', thirdInbox.ok && thirdInbox.body.teacherDecides === undefined
      && (thirdInbox.body.requests as any[]).some((r) => String(r.id) === String(plainReq.body.request?.id) && r.initiator === 'student'));
    // A teacher proposes, never accepts: only the administration assigns a supervisor.
    check('the proposed teacher cannot accept it → 403', (await send('POST', `/internships/supervision-requests/${plainReq.body.request?.id}/decide`, thirdT, { decision: 'validated' })).status === 403);
    check('nor reject it → 403', (await send('POST', `/internships/supervision-requests/${plainReq.body.request?.id}/decide`, thirdT, { decision: 'rejected', reason: 'No room this term' })).status === 403);
    check('another teacher cannot answer it either → 403', (await send('POST', `/internships/supervision-requests/${plainReq.body.request?.id}/decide`, otherT, { decision: 'validated' })).status === 403);
    check('the proposed teacher cannot withdraw a student\'s proposal → 404', (await send('POST', `/internships/supervision-requests/${plainReq.body.request?.id}/withdraw`, thirdT, {})).status === 404);
    await send('PUT', '/internships/settings', adminT, { matching: { teacherDecides: true } });
    check('a stale teacherDecides knob is stripped from the settings', (await send('GET', '/internships/settings', adminT)).body.settings?.matching?.teacherDecides === undefined
      && (await send('POST', `/internships/supervision-requests/${plainReq.body.request?.id}/decide`, thirdT, { decision: 'validated' })).status === 403);
    await send('PUT', '/internships/settings', adminT, { matching: { teacherDecides: null } });
    const accepted = await send('POST', `/internships/supervision-requests/${plainReq.body.request?.id}/decide`, managerT, { decision: 'validated' });
    check('the administration validates the proposal: the teacher is assigned', accepted.ok && accepted.body.request?.status === 'validated'
      && String((await send('GET', `/internships/${plainStage.id}`, adminT)).body.internship?.supervisorTeacherId) === String(third.teacherId));
    const thirdAll = (await send('GET', '/internships/supervision-requests', thirdT)).body.requests as any[];
    check('the teacher sees the outcome in their list', thirdAll?.some((r) => String(r.id) === String(plainReq.body.request?.id) && r.status === 'validated'));
    const thirdCap = (await send('GET', '/internships/supervision/teachers', thirdT)).body.teachers?.[0];
    check('the accepted non-PFE supervision counts against the quota', thirdCap?.active === 1 && thirdCap?.remaining === 0);
    const plainStage2 = (await staffFile({ studentId: bob.id, typeId: plainType?.id, company: 'Q Corp', subject: 'Plain 2', startDate: start, endDate: endAfterMonths(start, 4), status: 'approved' })).body.internship;
    check('a full teacher cannot be proposed again → 409', (await send('POST', `/internships/${plainStage2.id}/supervision-requests`, bobT, { teacherId: third.teacherId })).status === 409);
    await send('PUT', `/internships/teachers/${other.id}/quota`, adminT, { maxStudents: 5 });
    const rejReq = await send('POST', `/internships/${plainStage2.id}/supervision-requests`, bobT, { teacherId: other.id });
    check('a rejection needs a reason → 400', (await send('POST', `/internships/supervision-requests/${rejReq.body.request?.id}/decide`, adminT, { decision: 'rejected' })).status === 400);
    const rej = await send('POST', `/internships/supervision-requests/${rejReq.body.request?.id}/decide`, adminT, { decision: 'rejected', reason: 'No room this term' });
    check('the administration rejects: no supervisor assigned', rej.ok && rej.body.request?.status === 'rejected'
      && !(await send('GET', `/internships/${plainStage2.id}`, adminT)).body.internship?.supervisorTeacherId);
    // Flow B on a non-PFE stage (feedback #618): a school whose stages are PFA must see them.
    const plainStage3 = (await staffFile({ studentId: bob.id, typeId: plainType?.id, company: 'R Corp', subject: 'Plain 3', startDate: start, endDate: endAfterMonths(start, 4), status: 'submitted' })).body.internship;
    const otherList = (await send('GET', '/internships/supervision/unassigned', otherT)).body.internships as any[];
    check('a non-PFE stage without a supervisor is offered to teachers', otherList?.some((i) => String(i.internshipId) === String(plainStage3?.id) && i.typeLabel === 'E2E plain'));
    const byTeacher = await send('POST', `/internships/${plainStage3?.id}/supervision-requests`, otherT, {});
    check('a teacher proposes to supervise it (pending, the administration decides)', byTeacher.ok && byTeacher.body.request?.initiator === 'teacher' && byTeacher.body.request?.status === 'pending');
    check('…and the list marks it as requested by them', ((await send('GET', '/internships/supervision/unassigned', otherT)).body.internships as any[])
      .some((i) => String(i.internshipId) === String(plainStage3?.id) && i.requestedByMe === true));
    check('the teacher withdraws their own pending request', (await send('POST', `/internships/supervision-requests/${byTeacher.body.request?.id}/withdraw`, otherT, {})).ok);
    // A stage with NO type at all (feedback #493): the proposal must be saved and show on the student's file.
    // A type-less file can no longer be created where types exist (QA L6): it is legacy data, inserted as such.
    const untypedId = (await db.tenantQueryForTenant<{ id: string }>('acme',
      `INSERT INTO internships__internship (student_id, company, subject, start_date, end_date, status) VALUES ($1, 'U Corp', 'Untyped', $2::date, $3::date, 'submitted') RETURNING id::text AS id`,
      [String(bob.id), start, endAfterMonths(start, 4)]))[0].id;
    const untyped = { id: untypedId };
    const untypedReq = await send('POST', `/internships/${untyped?.id}/supervision-requests`, bobT, { teacherId: other.id });
    const untypedOv = await send('GET', `/internships/${untyped?.id}/pfe`, bobT);
    check('a proposal on a type-less stage is saved and listed on the student\'s file', untypedReq.ok && untypedOv.ok
      && (untypedOv.body.pfe?.supervisionRequests as any[])?.some((r) => String(r.id) === String(untypedReq.body.request?.id) && r.status === 'pending' && r.teacherName));

    // ========================================================================
    banner('7. Phase 4: tasks, journal, progress, authorization, mid-term');
    const st = await send('GET', `/internships/${sid}`, adminT);
    check('supervisor + validated paperwork → the stage is ready', st.body.internship?.status === 'ready' && String(st.body.internship?.supervisorTeacherId) === String(mentor.id));
    const msA = await send('POST', `/internships/${sid}/milestones`, adaT, { title: 'Analyse', weight: 3 });
    const msB = await send('POST', `/internships/${sid}/milestones`, adaT, { title: 'Déploiement', weight: 1 });
    check('the student enters the tasks of the specifications', msA.ok && msB.ok && msA.body.milestone?.reached === false);
    await send('POST', `/internships/${sid}/transition`, adminT, { status: 'in-progress' });
    const late = await send('POST', `/internships/${sid}/milestones`, adaT, { title: 'Recette', weight: 1 });
    check('…and may still add one once the stage has started', late.ok);
    await send('DELETE', `/internships/${sid}/milestones/${late.body.milestone?.id}`, adaT);
    check('the academic supervisor may edit an unvalidated task', (await send('PATCH', `/internships/${sid}/milestones/${msB.body.milestone.id}`, mentorT, { title: 'Déploiement final' })).ok);
    check('the student cannot validate their own task → 403', (await send('POST', `/internships/${sid}/milestones/${msA.body.milestone.id}/validate`, adaT, {})).status === 403);
    check('nor the academic supervisor by default → 403', (await send('POST', `/internships/${sid}/milestones/${msA.body.milestone.id}/validate`, mentorT, {})).status === 403);
    const v1 = await send('POST', `/internships/${sid}/milestones/${msA.body.milestone.id}/validate`, companyT, {});
    check('the company supervisor validates a task', v1.ok && v1.body.milestone?.reached === true);
    check('a validated task can no longer be edited or deleted → 400',
      (await send('PATCH', `/internships/${sid}/milestones/${msA.body.milestone.id}`, adaT, { title: 'x' })).status === 400
      && (await send('DELETE', `/internships/${sid}/milestones/${msA.body.milestone.id}`, adaT)).status === 400);
    check('withdrawing a validation needs a reason → 400', (await send('POST', `/internships/${sid}/milestones/${msA.body.milestone.id}/validate`, companyT, { validated: false })).status === 400);

    // Journal: one entry per WORKING day, within the period, never in the future.
    const workDays: string[] = [];
    for (let k = 1; workDays.length < 6 && k < 30; k++) { const d = iso(-k); const wd = new Date(`${d}T00:00:00Z`).getUTCDay(); if (wd !== 0 && wd !== 6) workDays.push(d); }
    let weekend = '';
    for (let k = 1; !weekend && k < 10; k++) { const d = iso(-k); const wd = new Date(`${d}T00:00:00Z`).getUTCDay(); if (wd === 0 || wd === 6) weekend = d; }
    const j1 = await send('POST', `/internships/${sid}/journal`, adaT, { entryDate: workDays[0], tasks: 'Spécifications', skills: 'UML', workMode: 'on_site', milestoneIds: [msB.body.milestone.id] });
    check('daily journal entry created on a working day', j1.ok && !!j1.body.entryId);
    check('a weekend day → 400', (await send('POST', `/internships/${sid}/journal`, adaT, { entryDate: weekend, tasks: 'x', workMode: 'remote' })).status === 400);
    check('one entry per day → 409', (await send('POST', `/internships/${sid}/journal`, adaT, { entryDate: workDays[0], tasks: 'again', workMode: 'remote' })).status === 409);
    check('a future date → 400', (await send('POST', `/internships/${sid}/journal`, adaT, { entryDate: iso(2), tasks: 'x', workMode: 'remote' })).status === 400);
    check('a date outside the period → 400', (await send('POST', `/internships/${sid}/journal`, adaT, { entryDate: iso(-60), tasks: 'x', workMode: 'remote' })).status === 400);
    check('a teacher cannot write the journal → 403', (await send('POST', `/internships/${sid}/journal`, mentorT, { entryDate: workDays[1], tasks: 'x', workMode: 'remote' })).status === 403);
    for (const d of workDays.slice(1, 4)) await send('POST', `/internships/${sid}/journal`, adaT, { entryDate: d, tasks: `Travail ${d}`, workMode: 'remote' });
    check('the student edits an entry', (await send('PATCH', `/internships/${sid}/journal/${j1.body.entryId}`, adaT, { tasks: 'Spécifications détaillées' })).ok);
    // Feedback #668: no time window any more — an entry written days ago is still the student's to correct.
    await db.tenantQueryForTenant('acme', `UPDATE internships__logbook_entry SET created_at = now() - interval '100 hours' WHERE id::text = $1`, [j1.body.entryId]);
    check('100 h later the student can still correct it', (await send('PATCH', `/internships/${sid}/journal/${j1.body.entryId}`, adaT, { tasks: 'Spécifications revues' })).ok);
    check('a teacher cannot lock it → 403', (await send('POST', `/internships/${sid}/journal/${j1.body.entryId}/lock`, mentorT, { reason: 'please' })).status === 403);
    check('locking needs a reason → 400', (await send('POST', `/internships/${sid}/journal/${j1.body.entryId}/lock`, adminT, {})).status === 400);
    const jLock = await send('POST', `/internships/${sid}/journal/${j1.body.entryId}/lock`, adminT, { reason: 'Journal arrêté pour la soutenance' });
    check('the Admin locks it (with a reason)', jLock.ok && !!jLock.body.lockedAt);
    check('locking it twice → 409', (await send('POST', `/internships/${sid}/journal/${j1.body.entryId}/lock`, adminT, { reason: 'encore une fois' })).status === 409);
    const lockedEdit = await send('PATCH', `/internships/${sid}/journal/${j1.body.entryId}`, adaT, { tasks: 'trop tard' });
    check('a locked entry cannot be changed → 400', lockedEdit.status === 400 && /locked/.test(JSON.stringify(lockedEdit.body)));
    const jlLocked = ((await send('GET', `/internships/${sid}/journal`, adaT)).body.entries as any[] ?? []).find((e) => e.id === j1.body.entryId);
    check('the journal shows it locked', jlLocked?.editable === false && !!jlLocked?.lockedAt);
    check('a teacher cannot unlock it → 403', (await send('POST', `/internships/${sid}/journal/${j1.body.entryId}/unlock`, mentorT, { reason: 'please' })).status === 403);
    check('unlocking needs a reason → 400', (await send('POST', `/internships/${sid}/journal/${j1.body.entryId}/unlock`, adminT, {})).status === 400);
    const unl = await send('POST', `/internships/${sid}/journal/${j1.body.entryId}/unlock`, adminT, { reason: 'Erreur de saisie signalée' });
    check('the Admin unlocks it (with a reason)', unl.ok && unl.body.lockedAt === null);
    check('…and the student can correct it again', (await send('PATCH', `/internships/${sid}/journal/${j1.body.entryId}`, adaT, { tasks: 'Spécifications corrigées' })).ok);
    check('the academic supervisor comments an entry', (await send('POST', `/internships/${sid}/journal/${j1.body.entryId}/comments`, mentorT, { body: 'Bien détaillé' })).ok);
    check('the company supervisor comments it too', (await send('POST', `/internships/${sid}/journal/${j1.body.entryId}/comments`, companyT, { body: 'Conforme' })).ok);
    check('the student cannot comment as a supervisor → 403', (await send('POST', `/internships/${sid}/journal/${j1.body.entryId}/comments`, adaT, { body: 'moi' })).status === 403);
    const jl = await send('GET', `/internships/${sid}/journal`, adaT);
    const e1 = ((jl.body.entries as any[]) ?? []).find((e) => e.id === j1.body.entryId);
    check('the journal lists both supervisors’ comments, by role', e1?.comments?.length === 2 && e1.comments.some((c: any) => c.authorRole === 'academic') && e1.comments.some((c: any) => c.authorRole === 'company'));

    const p0 = await send('GET', `/internships/${sid}/progress`, adaT);
    const pr = p0.body.progress ?? {};
    const expectPct = Math.round(((75 * 50 + (100 * 4 / pr.expectedDays) * 50) / 100) * 100) / 100;
    check('progress = tasks 75 % × 50 + journal (4 days) × 50', pr.tasksPct === 75 && pr.filledDays === 4 && Math.abs(pr.pct - expectPct) < 0.011);
    check('the calendar marks filled and missing working days', (pr.calendar as any[]).filter((d) => d.status === 'filled').length === 4 && (pr.calendar as any[]).some((d) => d.status === 'missing'));
    check('the history series ends at the current value', (pr.series as any[]).length >= 1 && (pr.series as any[])[(pr.series as any[]).length - 1].pct === pr.pct);
    const reported = (pr.milestones as any[]).find((m) => m.id === msB.body.milestone.id);
    check('a task reported in the journal is not counted until validated', reported?.reportedOn === workDays[0] && reported?.reached === false);

    // `journal_ai` formula (feedback #519): the AI decides which tasks a VALIDATED entry covers.
    {
      const keyBefore = process.env.ANTHROPIC_API_KEY;
      process.env.ANTHROPIC_API_KEY = 'test-mock';
      const entryOn = (d: string): string => ((jl.body.entries as any[]) ?? []).find((e) => e.entryDate === d)?.id;
      const prog = async () => (await send('GET', `/internships/${sid}/progress`, adaT)).body.progress ?? {};
      const idA = String(msA.body.milestone.id);
      const idB = String(msB.body.milestone.id);
      const calls: Array<{ prompt: string; entries: string[] }> = [];
      let cover: string[] = [idA, 'not-a-task'];
      MockAiProvider.setExtractHandler((req) => {
        const sent = JSON.parse(/<journal_entries>\n(.*)\n<\/journal_entries>/s.exec(req.prompt)![1]) as Array<{ entryId: string }>;
        calls.push({ prompt: req.prompt, entries: sent.map((e) => e.entryId) });
        return { entries: [...sent.map((e) => ({ entryId: e.entryId, taskIds: cover })), { entryId: j1.body.entryId, taskIds: [idA, idB] }] };
      });
      check('the Admin picks the AI formula', (await send('PUT', '/internships/settings', adminT, { progress: { formula: 'journal_ai' } })).body.settings?.progress?.formula === 'journal_ai');
      const a0 = await prog();
      check('journal_ai: nothing validated yet → 0 %, the company-validated task does not count', a0.formula === 'journal_ai' && a0.pct === 0 && a0.aiPendingEntries === 0 && (a0.milestones as any[]).every((m) => !m.reached));
      const rv1 = await send('PATCH', `/internships/${sid}/logbook/${entryOn(workDays[1])}/review`, mentorT, { status: 'approved' });
      const a1 = await prog();
      check('validating an entry sends it, with the task list, to the AI', rv1.ok && calls.length === 1 && calls[0].entries.length === 1
        && calls[0].prompt.includes(`Travail ${workDays[1]}`) && calls[0].prompt.includes('"title":"Analyse"') && !calls[0].prompt.includes('ada@acme.test'));
      check('…and the task the AI found covered counts by weight (3 of 4 → 75 %)', a1.pct === 75 && a1.aiPendingEntries === 0
        && (a1.milestones as any[]).find((m) => m.id === idA)?.reachedOn === workDays[1] && (a1.milestones as any[]).find((m) => m.id === idB)?.reached === false);
      check('an entry the AI was not asked about, and an unknown task id, are ignored',
        (await db.tenantQueryForTenant<{ n: number }>('acme', `SELECT count(*)::int AS n FROM internships__logbook_entry WHERE ai_milestone_ids IS NOT NULL`))[0].n === 1
        && JSON.stringify((await db.tenantQueryForTenant<{ v: unknown }>('acme', `SELECT ai_milestone_ids AS v FROM internships__logbook_entry WHERE id::text = $1`, [entryOn(workDays[1])]))[0].v) === JSON.stringify([idA]));
      check('the call is metered against the school as internship-progress',
        (await db.controlQuery<{ n: number }>(`SELECT count(*)::int AS n FROM ai_usage WHERE tenant_id = 'acme' AND feature = 'internship-progress' AND created_at > now() - interval '1 minute'`))[0].n >= 1);

      process.env.ANTHROPIC_API_KEY = '';
      const rv2 = await send('PATCH', `/internships/${sid}/logbook/${entryOn(workDays[2])}/review`, mentorT, { status: 'approved' });
      const a2 = await prog();
      check('AI unavailable: the validation still succeeds, the entry waits', rv2.ok && rv2.body.entry?.status === 'approved' && a2.pct === 75 && a2.aiPendingEntries === 1);
      process.env.ANTHROPIC_API_KEY = 'test-mock';
      cover = [idB];
      await send('PATCH', `/internships/${sid}/logbook/${entryOn(workDays[3])}/review`, mentorT, { status: 'approved' });
      const a3 = await prog();
      check('the next validation compares the waiting entry too, in one call → 100 %', calls.length === 2 && calls[1].entries.length === 2 && a3.pct === 100 && a3.aiPendingEntries === 0);

      await send('PATCH', `/internships/${sid}/logbook/${entryOn(workDays[1])}/review`, mentorT, { status: 'needs_revision', supervisorFeedback: 'Précisez' });
      const a4 = await prog();
      check('an entry sent back for revision loses its coverage', a4.pct === 25 && a4.aiPendingEntries === 0);
      await send('PATCH', `/internships/${sid}/milestones/${idB}`, mentorT, { title: 'Mise en production' });
      const a5 = await prog();
      check('rewording a task resets the comparisons: validated entries wait again', a5.pct === 0 && a5.aiPendingEntries === 2);
      await send('PATCH', `/internships/${sid}/milestones/${idB}`, mentorT, { title: 'Déploiement final' });

      MockAiProvider.setExtractHandler(null);
      if (keyBefore === undefined) delete process.env.ANTHROPIC_API_KEY; else process.env.ANTHROPIC_API_KEY = keyBefore;
      await send('PUT', '/internships/settings', adminT, { progress: { formula: null } });
      const back = await prog();
      check('back on the default formula, the figure is the weighted one again', back.formula === 'weighted' && back.aiPendingEntries === null && Math.abs(back.pct - expectPct) < 0.011);
    }

    // Validating the whole journal at once: a backdated stage arrives with every day written together,
    // and the `logbook` requirement to complete it wants none left awaiting review.
    {
      check('the overview says whether the company may validate the journal', (await send('GET', `/internships/${sid}/pfe`, adaT)).body.pfe?.journal?.companyMayValidate === false);
      check('the student cannot validate their own journal → 403', (await send('POST', `/internships/${sid}/journal/validate-all`, adaT, {})).status === 403);
      check('the company supervisor cannot either while the school does not allow it → 403', (await send('POST', `/internships/${sid}/journal/validate-all`, companyT, {})).status === 403);
      const before = ((await send('GET', `/internships/${sid}/journal`, adminT)).body.entries as any[]) ?? [];
      const awaiting = before.filter((e) => e.status === 'submitted').length;
      const va = await send('POST', `/internships/${sid}/journal/validate-all`, mentorT, {});
      const after = ((await send('GET', `/internships/${sid}/journal`, adminT)).body.entries as any[]) ?? [];
      check('the academic supervisor validates every entry awaiting review in one act', va.ok && awaiting >= 1 && va.body.validated === awaiting
        && after.every((e) => e.status !== 'submitted'));
      check('…an entry sent back for revision is left to the student', after.find((e) => e.entryDate === workDays[1])?.status === 'needs_revision');
      check('…and a second pass has nothing left to validate', (await send('POST', `/internships/${sid}/journal/validate-all`, mentorT, {})).body.validated === 0);
    }

    check('the student cannot authorize on the company’s behalf → 403', (await send('POST', `/internships/${sid}/company-authorization`, adaT, { authorized: true })).status === 403);
    check('final report blocked without company authorization → 400', (await send('PUT', `/internships/${sid}/report`, adaT, { filename: 'rapport.pdf', base64: pdf('report') })).status === 400);
    await send('PUT', '/internships/settings', adminT, { midTermThresholdPct: Math.max(0, Math.floor(pr.pct) - 1) });
    const midNoAuth = await send('POST', `/internships/${sid}/defenses`, adaT, {});
    check('progress enough but no company authorization → mid-term refused', midNoAuth.status === 400 && /company_authorization/.test(JSON.stringify(midNoAuth.body)) && !/progress_below/.test(JSON.stringify(midNoAuth.body)));
    check('the company supervisor authorizes', (await send('POST', `/internships/${sid}/company-authorization`, companyT, { authorized: true })).body.pfe?.companyAuthorized === true);
    await send('PUT', '/internships/settings', adminT, { midTermThresholdPct: Math.round((pr.pct + 0.01) * 100) / 100 });
    const under = await send('POST', `/internships/${sid}/defenses`, adaT, {});
    check('progress JUST UNDER the threshold → 400', under.status === 400 && /progress_below_threshold/.test(JSON.stringify(under.body)));
    const ovUnder = (await send('GET', `/internships/${sid}/pfe`, adaT)).body.pfe;
    check('…and the overview explains why the action is disabled', ovUnder?.midTerm?.eligible === false && ovUnder?.midTerm?.missing?.includes('progress_below_threshold'));
    await send('PUT', '/internships/settings', adminT, { midTermThresholdPct: pr.pct });
    const mid = await send('POST', `/internships/${sid}/defenses`, adaT, {});
    check('progress EXACTLY at the threshold (a minimum) → the mid-term request is filed', mid.ok && mid.body.defense?.status === 'requested');
    check('validations desk: the follow-up defense request is listed',
      ((await send('GET', '/internships/validations', adminT)).body.midTermRequests as any[] ?? []).some((m) => m.defenseId === String(mid.body.defense.id)));
    check('a second request → 409', (await send('POST', `/internships/${sid}/defenses`, adaT, {})).status === 409);
    check('accepting without date and jury → 400', (await send('POST', `/internships/defenses/${mid.body.defense.id}/decide`, adminT, { decision: 'validated' })).status === 400);
    const m1 = mail.sentLog.length;
    const midOk = await send('POST', `/internships/defenses/${mid.body.defense.id}/decide`, adminT, {
      decision: 'validated', scheduledAt: `${iso(5)}T10:00:00Z`, location: 'https://visio.example.test/suivi', jury: [{ teacherId: mentor.id, role: 'president' }],
    });
    check('staff accept it with date, link and jury; the student is mailed', midOk.body.defense?.status === 'accepted' && midOk.body.defense?.location === 'https://visio.example.test/suivi' && midOk.body.defense?.jury?.length === 1 && mail.sentLog.slice(m1).some((m) => m.to === 'ada@acme.test'));
    check('the final report can now be filed', (await send('PUT', `/internships/${sid}/report`, adaT, { filename: 'rapport.pdf', base64: pdf('report') })).ok);
    check('authorization cannot be withdrawn after the report → 400', (await send('POST', `/internships/${sid}/company-authorization`, companyT, { authorized: false, reason: 'changed mind' })).status === 400);
    await send('PUT', '/internships/settings', adminT, { midTermThresholdPct: 60 });

    // Daily reminder job: only tenants/stages that need it, once per day, and only for its own tenant.
    const remind = await send('POST', '/internships/journal/reminders/run', adminT, {});
    const remind2 = await send('POST', '/internships/journal/reminders/run', adminT, {});
    check('the reminder job runs for this school and is idempotent the same day', remind.ok && typeof remind.body.reminded === 'number' && remind2.body.reminded === 0);
    const cross = await (app.get(EventBus) as EventBus).request({
      targetPlugin: 'internships', operation: 'pfe.journal.remind', version: 1, tenantId: 'acme', source: 'e2e', correlationId: `x-${run}`, payload: { tenantId: 'globex' },
    });
    check('a job issued for another tenant is refused', !cross.ok && /another tenant/.test(cross.error?.message ?? ''));

    // ========================================================================
    banner('8. Phase 5: evaluation sheet, final defense, jury PV');
    const sheetEarly = await up(adaT, 'fiche-eval-scan');
    check('the signed evaluation sheet is refused before the last 15 days → 400', sheetEarly.status === 400 && /last 15 days/.test(JSON.stringify(sheetEarly.body)));
    await send('PUT', '/internships/settings', adminT, { evaluationSheet: { windowDays: 200 } });
    const sheet = (await up(adaT, 'fiche-eval-scan')).body;
    check('inside the window it is accepted (pending review)', sheet?.reviewStatus === 'pending');
    check('completion blocked while the signed sheet awaits review → 400', (await send('POST', `/internships/${sid}/transition`, adminT, { status: 'completed' })).status === 400);
    await rev(sheet.id, adminT, { decision: 'validated' });
    check('sheet validated → completed', (await send('POST', `/internships/${sid}/transition`, adminT, { status: 'completed' })).ok);
    check('a final defense with a two-member jury is refused (default minimum 3) → 400',
      (await send('POST', `/internships/${sid}/defenses/final`, adminT, { scheduledAt: `${iso(-1)}T09:00:00Z`, location: 'Salle B12', jury: [{ teacherId: mentor.id, role: 'president' }, { teacherId: other.id, role: 'rapporteur' }] })).status === 400);
    // A school may lower it (still covering the required roles): this one sits two-member juries.
    check('the school lowers the jury minimum to 2', (await send('PUT', '/internships/settings', adminT, { pv: { minJurors: 2 } })).body.settings?.pv?.minJurors === 2);
    check('a one-member jury is still refused → 400',
      (await send('POST', `/internships/${sid}/defenses/final`, adminT, { scheduledAt: `${iso(-1)}T09:00:00Z`, location: 'Salle B12', jury: [{ teacherId: mentor.id, role: 'president' }] })).status === 400);
    check('a final defense without any jury is refused → 400', (await send('POST', `/internships/${sid}/defenses/final`, adminT, { scheduledAt: `${iso(-1)}T09:00:00Z` })).status === 400);
    const m15 = mail.sentLog.length;
    const fin = await send('POST', `/internships/${sid}/defenses/final`, adminT, {
      scheduledAt: `${iso(-1)}T09:00:00Z`, location: 'Salle B12', jury: [{ teacherId: mentor.id, role: 'president' }, { teacherId: other.id, role: 'rapporteur' }],
    });
    check('the final defense is scheduled with its jury; student and jury are mailed', fin.body.defense?.status === 'accepted' && ['ada@acme.test', 'mentor@acme.test', 'other@acme.test'].every((to) => mail.sentLog.slice(m15).some((m) => m.to === to)));
    check('a student cannot set the jury → 403', (await send('PUT', `/internships/${sid}/pv/jury`, adaT, { members: [{ teacherId: mentor.id, role: 'president' }, { teacherId: other.id, role: 'member' }] })).status === 403);
    check('two presidents → 400', (await send('PUT', `/internships/${sid}/pv/jury`, adminT, { members: [{ teacherId: mentor.id, role: 'president' }, { teacherId: other.id, role: 'president' }] })).status === 400);
    const jury = await send('GET', `/internships/${sid}/pv`, adminT);
    check('the defense jury became the PV’s; PV open', jury.ok && jury.body.pv?.status === 'open' && jury.body.pv?.rows?.length === 2 && jury.body.pv?.missingRoles?.length === 0);
    check('a jury member who is not the supervisor can read the PV', (await send('GET', `/internships/${sid}/pv`, otherT)).ok);
    check('…and the final report', (await fetchFile(`/internships/${sid}/report/file`, otherT)).status === 200);
    check('a teacher off the jury cannot → 404', (await send('GET', `/internships/${sid}/pv`, thirdT)).status === 404);
    // A two-criterion grid: the technical grade is one rubric of the PV.
    await send('PUT', '/internships/settings', adminT, { pv: { grid: [
      { code: 'technical', label: 'Note technique', max: 20, weight: 2, technical: true },
      { code: 'oral', label: 'Présentation', max: 10, weight: 1, technical: false },
    ] } });
    check('a line with a criterion missing is refused → 400', (await send('PUT', `/internships/${sid}/pv/my-row`, otherT, { scores: { technical: 14 } })).status === 400);
    const draft = await send('PUT', `/internships/${sid}/pv/my-row`, otherT, { scores: { technical: 14, oral: 8 }, comment: 'Bon travail', teacherId: mentor.id });
    const rowsAfter = (draft.body.pv?.rows as any[]) ?? [];
    check('own row only (a body teacherId is ignored); saved as a draft', draft.ok && rowsAfter.find((r) => r.teacherId === String(other.id))?.submitted === false && rowsAfter.find((r) => r.teacherId === String(mentor.id))?.grade === null);
    check('a non-jury teacher cannot write a row → 404', (await send('PUT', `/internships/${sid}/pv/my-row`, thirdT, { scores: { technical: 20, oral: 10 } })).status === 404);
    const sub1 = await send('PUT', `/internships/${sid}/pv/my-row`, otherT, { scores: { technical: 14, oral: 8 }, comment: 'Bon travail', submit: true });
    const r1 = (sub1.body.pv?.rows as any[])?.find((r) => r.teacherId === String(other.id));
    check('submitted: weighted grid grade on 20 (14/20×2 + 8/10×1 → 14.67), technical grade on 20', sub1.ok && r1?.submitted === true && r1?.grade === 14.67 && r1?.technicalGrade === 14);
    check('a submitted line is frozen → 409', (await send('PUT', `/internships/${sid}/pv/my-row`, otherT, { scores: { technical: 20, oral: 10 } })).status === 409);
    const mentorView = await send('GET', `/internships/${sid}/pv`, mentorT);
    const hiddenRow = (mentorView.body.pv?.rows as any[])?.find((r) => r.teacherId === String(other.id));
    check('another member’s grade stays hidden until you submit yours', hiddenRow?.hidden === true && hiddenRow?.grade === null && mentorView.body.pv?.finalGrade === null);
    check('the student sees no grade before the validation', ((await send('GET', `/internships/${sid}/pv`, adaT)).body.pv?.rows as any[])?.every((r) => r.grade === null));
    check('the student cannot preview the draft PV → 404', (await fetchFile(`/internships/${sid}/pv.pdf`, adaT)).status === 404);
    const draftOnly = await send('PUT', `/internships/${sid}/pv/my-row`, mentorT, { scores: { technical: 17, oral: 9 } });
    check('…a draft does not reveal it either', ((draftOnly.body.pv?.rows as any[]) ?? []).find((r) => r.teacherId === String(other.id))?.hidden === true);
    check('validation refused while a member has not submitted → 400', (await send('POST', `/internships/${sid}/pv/lock`, adminT, {})).status === 400);
    check('validations desk: a PV with a line still open is not listed as ready',
      !((await send('GET', '/internships/validations', adminT)).body.pvsReady as any[] ?? []).some((p) => p.internshipId === String(sid)));
    const sub2 = await send('PUT', `/internships/${sid}/pv/my-row`, mentorT, { scores: { technical: 17, oral: 9 }, submit: true });
    const g2 = (sub2.body.pv?.rows as any[])?.find((r) => r.teacherId === String(mentor.id))?.grade;
    check('once submitted, the member sees the others', ((sub2.body.pv?.rows as any[]) ?? []).every((r) => r.hidden === false));
    check('validations desk: once every line is submitted the PV is listed as ready',
      ((await send('GET', '/internships/validations', adminT)).body.pvsReady as any[] ?? []).some((p) => p.internshipId === String(sid) && p.members === 2));
    const draftPdf = await fetchFile(`/internships/${sid}/pv.pdf`, otherT);
    check('a draft PV PDF can be previewed by the jury before the lock', draftPdf.status === 200 && draftPdf.buf.subarray(0, 5).toString() === '%PDF-');
    check('a Teacher cannot validate → 403', (await send('POST', `/internships/${sid}/pv/lock`, mentorT, {})).status === 403);
    const m2 = mail.sentLog.length;
    const locked = await send('POST', `/internships/${sid}/pv/lock`, adminT, {});
    const expectedFinal = Math.round(((r1.grade + g2) / 2) * 100) / 100;
    check('Admin validates: final grade = mean of the jury, technical grade kept', locked.ok && locked.body.pv?.status === 'locked' && locked.body.pv?.finalGrade === expectedFinal && locked.body.pv?.technicalGrade === 15.5 && !!locked.body.pv?.documentId);
    check('the internship is evaluated with that grade', (await send('GET', `/internships/${sid}`, adminT)).body.internship?.evaluationGrade === expectedFinal);
    check('after the lock no jury member can edit → 400', (await send('PUT', `/internships/${sid}/pv/my-row`, otherT, { scores: { technical: 20, oral: 10 } })).status === 400);
    check('the jury cannot be changed after the lock → 400', (await send('PUT', `/internships/${sid}/pv/jury`, adminT, { members: [{ teacherId: mentor.id, role: 'president' }, { teacherId: other.id, role: 'rapporteur' }] })).status === 400);
    const pv1 = await fetchFile(`/internships/${sid}/pv.pdf`, adaT);
    const pv2 = await fetchFile(`/internships/${sid}/pv.pdf`, otherT);
    check('the locked PV PDF is stored once and served unchanged', pv1.status === 200 && pv1.buf.equals(pv2.buf));
    check('the student and both jury members were mailed', ['ada@acme.test', 'mentor@acme.test', 'other@acme.test'].every((to) => mail.sentLog.slice(m2).some((m) => m.to === to)));
    check('reopening needs a reason → 400', (await send('POST', `/internships/${sid}/pv/reopen`, adminT, {})).status === 400);
    check('a Teacher cannot reopen → 403', (await send('POST', `/internships/${sid}/pv/reopen`, mentorT, { reason: 'erreur de note' })).status === 403);
    const reo = await send('POST', `/internships/${sid}/pv/reopen`, adminT, { reason: 'Erreur de report de note' });
    check('the Admin reopens explicitly: open again, every line back to draft', reo.ok && reo.body.pv?.status === 'open' && reo.body.pv?.reopenCount === 1 && (reo.body.pv?.rows as any[]).every((r) => r.submitted === false));
    for (const t of [otherT, mentorT]) await send('PUT', `/internships/${sid}/pv/my-row`, t, { scores: { technical: 16, oral: 8 }, submit: true });
    const relock = await send('POST', `/internships/${sid}/pv/lock`, adminT, {});
    check('re-validated: a NEW PV PDF (the old one kept, superseded)', relock.ok && relock.body.pv?.documentId && relock.body.pv.documentId !== locked.body.pv.documentId);
    const allDocs = ((await send('GET', `/internships/${sid}/documents`, adminT)).body.documents as any[]) ?? [];
    check('…both PV versions exist, exactly one is current', allDocs.filter((d) => d.kind === 'pv-jury').length === 2 && allDocs.filter((d) => d.kind === 'pv-jury' && !d.supersededAt).length === 1);
    await send('PUT', '/internships/settings', adminT, { pv: { grid: null }, evaluationSheet: { windowDays: 15 } });

    // ========================================================================
    banner('9. Audit trail + isolation');
    const events = ((await send('GET', `/internships/${sid}/events`, adminT)).body.events as any[]) ?? [];
    const kinds = new Set(events.map((e) => e.kind));
    check('every sub-workflow move is in the history',
      ['document_reviewed', 'letter_issued', 'company_account', 'supervision_requested', 'supervision_decided', 'company_authorization', 'journal_entry',
        'journal_locked', 'journal_unlocked', 'journal_comment', 'task_validated', 'defense_requested', 'defense_decided', 'defense_scheduled', 'pv_jury_set', 'pv_row_saved',
        'pv_row_submitted', 'pv_locked', 'pv_reopened'].every((k) => kinds.has(k)));
    const reviewEv = events.find((e) => e.kind === 'document_reviewed' && e.details?.to === 'rejected');
    check('…with who, from→to and the reason', reviewEv?.actorRole === 'Admin' && reviewEv?.details?.from === 'pending' && reviewEv?.reason === 'Signature manquante');
    check('the reopening is audited with its author and reason', events.some((e) => e.kind === 'pv_reopened' && e.reason === 'Erreur de report de note' && e.actorRole === 'Admin'));
    check('no grade is written into the history of a PV line', events.filter((e) => e.kind === 'pv_row_saved' || e.kind === 'pv_row_submitted').every((e) => e.details?.grade === undefined));
    const studentView = ((await send('GET', `/internships/${sid}/events`, adaT)).body.events as any[]) ?? [];
    check('the student does not see who acted', studentView.length > 0 && studentView.every((e) => e.actorId === null && e.actorName === null));
    check('another tenant cannot reach the dossier → 404', (await send('GET', `/internships/${sid}/pfe`, globexAdminT)).status === 404);

    banner('10. Upload protections');
    const cookieOnly = await fetch(`${B}/internships/${sid}/documents`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: `token=${adaT}` }, body: JSON.stringify({ kind: 'autre', filename: 'c.pdf', base64: pdf('c') }),
    });
    check('an upload authenticated by cookie only is refused (CSRF) → 401/403', [401, 403].includes(cookieOnly.status));
    process.env.INTERNSHIP_UPLOAD_RATE = '2';
    const cydT = tok('pfe-cyd', 'cyd@acme.test', 'acme', 'Student');
    const burst: number[] = [];
    for (let i = 0; i < 3; i++) burst.push((await send('POST', `/internships/${cydStage.id}/documents`, cydT, { kind: 'autre', filename: `r${i}.pdf`, base64: pdf(`r${i}`) })).status);
    delete process.env.INTERNSHIP_UPLOAD_RATE;
    check('uploads are rate-limited per user → 429', burst[0] < 300 && burst[2] === 429);
  } finally {
    for (const id of createdUsers) {
      await db.controlQuery(`DELETE FROM user_tenants WHERE user_id = $1`, [id]).catch(() => undefined);
      await db.controlQuery(`DELETE FROM users WHERE id = $1`, [id]).catch(() => undefined);
    }
    for (const tbl of PFE_TABLES) await db.tenantQueryForTenant('acme', `DELETE FROM ${tbl}`).catch(() => undefined);
    await db.tenantQueryForTenant('acme', `DELETE FROM internships__company c WHERE c.created_at >= $1::timestamptz
      AND NOT EXISTS (SELECT 1 FROM internships__offer o WHERE o.company_id = c.id)
      AND NOT EXISTS (SELECT 1 FROM internships__internship i WHERE i.company_id = c.id)`, [runStarted]).catch(() => undefined);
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
