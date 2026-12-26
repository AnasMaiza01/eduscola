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
import healthPlugin from '@eduscola/plugin-health-internships';
import * as jwt from 'jsonwebtoken';
import { GatewayModule } from '../../gateway/src/gateway.module';
import { applyBodyLimits } from '../../gateway/src/body-limits';

/* eslint-disable no-console */
/**
 * Health internships end-to-end suite: dossier sanitaire (uploaded proofs,
 * submit, verify / send back), applications and the department quota, the
 * carnet d'évaluation (school grid, staff entry, the supervisor's one-use link)
 * and the suivi pédagogique (staff-only notes, overview alerts).
 *
 * Runs on the shared `acme` tenant: it empties only the plugin's own tables and
 * removes the two students it creates.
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

const HEALTH_TABLES = [
  'health_internships__department_supervisor',
  'health_internships__followup_entry',
  'health_internships__evaluation_token',
  'health_internships__evaluation_score',
  'health_internships__evaluation',
  'health_internships__evaluation_criterion',
  'health_internships__placement',
  'health_internships__clearance_document',
  'health_internships__student_clearance',
  'health_internships__hospital_department',
  'health_internships__hospital',
  'health_internships__drs_region_quotas',
];

async function main(): Promise<void> {
  loadDotenv(process.cwd());
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error('AUTH_SECRET must be set to run the health-internships e2e');

  const app = await NestFactory.create(TestBackendModule, { logger: false, bodyParser: false });
  applyBodyLimits(app);
  const repo = app.get(ControlPlaneRepo);
  const runtime = app.get(PluginRuntime);
  const db = app.get(Database);

  await app.get(MigrationRunner).runControlPlane();
  if (!(await repo.getTenant('acme'))) await app.get(ProvisioningService).provisionTenant('acme', 'Acme Institute');
  for (const p of [studentsPlugin, healthPlugin]) await runtime.register(p);
  await repo.updateSubscription('acme', 'enterprise');
  for (const p of [studentsPlugin, healthPlugin]) {
    await repo.grantEntitlement('acme', p.manifest.entitlement);
    await runtime.enableForTenant('acme', p.manifest.id);
  }
  const wipe = async () => {
    for (const table of HEALTH_TABLES) await db.tenantQueryForTenant('acme', `DELETE FROM ${table}`);
  };
  await wipe();

  const sign = (email: string, role: string) =>
    jwt.sign({ userId: `e2e-${email}`, email, tenantId: 'acme', role }, secret, { algorithm: 'HS256', expiresIn: 3600 });
  const stamp = Date.now();
  const adaEmail = `health-ada-${stamp}@e2e.test`;
  const bobEmail = `health-bob-${stamp}@e2e.test`;
  const admin = sign('health-admin@e2e.test', 'Admin');
  const adaTok = sign(adaEmail, 'Student');
  const bobTok = sign(bobEmail, 'Student');
  const teacherTok = sign('health-teacher@e2e.test', 'Teacher');

  const PORT = Number(process.env.E2E_HEALTH_PORT ?? 4147);
  await app.listen(PORT);
  const B = `http://localhost:${PORT}/health-plugin`;
  const send = async (method: string, path: string, tok?: string, body?: unknown, headers: Record<string, string> = {}) => {
    const r = await fetch(`${B}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: `Bearer ${tok}` } : {}), ...headers },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    return { status: r.status, ok: r.ok, body: (await r.json().catch(() => ({}))) as any };
  };
  const root = async (method: string, path: string, tok: string, body?: unknown) => {
    const r = await fetch(`http://localhost:${PORT}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tok}` },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    return { status: r.status, ok: r.ok, body: (await r.json().catch(() => ({}))) as any };
  };
  const doc = (name: string) => ({ filename: name, dataBase64: Buffer.from(`%PDF-1.4 ${name}`).toString('base64') });
  const createdStudents: string[] = [];

  try {
    const ada = (await root('POST', '/students', admin, { gender: 'F', name: 'Ada Health', email: adaEmail })).body.student;
    const bob = (await root('POST', '/students', admin, { gender: 'F', name: 'Bob Health', email: bobEmail })).body.student;
    createdStudents.push(String(ada?.id), String(bob?.id));
    check('two students created', Boolean(ada?.id && bob?.id));

    // A hospital with one fully cleared department holding ONE place.
    await send('PUT', '/regional-quotas/Tunis', admin, { maxQuota: 10 });
    const hospital = (await send('POST', '/hospitals', admin, {
      nameFr: `CHU E2E ${stamp}`, type: 'CHU', region: 'Tunis', encadrantName: 'Dr Salah', encadrantEmail: 'salah@hospital.test',
      departments: [{ name: 'Cardiologie', maxQuota: 1 }],
    })).body.hospital;
    const dept = hospital.departments[0];
    await send('PUT', `/hospitals/${hospital.id}/convention-document`, admin, doc('convention.pdf'));
    await send('PUT', `/hospitals/${hospital.id}/departments/${dept.id}/authorization-document`, admin, doc('accord.pdf'));
    await send('PATCH', `/hospitals/${hospital.id}/departments/${dept.id}`, admin, { isChefApproved: true });

    // ========================================================================
    banner('0a. Scanned documents of several MB (feedback #49)');
    const scan = (bytes: number, filename = 'convention scannée.pdf') => ({ filename, dataBase64: Buffer.alloc(bytes, 'a').toString('base64') });
    const MB = 1024 * 1024;
    const conventionPath = `/hospitals/${hospital.id}/convention-document`;
    const authorizationPath = `/hospitals/${hospital.id}/departments/${dept.id}/authorization-document`;
    const bigConvention = await send('PUT', conventionPath, admin, scan(3.5 * MB));
    check('a 3.5 MB convention is accepted', bigConvention.ok && bigConvention.body.hospital.conventionDocFilename === 'convention scannée.pdf');
    check('a 10 MB convention is accepted', (await send('PUT', conventionPath, admin, scan(10 * MB))).ok);
    const readBack = await fetch(`${B}${conventionPath}`, { headers: { Authorization: `Bearer ${admin}` } });
    check('…and is downloaded whole', (await readBack.arrayBuffer()).byteLength === 10 * MB);
    const tooBig = await send('PUT', conventionPath, admin, scan(10 * MB + 3));
    check('a larger one → 400 naming the size limit', tooBig.status === 400 && /larger than 10MB/.test(String(tooBig.body.message)));
    const wrongType = await send('PUT', conventionPath, admin, scan(10, 'convention.zip'));
    check('an unsupported type → 400 naming the type', wrongType.status === 400 && /type is not supported/.test(String(wrongType.body.message)));
    check('a 10 MB department authorization is accepted', (await send('PUT', authorizationPath, admin, scan(10 * MB))).ok);
    // A new authorization document withdraws the head's approval: give it again for the sections below.
    await send('PATCH', `/hospitals/${hospital.id}/departments/${dept.id}`, admin, { isChefApproved: true });

    // ========================================================================
    banner('0. Department supervisors');
    const supPath = `/hospitals/${hospital.id}/departments/${dept.id}/supervisors`;
    const sup = await send('POST', supPath, admin, {
      name: 'Yaacoubi Tajeb', phones: ['97 668 246', '51 101 884'], classLabel: '2ème année Sciences infirmières',
      startDate: '2026-09-14', endDate: '2026-10-15', schedule: '4 jours/semaine', note: 'G22',
    });
    check('supervisor created with phones and period', sup.ok && sup.body.supervisor.name === 'Yaacoubi Tajeb'
      && sup.body.supervisor.phones.length === 2 && sup.body.supervisor.startDate === '2026-09-14' && sup.body.supervisor.endDate === '2026-10-15');
    const supId = sup.body.supervisor?.id as string;
    check('supervisor without a name → 400', (await send('POST', supPath, admin, { name: ' ' })).status === 400);
    check('supervisor period ending before it starts → 400', (await send('POST', supPath, admin, { name: 'X', startDate: '2026-10-15', endDate: '2026-09-14' })).status === 400);
    check('supervisor on an unknown department → 404', (await send('POST', `/hospitals/${hospital.id}/departments/999999999/supervisors`, admin, { name: 'X' })).status === 404);
    check('student cannot add a supervisor', (await send('POST', supPath, adaTok, { name: 'X' })).status === 403);
    const supStored = await db.tenantQueryForTenant<{ name: string; phones: string }>('acme', 'SELECT name, phones FROM health_internships__department_supervisor WHERE id = $1', [supId]);
    check('supervisor name and phones are not stored in clear when encryption is on', !process.env.DATA_ENCRYPTION_KEY || (!supStored[0].name.includes('Yaacoubi') && !supStored[0].phones.includes('97 668')));
    const second = await send('POST', supPath, admin, { name: 'Jemai Zohra' });
    const staffDept = ((await send('GET', '/hospitals', admin)).body.hospitals as any[]).find((h) => h.id === hospital.id).departments[0];
    check('staff listing carries both supervisors', staffDept.supervisors?.length === 2 && staffDept.supervisors[0].phones[0] === '97 668 246');
    const studentDept = ((await send('GET', '/hospitals', adaTok)).body.hospitals as any[]).find((h) => h.id === hospital.id)?.departments[0];
    check('student listing carries no supervisor', studentDept !== undefined && studentDept.supervisors === undefined && !JSON.stringify(studentDept).includes('Yaacoubi'));
    const patched = await send('PATCH', `${supPath}/${supId}`, admin, { phones: ['97 668 246'], endDate: '2026-10-16' });
    check('supervisor updated', patched.ok && patched.body.supervisor.phones.length === 1 && patched.body.supervisor.endDate === '2026-10-16' && patched.body.supervisor.name === 'Yaacoubi Tajeb');
    check('moving the end before the stored start → 400', (await send('PATCH', `${supPath}/${supId}`, admin, { endDate: '2026-01-01' })).status === 400);
    check('empty supervisor patch → 400', (await send('PATCH', `${supPath}/${supId}`, admin, {})).status === 400);
    check('supervisor deleted', (await send('DELETE', `${supPath}/${second.body.supervisor.id}`, admin)).ok && (await send('DELETE', `${supPath}/${second.body.supervisor.id}`, admin)).status === 404);
    const spare = (await send('POST', `/hospitals/${hospital.id}/departments`, admin, { name: 'Neurologie', maxQuota: 0 })).body.department;
    await send('POST', `/hospitals/${hospital.id}/departments/${spare.id}/supervisors`, admin, { name: 'Khoufi Saber' });
    await send('DELETE', `/hospitals/${hospital.id}/departments/${spare.id}`, admin);
    const orphans = await db.tenantQueryForTenant<{ n: string }>('acme', 'SELECT count(*) AS n FROM health_internships__department_supervisor WHERE department_id = $1', [spare.id]);
    check('deleting a department removes its supervisors', Number(orphans[0].n) === 0);

    // ========================================================================
    banner('0b. Number of places can be locked (feedback #54)');
    const deptPath = `/hospitals/${hospital.id}/departments/${dept.id}`;
    const locked = await send('PATCH', deptPath, admin, { placesLocked: true });
    check('a department is locked, its total unchanged', locked.ok && locked.body.department.placesLocked === true && locked.body.department.maxQuota === 1);
    const refused = await send('PATCH', deptPath, admin, { maxQuota: 2 });
    check('a locked number of places cannot be changed → 400', refused.status === 400 && /quota is locked/.test(String(refused.body.message)));
    check('…nor unlocked and changed in one request', !(await send('PATCH', deptPath, admin, { maxQuota: 2, placesLocked: false })).ok);
    const stillLocked = ((await send('GET', '/hospitals', admin)).body.hospitals as any[]).find((h) => h.id === hospital.id).departments[0];
    check('the refused changes left it locked at 1 place', stillLocked.placesLocked === true && stillLocked.maxQuota === 1);
    check('a student cannot unlock it', (await send('PATCH', deptPath, adaTok, { placesLocked: false })).status === 403);
    await send('PATCH', deptPath, admin, { placesLocked: false });
    check('once unlocked the number can change', (await send('PATCH', deptPath, admin, { maxQuota: 2 })).body.department?.maxQuota === 2);
    await send('PATCH', deptPath, admin, { maxQuota: 1 });
    // Locked for the rest of the suite: a lock freezes the total, students still take and give back places.
    check('locked again for the placements below', (await send('PATCH', deptPath, admin, { placesLocked: true })).body.department?.placesLocked === true);

    // ========================================================================
    banner('1. Dossier sanitaire');
    const empty = await send('GET', '/health-file/mine', adaTok);
    check('student reads an empty draft file listing what is missing', empty.ok && empty.body.file.status === 'draft' && empty.body.file.missing.length === 5);
    check('teacher cannot read a health file', (await send('GET', '/health-file/mine', teacherTok)).status === 403);
    check('student cannot list all health files', (await send('GET', '/health-files', adaTok)).status === 403);
    check('incomplete file cannot be submitted', (await send('POST', '/health-file/mine/submit', adaTok)).status === 400);
    // Applying no longer needs a verified file (feedback #38): see "department is open to a student without a health file".

    await send('PUT', '/health-file/mine', adaTok, { rcPolicyNumber: 'RC-123', rcExpiresAt: '2099-01-01' });
    for (const kind of ['rc_insurance', 'vaccination', 'medical_fitness']) {
      await send('PUT', `/health-file/mine/documents/${kind}`, adaTok, doc(`${kind}.pdf`));
    }
    check('unknown document kind → 400', (await send('PUT', '/health-file/mine/documents/passport', adaTok, doc('p.pdf'))).status === 400);
    check('unsupported file type → 400', (await send('PUT', '/health-file/mine/documents/vaccination', adaTok, { filename: 'x.exe', dataBase64: 'AAAA' })).status === 400);
    const filled = await send('GET', '/health-file/mine', adaTok);
    check('file is complete, policy number readable by its owner', filled.body.file.missing.length === 0 && filled.body.file.rcPolicyNumber === 'RC-123' && filled.body.file.documents.length === 3);
    const submitted = await send('POST', '/health-file/mine/submit', adaTok);
    check('submit → submitted', submitted.ok && submitted.body.file.status === 'submitted');
    check('student cannot review a file', (await send('POST', `/health-files/${ada.id}/review`, adaTok, { decision: 'verify' })).status === 403);
    check('sending back needs a reason', (await send('POST', `/health-files/${ada.id}/review`, admin, { decision: 'reject' })).status === 400);
    const rejected = await send('POST', `/health-files/${ada.id}/review`, admin, { decision: 'reject', note: 'Scan illisible' });
    check('reject stores the note', rejected.ok && rejected.body.file.status === 'rejected' && rejected.body.file.reviewNote === 'Scan illisible');
    await send('PUT', '/health-file/mine/documents/vaccination', adaTok, doc('vaccination-2.pdf'));
    await send('POST', '/health-file/mine/submit', adaTok);
    const list = await send('GET', '/health-files', admin);
    check('staff list carries the student name', list.ok && list.body.files.some((f: any) => f.studentId === String(ada.id) && f.studentName === 'Ada Health' && f.status === 'submitted'));
    const download = await fetch(`${B}/health-files/${ada.id}/documents/vaccination`, { headers: { Authorization: `Bearer ${admin}` } });
    check('staff downloads a proof', download.ok && (await download.text()).includes('vaccination-2.pdf'));
    const verified = await send('POST', `/health-files/${ada.id}/review`, admin, { decision: 'verify' });
    check('verify → verified', verified.ok && verified.body.file.status === 'verified');
    check('verifying an empty file → 400', (await send('POST', `/health-files/${bob.id}/review`, admin, { decision: 'verify' })).status === 400);

    // ========================================================================
    banner('2. Taking a place and the department quota (feedback #45)');
    const hospitalsForAda = (await send('GET', '/hospitals', adaTok)).body.hospitals as any[];
    const adaDept = hospitalsForAda.find((h) => h.id === hospital.id)?.departments[0];
    check('department is open to the verified student', adaDept?.isAvailableForApply === true);
    // Staff read the same gate list as a student (one source for "why is this place not bookable").
    const gatesForStaff = async () => ((await send('GET', '/hospitals', admin)).body.hospitals as any[]).find((h) => h.id === hospital.id)?.departments.find((d: any) => d.id === dept.id);
    const openForStaff = await gatesForStaff();
    check('staff listing reports the department bookable, with no blocking reason', openForStaff?.isAvailableForApply === true && Array.isArray(openForStaff.missingClearances) && openForStaff.missingClearances.length === 0);
    // Feedback #38: the dossier sanitaire is no longer a gate (Bob has none yet).
    const bobDept = ((await send('GET', '/hospitals', bobTok)).body.hospitals as any[]).find((h) => h.id === hospital.id)?.departments[0];
    check('department is open to a student without a health file', bobDept?.isAvailableForApply === true && !(bobDept?.missingClearances ?? []).some((m: string) => /sanitaire|RC Stage|vaccination/i.test(m)));
    let applied = await send('POST', '/placements', adaTok, { hospitalId: hospital.id, departmentId: dept.id, motivation: 'Cardio' });
    check('a student takes a free place directly → accepted, names copied', applied.ok && applied.body.placement.status === 'accepted' && applied.body.placement.departmentName === 'Cardiologie');
    const deptOf = async () => ((await send('GET', '/hospitals', admin)).body.hospitals as any[]).find((h) => h.id === hospital.id).departments[0];
    check('taking it uses one place at once', (await deptOf()).currentEnrolled === 1);
    const firstId = applied.body.placement.id as string;
    check('the student gives the place back before the stage starts', (await send('POST', `/placements/${firstId}/cancel`, adaTok)).ok && (await deptOf()).currentEnrolled === 0);
    applied = await send('POST', '/placements', adaTok, { hospitalId: hospital.id, departmentId: dept.id, motivation: 'Cardio' });
    check('and can take a place again', applied.ok && applied.body.placement.status === 'accepted' && (await deptOf()).currentEnrolled === 1);
    const placementId = applied.body.placement.id as string;
    check('a second active placement → 400', (await send('POST', '/placements', adaTok, { hospitalId: hospital.id, departmentId: dept.id })).status === 400);
    check('a body studentId is ignored (still the caller)', (await send('POST', '/placements', adaTok, { hospitalId: hospital.id, departmentId: dept.id, studentId: bob.id })).status === 400);
    check('student cannot list all placements', (await send('GET', '/placements', adaTok)).status === 403);
    check('student cannot decide', (await send('POST', `/placements/${placementId}/decision`, adaTok, { decision: 'accept' })).status === 403);
    check('another student cannot cancel it', (await send('POST', `/placements/${placementId}/cancel`, bobTok)).status === 404);
    check('hospital with an active placement cannot be deleted', (await send('DELETE', `/hospitals/${hospital.id}`, admin)).status === 400);
    check('refusing needs a reason', (await send('POST', `/placements/${placementId}/decision`, admin, { decision: 'refuse' })).status === 400);
    check('end before start → 400', (await send('POST', `/placements/${placementId}/decision`, admin, { decision: 'accept', startDate: '2026-03-01', endDate: '2026-02-01' })).status === 400);
    check('a taken place is not awaiting a decision → 400', (await send('POST', `/placements/${placementId}/decision`, admin, { decision: 'refuse', note: 'x' })).status === 400);
    const dated = await send('PATCH', `/placements/${placementId}`, admin, { startDate: '2020-01-01', endDate: '2020-03-01' });
    check('the office sets the dates afterwards', dated.ok && dated.body.placement.status === 'accepted' && dated.body.placement.startDate === '2020-01-01');
    check('the place is still counted once', (await deptOf()).currentEnrolled === 1);
    check('once the stage has started the student cannot give the place back', (await send('POST', `/placements/${placementId}/cancel`, adaTok)).status === 400 && (await deptOf()).currentEnrolled === 1);

    // Bob gets a verified file too, but the single place is taken.
    await send('PUT', `/health-files/${bob.id}`, admin, { rcPolicyNumber: 'RC-9', rcExpiresAt: '2099-01-01' });
    for (const kind of ['rc_insurance', 'vaccination', 'medical_fitness']) {
      await send('PUT', `/health-files/${bob.id}/documents/${kind}`, admin, doc(`${kind}.pdf`));
    }
    await send('POST', `/health-files/${bob.id}/review`, admin, { decision: 'verify' });
    check('a full department refuses the next student', (await send('POST', '/placements', bobTok, { hospitalId: hospital.id, departmentId: dept.id })).status === 400);
    const fullForStaff = await gatesForStaff();
    check('staff listing names the full department as the blocking reason', fullForStaff?.isAvailableForApply === false && fullForStaff.missingClearances.length === 1 && /Quota du service atteint/.test(fullForStaff.missingClearances[0]));
    const mine = await send('GET', '/placements/mine', adaTok);
    check('student sees only their own placements', mine.ok && mine.body.placements.length === 2 && (await send('GET', '/placements/mine', bobTok)).body.placements.length === 0);

    // ========================================================================
    banner('3. Carnet d’évaluation');
    check('link refused while the grid is empty', (await send('POST', `/placements/${placementId}/evaluation-link`, admin, {})).status === 400);
    const c1 = (await send('POST', '/evaluation-criteria', admin, { label: 'Savoir-être', maxPoints: 10 })).body.criterion;
    const c2 = (await send('POST', '/evaluation-criteria', admin, { label: 'Gestes techniques', maxPoints: 10 })).body.criterion;
    check('criteria created in order', Boolean(c1?.id && c2?.id) && c2.position > c1.position);
    check('student cannot edit the grid', (await send('POST', '/evaluation-criteria', adaTok, { label: 'x', maxPoints: 5 })).status === 403);
    const blank = await send('GET', `/placements/${placementId}/evaluation`, admin);
    check('empty carnet lists the grid unscored', blank.ok && blank.body.evaluation.scores.length === 2 && blank.body.evaluation.scores.every((s: any) => s.points === null) && blank.body.evaluation.maxTotal === 20);
    check('score above the maximum → 400', (await send('PUT', `/placements/${placementId}/evaluation`, admin, { scores: [{ criterionId: c1.id, points: 11 }] })).status === 400);
    check('submitting a partial carnet → 400', (await send('PUT', `/placements/${placementId}/evaluation`, admin, { scores: [{ criterionId: c1.id, points: 8 }], submit: true })).status === 400);
    const draft = await send('PUT', `/placements/${placementId}/evaluation`, admin, { scores: [{ criterionId: c1.id, points: 8 }], comment: 'En cours' });
    check('draft saved', draft.ok && draft.body.evaluation.status === 'draft' && draft.body.evaluation.total === 8);
    const hidden = await send('GET', `/placements/${placementId}/evaluation`, adaTok);
    check('student does not see a draft carnet', hidden.ok && hidden.body.evaluation === null);
    check('another student cannot read the carnet', (await send('GET', `/placements/${placementId}/evaluation`, bobTok)).status === 404);

    const link = await send('POST', `/placements/${placementId}/evaluation-link`, admin, {});
    const token = String(link.body.url ?? '').split('/').pop() ?? '';
    check('link minted for the hospital supervisor', link.ok && token.length === 64 && link.body.email === 'salah@hospital.test');
    const PUBLIC = { 'X-Tenant-Code': 'acme' };
    const preview = await send('GET', `/external/evaluation/${token}`, undefined, undefined, PUBLIC);
    check('public preview shows the placement and the grid', preview.ok && preview.body.studentName === 'Ada Health' && preview.body.departmentName === 'Cardiologie' && preview.body.evaluation.scores.length === 2);
    check('preview does not leak identifiers', !('studentId' in preview.body) && !JSON.stringify(preview.body).includes('RC-123'));
    check('unknown token → 400', (await send('GET', `/external/evaluation/${'0'.repeat(64)}`, undefined, undefined, PUBLIC)).status === 400);
    const scores = [{ criterionId: c1.id, points: 9 }, { criterionId: c2.id, points: 7.5 }];
    check('supervisor must sign with a name', (await send('POST', `/external/evaluation/${token}`, undefined, { scores }, PUBLIC)).status === 400);
    check('supervisor must score every line', (await send('POST', `/external/evaluation/${token}`, undefined, { scores: [scores[0]], evaluatorName: 'Dr Salah' }, PUBLIC)).status === 400);
    const sent = await send('POST', `/external/evaluation/${token}`, undefined, { scores, comment: 'Très bien', evaluatorName: 'Dr Salah' }, PUBLIC);
    check('supervisor submits the carnet', sent.ok);
    check('the link works once', (await send('POST', `/external/evaluation/${token}`, undefined, { scores, evaluatorName: 'Dr Salah' }, PUBLIC)).status === 400);
    const visible = await send('GET', `/placements/${placementId}/evaluation`, adaTok);
    check('student now reads the submitted carnet', visible.ok && visible.body.evaluation?.status === 'submitted' && visible.body.evaluation.total === 16.5 && visible.body.evaluation.evaluatorRole === 'supervisor');
    await send('PATCH', `/evaluation-criteria/${c1.id}`, admin, { label: 'Renamed', maxPoints: 50 });
    await send('DELETE', `/evaluation-criteria/${c2.id}`, admin);
    const frozen = await send('GET', `/placements/${placementId}/evaluation`, admin);
    check('a submitted carnet keeps its own copy of the grid', frozen.body.evaluation.scores.length === 2 && frozen.body.evaluation.maxTotal === 20 && frozen.body.evaluation.scores[0].label === 'Savoir-être');

    // ========================================================================
    banner('4. Suivi pédagogique');
    const before = ((await send('GET', '/placements', admin)).body.placements as any[]).find((p) => p.id === placementId);
    check('overview: evaluation done, no follow-up yet', before.evaluation?.status === 'submitted' && before.alerts.includes('no_follow_up') && !before.alerts.includes('evaluation_missing'));
    check('student cannot read follow-up notes', (await send('GET', `/placements/${placementId}/follow-ups`, adaTok)).status === 403);
    check('empty note → 400', (await send('POST', `/placements/${placementId}/follow-ups`, admin, { kind: 'visit', occurredOn: '2020-02-01', note: '' })).status === 400);
    const entry = await send('POST', `/placements/${placementId}/follow-ups`, admin, { kind: 'visit', occurredOn: '2020-02-01', note: 'Visite du service' });
    check('follow-up entry created and stamped', entry.ok && entry.body.entry.note === 'Visite du service' && entry.body.entry.authorName === 'health-admin@e2e.test');
    const entries = await send('GET', `/placements/${placementId}/follow-ups`, admin);
    check('follow-up timeline lists it', entries.ok && entries.body.entries.length === 1);
    const after = ((await send('GET', '/placements', admin)).body.placements as any[]).find((p) => p.id === placementId);
    check('overview counts the follow-up', after.followUpCount === 1 && after.lastFollowUpOn === '2020-02-01' && !after.alerts.includes('no_follow_up'));
    check('follow-up entry deleted', (await send('DELETE', `/placements/${placementId}/follow-ups/${entry.body.entry.id}`, admin)).ok);

    const completed = await send('PATCH', `/placements/${placementId}`, admin, { status: 'completed' });
    check('complete → completed', completed.ok && completed.body.placement.status === 'completed');
    const afterDone = ((await send('GET', '/hospitals', admin)).body.hospitals as any[]).find((h) => h.id === hospital.id).departments[0];
    check('completing gives the place back', afterDone.currentEnrolled === 0);
    const bobApply = await send('POST', '/placements', bobTok, { hospitalId: hospital.id, departmentId: dept.id });
    check('the freed place can be taken', bobApply.ok && bobApply.body.placement.status === 'accepted');
    check('student gives back their own place', (await send('POST', `/placements/${bobApply.body.placement.id}/cancel`, bobTok)).ok && (await deptOf()).currentEnrolled === 0);

    // ========================================================================
    banner('5. The office places a student (feedback #52)');
    const assign = (tok: string, body: Record<string, unknown>) => send('POST', '/placements/assign', tok, { hospitalId: hospital.id, departmentId: dept.id, ...body });
    check('student cannot assign a place', (await assign(adaTok, { studentId: String(ada.id) })).status === 403);
    check('teacher cannot assign a place', (await assign(teacherTok, { studentId: String(bob.id) })).status === 403);
    check('unknown student → 404', (await assign(admin, { studentId: '999999999' })).status === 404);
    check('end before start → 400', (await assign(admin, { studentId: String(bob.id), startDate: '2099-03-01', endDate: '2099-02-01' })).status === 400);
    const assigned = await assign(admin, { studentId: String(bob.id), note: 'Décision du bureau', startDate: '2099-02-01', endDate: '2099-03-01' });
    check('the office places a student, with the dates', assigned.ok && assigned.body.placement.status === 'accepted'
      && assigned.body.placement.studentName === 'Bob Health' && assigned.body.placement.startDate === '2099-02-01' && assigned.body.placement.endDate === '2099-03-01');
    check('it uses one place', (await deptOf()).currentEnrolled === 1);
    check('the student sees the placement', ((await send('GET', '/placements/mine', bobTok)).body.placements as any[]).some((p) => p.id === assigned.body.placement?.id && p.status === 'accepted'));
    check('a student who holds a place is not placed twice → 400', (await assign(admin, { studentId: String(bob.id) })).status === 400);
    check('a full department → 400', (await assign(admin, { studentId: String(ada.id) })).status === 400);
    const closed = (await send('POST', '/hospitals', admin, { nameFr: `CHU sans convention ${stamp}`, type: 'CHU', region: 'Tunis', departments: [{ name: 'Pédiatrie', maxQuota: 2 }] })).body.hospital;
    const refusedGate = await send('POST', '/placements/assign', admin, { studentId: String(ada.id), hospitalId: closed.id, departmentId: closed.departments[0].id });
    check('a hospital without a convention → 400 saying so', refusedGate.status === 400 && /Convention/.test(String(refusedGate.body.message)));
    check('the office releases the place', (await send('PATCH', `/placements/${assigned.body.placement.id}`, admin, { status: 'cancelled' })).ok && (await deptOf()).currentEnrolled === 0);

    // Requests made before feedback #45 are still `pending` and decided by the office.
    const legacy = await db.tenantQueryForTenant<{ id: string }>('acme',
      `INSERT INTO health_internships__placement (student_id, hospital_id, department_id, hospital_name, department_name) VALUES ($1, $2, $3, 'H', 'D') RETURNING id`,
      [String(bob.id), hospital.id, dept.id]);
    const legacyAccept = await send('POST', `/placements/${legacy[0].id}/decision`, admin, { decision: 'accept' });
    check('an older pending request is still accepted by the office, taking a place', legacyAccept.ok && legacyAccept.body.placement.status === 'accepted' && (await deptOf()).currentEnrolled === 1);
    check('no token → 401', (await send('GET', '/placements')).status === 401);
  } finally {
    await wipe();
    for (const id of createdStudents) {
      if (/^\d+$/.test(id)) await root('DELETE', `/students/${id}`, admin).catch(() => undefined);
    }
  }

  banner('Health internships — E2E');
  const allPass = Object.values(results).every(Boolean);
  console.log(allPass ? '\nALL CHECKS PASSED ✅' : '\nSOME CHECKS FAILED ❌');
  await app.close();
  process.exit(allPass ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
