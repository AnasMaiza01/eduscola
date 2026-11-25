import 'reflect-metadata';
import { randomUUID } from 'crypto';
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
 * Server-side rules from the QA report « iTeam University – Rapport de test du workflow Stages »
 * (2026-11-25), one section per report ID:
 *
 *   L1/T1  a Student account without a student record has no internship space and is refused
 *   L2/L22 the period must fall in the date window (start ≥ today − 30 days, end ≤ end of next year)
 *   L3     no overlap with another live stage of the same student (drafts count), on submit,
 *          staff create and staff update; a staff override needs a written reason, recorded
 *   L6     a staff-created file goes through validation and needs a type
 *   L14/C5 the 4–6 month band is the PFE one; other types fall back to their own band
 *   L4/T8  the journal opens from the start date on an approved file, and says so
 *   L9/L10 end-of-stage actions (company authorization, evaluation sheet) wait for the start
 *   L11    the company supervisor is never a student (own e-mail, another record, a Student account)
 *   L15–17 reject (reason), « À corriger » distinct from a draft, withdraw ≠ cancel
 *   T3     the company supervisor's first and last name are kept apart
 *
 * L12 (verified company) and L5/C8 (task validation by the company supervisor) are covered by
 * e2e:internships-pfe, on its real company-supervisor account.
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
/** start + n months − 1 day. */
const endAfterMonths = (start: string, n: number): string => {
  const d = new Date(`${start}T00:00:00Z`);
  const e = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, d.getUTCDate()));
  return new Date(e.getTime() - 86400000).toISOString().slice(0, 10);
};
/** The latest weekday on or before `offsetDays` from today. */
const weekdayAtOrBefore = (offsetDays: number): string => {
  for (let off = offsetDays; ; off--) {
    const d = iso(off);
    const w = new Date(`${d}T00:00:00Z`).getUTCDay();
    if (w !== 0 && w !== 6) return d;
  }
};

const TABLES = [
  'internships__company_fallback_access', 'internships__journal_comment', 'internships__reminder_log', 'internships__milestone',
  'internships__supervision_request', 'internships__event', 'internships__external_token', 'internships__logbook_entry',
  'internships__document', 'internships__application', 'internships__internship', 'internships__settings',
  'students__student', 'teachers__teacher',
];

async function main(): Promise<void> {
  loadDotenv(process.cwd());
  process.env.MAIL_ENABLED = 'false';
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error('AUTH_SECRET must be set to run the internships-qa-rules e2e');

  const app = await NestFactory.create(TestBackendModule, { logger: false });
  const migrations = app.get(MigrationRunner);
  const repo = app.get(ControlPlaneRepo);
  const provisioning = app.get(ProvisioningService);
  const runtime = app.get(PluginRuntime);
  const db = app.get(Database);

  await migrations.runControlPlane();
  if (!(await repo.getTenant('acme'))) await provisioning.provisionTenant('acme', 'Acme Institute');
  const plugins = [studentsPlugin, teachersPlugin, internshipsPlugin, documentsPlugin];
  for (const p of plugins) await runtime.register(p);
  await repo.updateSubscription('acme', 'enterprise');
  for (const p of plugins) {
    await repo.grantEntitlement('acme', p.manifest.entitlement);
    await runtime.enableForTenant('acme', p.manifest.id);
  }
  const wipe = async () => {
    for (const tbl of TABLES) await db.tenantQueryForTenant('acme', `DELETE FROM ${tbl}`).catch(() => undefined);
    await db.tenantQueryForTenant('acme', `DELETE FROM internships__type WHERE code LIKE 'e2e-qa-%'`).catch(() => undefined);
  };
  await wipe();
  const createdUsers: string[] = [];

  const PORT = Number(process.env.E2E_INTERNSHIPS_QA_PORT ?? 4127);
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
  const tok = (userId: string, email: string, role: string) => jwt.sign({ userId, email, tenantId: 'acme', role }, secret, { algorithm: 'HS256', expiresIn: 3600 });
  const said = (r: { body: any }, re: RegExp) => re.test(JSON.stringify(r.body ?? {}));
  const run = Date.now().toString(36);

  try {
    const adminT = tok('qa-admin', 'admin@acme.test', 'Admin');
    const managerT = tok('qa-manager', 'manager@acme.test', 'Manager');
    const plain = tok('qa-plain', 'acme@e2e.test', '');
    const mkStudent = async (key: string) => {
      const email = `${key}-${run}@acme.test`;
      const s = (await send('POST', '/students', plain, { name: `QA ${key}`, email })).body.student as { id: string };
      return { ...s, email, t: tok(`qa-${key}-${run}`, email, 'Student') };
    };
    const ada = await mkStudent('ada');
    const bob = await mkStudent('bob');
    const cyd = await mkStudent('cyd');
    const dan = await mkStudent('dan');

    const oblig = (await send('POST', '/internships/types', adminT, {
      code: 'e2e-qa-oblig', label: 'QA stage obligatoire', pfeWorkflow: false, nature: 'mandatory',
      requiresConvention: true, requiresAcademicSupervisor: false, requiresCompanySupervisor: false,
    })).body.type as { id: string };
    const pfe = (await send('POST', '/internships/types', adminT, {
      code: 'e2e-qa-pfe', label: 'QA PFE', pfeWorkflow: true,
      requiresConvention: true, requiresAcademicSupervisor: false, requiresCompanySupervisor: false,
      requiredDocuments: [], completionDocuments: ['fiche-eval-scan'],
    })).body.type as { id: string };
    check('setup: a non-PFE and a PFE type', !!oblig?.id && !!pfe?.id);
    const declare = (s: { t: string }, body: Record<string, unknown>) => send('POST', '/internships/declare', s.t, { typeId: oblig.id, company: 'QA Corp', subject: 'QA', ...body });
    const eventsOf = async (id: string) => ((await send('GET', `/internships/${id}/events`, adminT)).body.events as any[]) ?? [];

    // ======================================================================
    banner('L14/C5 — the 4–6 month band is the PFE one; another type has its own band');
    const st = await send('GET', '/internships/settings', adminT);
    check('defaults: PFE 4–6 months, other types 0–6 months, window 30 days / 1 year',
      st.body.settings?.durationMonths?.min === 4 && st.body.settings?.durationMonths?.max === 6
      && st.body.settings?.nonPfeDurationMonths?.min === 0 && st.body.settings?.nonPfeDurationMonths?.max === 6
      && st.body.settings?.dates?.maxPastDays === 30 && st.body.settings?.dates?.futureAcademicYears === 1);
    const week = await declare(dan, { startDate: iso(14), endDate: iso(18) });
    check('a one-week compulsory stage is accepted (QA L14)', week.ok && week.body.internship?.status === 'draft');
    const sevenMonths = await declare(dan, { startDate: iso(100), endDate: endAfterMonths(iso(100), 7) });
    check('…but not seven months (band max 6) → 400', sevenMonths.status === 400 && said(sevenMonths, /at most 6 months/));
    const pfeWeek = await declare(dan, { typeId: pfe.id, startDate: iso(14), endDate: iso(18) });
    check('a one-week PFE is still refused (4 months minimum) → 400', pfeWeek.status === 400 && said(pfeWeek, /at least 4 months/));
    const types = (await send('GET', '/internships/types', adminT)).body.types as any[];
    check('the type list reports each band', JSON.stringify(types.find((x) => x.code === 'e2e-qa-oblig')?.periodMonths) === JSON.stringify({ min: 0, max: 6 })
      && JSON.stringify(types.find((x) => x.code === 'e2e-qa-pfe')?.periodMonths) === JSON.stringify({ min: 4, max: 6 }));
    await send('POST', `/internships/${week.body.internship?.id}/transition`, dan.t, { status: 'withdrawn' });

    // ======================================================================
    banner('L2/L22 — the date window');
    const past = await declare(ada, { startDate: iso(-200), endDate: iso(-60), submit: true });
    check('QA L2: a stage entirely in the past cannot be submitted → 400', past.status === 400 && said(past, /cannot start before/));
    const pastDraft = ((await send('GET', `/internships/student/${ada.id}`, adminT)).body.internships as any[]).find((i) => i.startDate === iso(-200));
    check('…the student keeps it as a draft to correct', pastDraft?.status === 'draft');
    const pastStaff = await send('POST', '/internships', adminT, { studentId: bob.id, typeId: oblig.id, company: 'Past SARL', subject: 'Past', startDate: iso(-200), endDate: iso(-60) });
    check('…nor created by the office → 400', pastStaff.status === 400 && said(pastStaff, /cannot start before/));
    check('…and the refused staff file is not left behind', ((await send('GET', `/internships/student/${bob.id}`, adminT)).body.internships as any[]).length === 0);
    const shortWhy = await send('POST', '/internships', adminT, { studentId: bob.id, typeId: oblig.id, company: 'Past SARL', subject: 'Past', startDate: iso(-200), endDate: iso(-60), override: true, overrideReason: 'ok' });
    check('an override needs a reason of at least 5 characters → 400', shortWhy.status === 400 && said(shortWhy, /at least 5 characters/));
    const noWhy = await send('POST', '/internships', adminT, { studentId: bob.id, typeId: oblig.id, company: 'Past SARL', subject: 'Past', startDate: iso(-200), endDate: iso(-60), override: true });
    check('an override with no reason at all asks for one → 400', noWhy.status === 400 && said(noWhy, /at least 5 characters/));
    const forcedPast = await send('POST', '/internships', adminT, { studentId: bob.id, typeId: oblig.id, company: 'Past SARL', subject: 'Past', startDate: iso(-200), endDate: iso(-60), override: true, overrideReason: 'Stage effectué, déclaré en retard' });
    check('the office may keep it with a written override', forcedPast.ok && forcedPast.body.internship?.status === 'submitted');
    const ovr = (await eventsOf(forcedPast.body.internship?.id)).find((e) => e.kind === 'calendar_override');
    check('…recorded with the actor, the reason and the rule broken', !!ovr && ovr.actorName === 'admin@acme.test' && /en retard/.test(ovr.reason ?? '')
      && (ovr.details?.issues as string[] | undefined)?.some((x) => /cannot start before/.test(x)) === true);
    const bobOwn = await send('GET', `/internships/${forcedPast.body.internship?.id}/events`, bob.t);
    check('…the student sees that the dates were kept, not who did it nor the office\'s internal detail', bobOwn.ok
      && (bobOwn.body.events as any[]).some((e) => e.kind === 'calendar_override' && e.actorName === null && e.details?.issues === undefined));
    const farFuture = await declare(cyd, { startDate: iso(1000), endDate: iso(1060), submit: true });
    check('QA L22: a stage ending years from now cannot be submitted → 400', farFuture.status === 400 && said(farFuture, /cannot end after/));
    const studentOverride = await declare(cyd, { startDate: iso(-200), endDate: iso(-60), submit: true, override: true, overrideReason: 'je veux' });
    check('a student cannot override the date rules → 400', studentOverride.status === 400 && said(studentOverride, /cannot start before/));

    // ======================================================================
    banner('L3 — no two live stages of one student over the same days');
    const a1 = await declare(ada, { startDate: iso(10), endDate: iso(60) });
    check('the student has a draft A', a1.ok && a1.body.internship?.status === 'draft');
    const a2 = await declare(ada, { startDate: iso(30), endDate: iso(90), submit: true });
    check('QA L3: a request overlapping her own DRAFT cannot be submitted → 400', a2.status === 400 && said(a2, /overlaps internship #\d+/));
    const a2Id = ((await send('GET', `/internships/student/${ada.id}`, adminT)).body.internships as any[]).find((i) => i.startDate === iso(30))?.id;
    const withdrawA1 = await send('POST', `/internships/${a1.body.internship?.id}/transition`, ada.t, { status: 'withdrawn' });
    check('QA L17: the student withdraws A (→ withdrawn, no reason needed)', withdrawA1.ok && withdrawA1.body.internship?.status === 'withdrawn');
    const a2Submit = await send('POST', `/internships/${a2Id}/transition`, ada.t, { status: 'submitted' });
    check('a withdrawn stage no longer blocks: B is submitted', a2Submit.ok && a2Submit.body.internship?.status === 'submitted');
    const staffOverlap = await send('POST', '/internships', adminT, { studentId: ada.id, typeId: oblig.id, company: 'Dup SARL', subject: 'Dup', startDate: iso(40), endDate: iso(70) });
    check('the office cannot create a stage overlapping a live one either → 400', staffOverlap.status === 400 && said(staffOverlap, /overlaps internship #/));
    const c1 = await send('POST', '/internships', adminT, { studentId: ada.id, typeId: oblig.id, company: 'Later SARL', subject: 'Later', startDate: iso(200), endDate: iso(230) });
    check('a later, separate stage is fine (submitted)', c1.ok && c1.body.internship?.status === 'submitted');
    await send('POST', `/internships/${c1.body.internship?.id}/transition`, adminT, { status: 'approved' });
    const moveIn = await send('PATCH', `/internships/${c1.body.internship?.id}`, adminT, { startDate: iso(50), endDate: iso(80) });
    check('…and the office cannot move its dates onto B → 400', moveIn.status === 400 && said(moveIn, /overlaps internship #/));
    const moveForced = await send('PATCH', `/internships/${c1.body.internship?.id}`, adminT, { startDate: iso(50), endDate: iso(80), override: true, overrideReason: 'Deux missions à mi-temps' });
    check('…unless it overrides in writing', moveForced.ok && moveForced.body.internship?.startDate === iso(50)
      && (await eventsOf(c1.body.internship?.id)).some((e) => e.kind === 'calendar_override' && /mi-temps/.test(e.reason ?? '')));
    // While C sits on B's days, B could not be resubmitted either: the office moves C back out.
    const moveOut = await send('PATCH', `/internships/${c1.body.internship?.id}`, adminT, { startDate: iso(200), endDate: iso(230) });
    check('…and moving it back out needs no override', moveOut.ok && moveOut.body.internship?.startDate === iso(200));

    // ======================================================================
    banner('L6 — a staff-created file goes through validation and needs a type');
    const noType = await send('POST', '/internships', adminT, { studentId: cyd.id, company: 'NoType', subject: 'x', startDate: iso(10), endDate: iso(40) });
    check('QA L6: no type → 400 (no « Aucun type » path)', noType.status === 400 && said(noType, /internship type is required/));
    const ev1 = await eventsOf(c1.body.internship?.id);
    check('a staff file was created, then SUBMITTED — never marked approved without a decision',
      ev1.some((e) => e.kind === 'created' && e.toStatus === 'draft') && ev1.some((e) => e.kind === 'status_changed' && e.fromStatus === 'draft' && e.toStatus === 'submitted')
      && ev1.some((e) => e.toStatus === 'approved' && e.actorName === 'admin@acme.test'));
    const statusIgnored = await send('POST', '/internships', adminT, { studentId: cyd.id, typeId: oblig.id, company: 'Skip SARL', subject: 'Skip', startDate: iso(300), endDate: iso(320), status: 'in-progress' });
    check('a status sent with the creation is ignored (no skipped phase)', statusIgnored.ok && statusIgnored.body.internship?.status === 'submitted');

    // ======================================================================
    banner('L15/L16/L17 — reject, « À corriger », withdraw ≠ cancel');
    const noReason = await send('POST', `/internships/${statusIgnored.body.internship?.id}/transition`, adminT, { status: 'rejected' });
    check('QA L15: rejecting needs a reason → 400', noReason.status === 400);
    const rejected = await send('POST', `/internships/${statusIgnored.body.internship?.id}/transition`, managerT, { status: 'rejected', reason: 'Entreprise hors périmètre' });
    check('QA L15: the office rejects with a reason (→ rejected)', rejected.ok && rejected.body.internship?.status === 'rejected');
    const prob = await send('POST', `/internships/${a2Id}/problem`, adminT, { message: 'Précisez le sujet' });
    const back = (await send('GET', `/internships/${a2Id}`, adminT)).body.internship;
    check('QA L16: a request sent back is « À corriger » (returned), not a draft', prob.ok && prob.body.sentBack === true && back?.status === 'returned');
    const fix = await send('PATCH', `/internships/${a2Id}`, ada.t, { subject: 'Sujet précisé' });
    check('…the student corrects it', fix.ok && fix.body.internship?.subject === 'Sujet précisé');
    const resub = await send('POST', `/internships/${a2Id}/transition`, ada.t, { status: 'submitted' });
    check('…and resubmits it', resub.ok && resub.body.internship?.status === 'submitted');
    check('QA L17: a student cannot CANCEL → 403', (await send('POST', `/internships/${a2Id}/transition`, ada.t, { status: 'cancelled', reason: 'x' })).status === 403);
    check('QA L17: the office cannot WITHDRAW for the student → 403', (await send('POST', `/internships/${a2Id}/transition`, adminT, { status: 'withdrawn' })).status === 403);
    const wd = (await send('GET', `/internships/${a1.body.internship?.id}`, adminT)).body.internship;
    check('a withdrawn file is terminal (no next status)', wd?.status === 'withdrawn' && (wd?.nextStatuses as string[]).length === 0);
    const cancelled = await send('POST', `/internships/${a2Id}/transition`, adminT, { status: 'cancelled', reason: 'Doublon' });
    check('the office cancels with a reason (→ cancelled, distinct from withdrawn)', cancelled.ok && cancelled.body.internship?.status === 'cancelled');

    // ======================================================================
    banner('L4/T8 — the journal opens from the start date on an approved file');
    const jStart = weekdayAtOrBefore(-10);
    const d1 = await send('POST', '/internships', adminT, { studentId: bob.id, typeId: oblig.id, company: 'Journal SARL', subject: 'Journal', startDate: jStart, endDate: iso(50) });
    await send('POST', `/internships/${d1.body.internship?.id}/transition`, adminT, { status: 'approved' });
    const d1Now = (await send('GET', `/internships/${d1.body.internship?.id}`, adminT)).body.internship;
    check('approved, convention missing → agreement pending', d1Now?.status === 'agreement_pending');
    const late = await send('POST', `/internships/${d1Now?.id}/journal`, bob.t, { entryDate: jStart, tasks: 'Accueil et installation', workMode: 'on_site', milestoneIds: [] });
    check('QA L4: the student writes a past day while the convention is pending (late entry)', late.ok);
    const jl = await send('GET', `/internships/${d1Now?.id}/journal`, bob.t);
    check('QA T8: the journal says it is OPEN, from its start date', jl.ok && jl.body.state === 'open' && jl.body.opensOn === jStart);
    const fut = await send('POST', '/internships', adminT, { studentId: cyd.id, typeId: oblig.id, company: 'Futur SARL', subject: 'Futur', startDate: iso(400), endDate: iso(430), override: true, overrideReason: 'Fin après la borne, accordé' });
    await send('POST', `/internships/${fut.body.internship?.id}/transition`, adminT, { status: 'approved' });
    const futOv = await send('GET', `/internships/${fut.body.internship?.id}/pfe`, adminT);
    check('QA T8: a stage that has not started yet is « not yet open », never « closed »', futOv.ok && futOv.body.pfe?.journal?.state === 'not_yet_open');
    const wdOv = await send('GET', `/internships/${a1.body.internship?.id}/pfe`, adminT);
    check('…and a withdrawn file\'s journal is closed', wdOv.ok && wdOv.body.pfe?.journal?.state === 'closed');

    // ======================================================================
    banner('L9/L10 — end-of-stage actions wait for the start');
    const pStart = iso(-10);
    const p1 = await send('POST', '/internships', adminT, { studentId: dan.id, typeId: pfe.id, company: 'PFE SARL', subject: 'PFE', startDate: pStart, endDate: endAfterMonths(pStart, 4) });
    await send('POST', `/internships/${p1.body.internship?.id}/transition`, adminT, { status: 'approved' });
    const p1Now = (await send('GET', `/internships/${p1.body.internship?.id}`, adminT)).body.internship;
    check('a PFE approved, not started', !!p1Now && ['agreement_pending', 'ready'].includes(p1Now.status));
    const auth = await send('POST', `/internships/${p1Now.id}/company-authorization`, adminT, { authorized: true, reason: 'pour le compte de l’entreprise' });
    check('QA L10: the company authorization cannot be given before the start → 400', auth.status === 400 && said(auth, /once the internship has started/));
    const sheet = await send('POST', `/internships/${p1Now.id}/documents`, adminT, { kind: 'fiche-eval-scan', filename: 'fiche.pdf', base64: pdf('fiche') });
    check('QA L9: the evaluation sheet cannot be filed before the start → 400', sheet.status === 400 && said(sheet, /filed once the internship has started/));
    const p1Ov = await send('GET', `/internships/${p1Now.id}/pfe`, adminT);
    check('QA L9: the overview does not offer the evaluation sheet yet', p1Ov.ok && p1Ov.body.pfe?.evaluationSheet?.open === false);

    // ======================================================================
    banner('L11 — the company supervisor is never a student');
    const own = await declare(cyd, { startDate: iso(500), endDate: iso(530), professionalSupervisorName: 'Moi', professionalSupervisorEmail: cyd.email });
    check('QA L11: the student\'s own e-mail is refused → 400', own.status === 400 && said(own, /belongs to a student account/));
    const otherRecord = await declare(cyd, { startDate: iso(500), endDate: iso(530), professionalSupervisorName: 'Bob', professionalSupervisorEmail: bob.email });
    check('QA L11: another student\'s e-mail is refused → 400', otherRecord.status === 400 && said(otherRecord, /belongs to a student account/));
    const ghostEmail = `ghost-${run}@acme.test`;
    const ghostId = randomUUID();
    await repo.insertUser(ghostId, ghostEmail, 'x', 'acme');
    await repo.assignRoleByName('acme', ghostId, 'Student');
    createdUsers.push(ghostId);
    const account = await declare(cyd, { startDate: iso(500), endDate: iso(530), professionalSupervisorName: 'Ghost', professionalSupervisorEmail: ghostEmail });
    check('QA L11: an e-mail holding a Student account (no record) is refused → 400', account.status === 400 && said(account, /belongs to a student account/));
    const okSup = await declare(cyd, { startDate: iso(500), endDate: iso(530), professionalSupervisorFirstName: 'Nadia', professionalSupervisorLastName: 'Ben Ammar', professionalSupervisorEmail: `nadia-${run}@entreprise.test` });
    check('a real company e-mail is accepted', okSup.ok);
    const pfeForm = await send('PUT', `/internships/${p1Now.id}/pfe-form`, adminT, {
      company: 'PFE SARL', subject: 'PFE', startDate: pStart, endDate: endAfterMonths(pStart, 4),
      companySupervisor: { firstName: 'X', lastName: 'Y', email: dan.email, phone: '+216 71 000 000', position: 'Chef' },
    });
    check('QA L11: the PFE form refuses a student e-mail too → 400', pfeForm.status === 400 && said(pfeForm, /belongs to a student account/));

    // ======================================================================
    banner('T3 — first and last name of the company supervisor');
    check('QA T3: first and last name are stored apart and joined for display', okSup.body.internship?.companySupervisorFirstName === 'Nadia'
      && okSup.body.internship?.companySupervisorLastName === 'Ben Ammar' && okSup.body.internship?.professionalSupervisorName === 'Nadia Ben Ammar');
    const single = await declare(dan, { startDate: iso(600), endDate: iso(620), professionalSupervisorName: 'Mohamed Ben Salah', professionalSupervisorEmail: `mbs-${run}@entreprise.test` });
    const singleOv = await send('GET', `/internships/${single.body.internship?.id}/pfe`, dan.t);
    check('QA T3: a single typed name is split for the form, never copied whole into the first name',
      singleOv.ok && singleOv.body.pfe?.companySupervisor?.firstName === 'Mohamed' && singleOv.body.pfe?.companySupervisor?.lastName === 'Ben Salah');

    // ======================================================================
    banner('L1/T1 — a Student account without a student record');
    const ghostT = tok(ghostId, ghostEmail, 'Student');
    const ui = await send('GET', '/internships/ui', ghostT);
    check('QA L1: no « My internship » space for an account with no student record', ui.ok && !(ui.body.spaces as any[] ?? []).some((s) => s.id === 'student'));
    const realUi = await send('GET', '/internships/ui', ada.t);
    check('…while a linked student keeps it', realUi.ok && (realUi.body.spaces as any[] ?? []).some((s) => s.id === 'student'));
    const ghostDeclare = await send('POST', '/internships/declare', ghostT, { typeId: oblig.id, company: 'X', subject: 'Y', startDate: iso(10), endDate: iso(20) });
    check('QA T1: its declaration is refused with a stable message the interface translates → 403', ghostDeclare.status === 403 && said(ghostDeclare, /only a student can declare an internship/));
  } finally {
    for (const id of createdUsers) {
      await db.controlQuery(`DELETE FROM user_tenants WHERE user_id = $1`, [id]).catch(() => undefined);
      await db.controlQuery(`DELETE FROM users WHERE id = $1`, [id]).catch(() => undefined);
    }
    await wipe();
    await app.close();
  }

  const total = Object.keys(results).length;
  const passed = Object.values(results).filter(Boolean).length;
  console.log(`\n${passed}/${total} checks passed`);
  process.exit(passed === total ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
