import 'reflect-metadata';
import * as zlib from 'zlib';
import { PDFDocument } from 'pdf-lib';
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
import { eventSubscriptionSubject, EventEnvelope, engineeringDecision, engineeringResitDecision, deliberationDecision, compareStudentNames } from '@eduscola/contracts';
import studentsPlugin from '@eduscola/plugin-students';
import teachersPlugin from '@eduscola/plugin-teachers';
import coursesPlugin from '@eduscola/plugin-courses';
import classesPlugin from '@eduscola/plugin-classes';
import gradesPlugin from '@eduscola/plugin-grades';
import programsPlugin from '@eduscola/plugin-programs';
import modulesPlugin from '@eduscola/plugin-modules';
import deliberationPlugin from '@eduscola/plugin-deliberation';
import examsPlugin from '@eduscola/plugin-exams';
import * as jwt from 'jsonwebtoken';
import { GatewayModule } from '../../gateway/src/gateway.module';

/* eslint-disable no-console */
/**
 * Deliberation end-to-end suite (iteam-parity Phase 16).
 *
 * KNOWN-VALUES arithmetic: grade categories (cc/exam/rattrapage) × the
 * program's grade formula, rattrapage replacing the exam component when
 * better, decisions + mentions, PV snapshot + validation, and module debts.
 * Also asserts the grades plugin's new category column round-trips.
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

/**
 * Extract readable text from a pdfkit PDF.
 *
 * pdfkit Flate-compresses its content streams, so "does the PDF contain this
 * student's name" cannot be answered by grepping the raw bytes. This inflates
 * every stream object and reassembles the text-showing operators.
 *
 * The non-obvious part: pdfkit does NOT emit `(Ada Lovelace) Tj`. It emits a
 * KERNED array of HEX strings —
 *     [<494e462d4120416461204c6f> 15 <76> 25 <656c6163652031342e3030>] TJ
 * — where the numbers are kerning adjustments that split a single word across
 * chunks. So chunks inside one array are concatenated with NO separator (that
 * is what rebuilds "Lovelace" from "Lo" + "v" + "elace"), and a space is
 * inserted only at each text-showing operator, which keeps separate cells from
 * being welded into one token.
 *
 * Deliberately tolerant: a stream that is not Flate (an image, say) is skipped
 * rather than throwing. Good enough to assert content; not a general parser.
 */
function pdfText(buf: Buffer): string {
  const out: string[] = [];
  let idx = 0;
  for (;;) {
    const start = buf.indexOf('stream', idx);
    if (start === -1) break;
    // Skip the EOL that must follow the `stream` keyword (\r\n or \n).
    let s = start + 'stream'.length;
    if (buf[s] === 0x0d) s++;
    if (buf[s] === 0x0a) s++;
    const end = buf.indexOf('endstream', s);
    if (end === -1) break;
    // Past the whole keyword: `end + 1` re-found the "stream" inside "endstream" and swallowed the
    // next real stream (every second page of a multi-page PDF went unread).
    idx = end + 'endstream'.length;
    let text: string;
    try {
      text = zlib.inflateSync(buf.subarray(s, end)).toString('latin1');
    } catch {
      continue; // not a Flate stream — nothing to read here
    }
    // Hex string | literal string | a text-showing operator.
    for (const m of text.matchAll(/<([0-9A-Fa-f\s]*)>|\(((?:\\.|[^\\()])*)\)|\b(TJ|Tj)\b/g)) {
      if (m[1] !== undefined) {
        const hex = m[1].replace(/[^0-9A-Fa-f]/g, '');
        out.push(Buffer.from(hex.length % 2 ? hex.slice(0, -1) : hex, 'hex').toString('latin1'));
      } else if (m[2] !== undefined) {
        out.push(m[2].replace(/\\([()\\])/g, '$1'));
      } else {
        out.push(' '); // end of one drawn run — keep adjacent cells apart
      }
    }
  }
  return out.join('');
}

async function main(): Promise<void> {
  loadDotenv(process.cwd());
  // The Admin makes over 100 calls a minute here (RATE_LIMIT_AUTH is per user, read per request):
  // past it the late computes answer 429 instead of a deliberation.
  process.env.RATE_LIMIT_AUTH = '100000';
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error('AUTH_SECRET must be set to run the deliberation e2e');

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
  // examsPlugin is here for the emargement printable, which is sourced from the
  // exam SEATING plan rather than the class roster.
  const plugins = [studentsPlugin, teachersPlugin, coursesPlugin, classesPlugin, gradesPlugin, programsPlugin, modulesPlugin, deliberationPlugin, examsPlugin];
  for (const p of plugins) await runtime.register(p);
  for (const t of ['acme', 'globex']) await repo.updateSubscription(t, 'enterprise');
  for (const t of ['acme', 'globex']) {
    for (const p of plugins) {
      await repo.grantEntitlement(t, p.manifest.entitlement);
      await runtime.enableForTenant(t, p.manifest.id);
    }
    for (const tbl of [
      'exams__seating',
      'exams__exam',
      'deliberation__deliberation',
      'grades__grade',
      'classes__class_student',
      'classes__class',
      'courses__course',
      'modules__module',
      'students__student',
      'teachers__teacher',
      'programs__program',
    ]) {
      await db.tenantQueryForTenant(t, `DELETE FROM ${tbl}`);
    }
  }

  const events: EventEnvelope[] = [];
  for (const type of ['deliberation.deliberation.saved', 'deliberation.pv.validated']) {
    await bus.subscribe(eventSubscriptionSubject(type, 1), async (env) => {
      events.push(env);
    });
  }

  const token = (tenantId: string, role?: string) =>
    jwt.sign({ userId: `e2e-${tenantId}`, email: `${tenantId}@e2e.test`, tenantId, ...(role ? { role } : {}) }, secret, {
      algorithm: 'HS256',
      expiresIn: 3600,
    });
  const acme = token('acme', 'Admin');
  const acmeStudentRole = token('acme', 'Student');

  const PORT = Number(process.env.E2E_DELIBERATION_PORT ?? 4126);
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

  // ---- fixtures ------------------------------------------------------------
  // Program with a 50/50 formula (assert it round-trips), a module, a course in
  // that module, a class, two enrolled students in the program.
  const program = (await send('POST', '/programs', acme, { name: 'Info', code: 'INF', gradeFormula: 'CC_50_EX_50' })).body.program;
  const mod = (await send('POST', '/modules', acme, { programId: program.id, name: 'Maths UE', code: 'UE1', semester: 1 })).body.module;
  const teacher = (await send('POST', '/teachers', acme, { name: 'Dr Grade', email: 'drgrade@acme.test' })).body.teacher;
  const course = (await send('POST', '/courses', acme, { name: 'Analyse', code: 'AN1', credits: 6, teacherId: teacher.id, programId: program.id, moduleId: mod.id })).body.course;
  const cls = (await send('POST', '/classes', acme, {
    name: 'INF-A',
    courseId: course.id,
    teacherId: teacher.id,
    capacity: 30,
    room: 'B-101',
    startDate: '2026-09-01',
    endDate: '2027-06-30',
  })).body.class;
  const ada = (await send('POST', '/students', acme, { gender: 'F', name: 'Ada Lovelace', email: 'ada@acme.test', programId: program.id })).body.student;
  const alan = (await send('POST', '/students', acme, { gender: 'F', name: 'Alan Turing', email: 'alan@acme.test', programId: program.id })).body.student;
  await send('POST', `/classes/${cls.id}/students`, acme, { studentId: ada.id });
  await send('POST', `/classes/${cls.id}/students`, acme, { studentId: alan.id });

  // ==========================================================================
  banner('1. Grade category column (additive) round-trips');
  const g1 = await send('POST', '/grades', acme, { classId: cls.id, studentId: ada.id, value: 16, category: 'cc', coefficient: 1 });
  check('create grade with category=cc', g1.ok && g1.body.grade.category === 'cc');
  check('category defaults to cc when omitted', (await send('POST', '/grades', acme, { classId: cls.id, studentId: alan.id, value: 6 })).body.grade.category === 'cc');
  check('program gradeFormula round-trips', program.gradeFormula === 'CC_50_EX_50');

  // Remaining known-value grades:
  // Ada:  cc 16 (already), exam 12          → 50/50 ⇒ (16+12)/2 = 14 → admis, Bien
  // Alan: cc 6 (already), exam 4, ratt 9    → exam component max(4,9)=9 ⇒ (6+9)/2 = 7.5 → ajourné
  await send('POST', '/grades', acme, { classId: cls.id, studentId: ada.id, value: 12, category: 'exam' });
  await send('POST', '/grades', acme, { classId: cls.id, studentId: alan.id, value: 4, category: 'exam' });
  await send('POST', '/grades', acme, { classId: cls.id, studentId: alan.id, value: 9, category: 'rattrapage' });

  // ==========================================================================
  banner('2. Compute — exact arithmetic, decisions, mentions');
  const computed = (await send('POST', '/deliberation/compute', acme, { classId: cls.id })).body.deliberation;
  const adaRes = computed.results.find((r: any) => String(r.studentId) === String(ada.id));
  const alanRes = computed.results.find((r: any) => String(r.studentId) === String(alan.id));
  check('class name resolved', computed.className === 'INF-A');
  check('Ada: cc=16, exam=12, final=14 (CC_50_EX_50)', adaRes.ccAverage === 16 && adaRes.examAverage === 12 && adaRes.finalAverage === 14);
  check('PV ranks students by final average', adaRes.rank === 1 && alanRes.rank === 2);
  check('Ada: decision admis, mention Bien', adaRes.decision === 'admis' && adaRes.mention === 'Bien');
  check('Alan: rattrapage 9 replaces exam 4 → final 7.5', alanRes.rattrapageAverage === 9 && alanRes.finalAverage === 7.5);
  check('Alan: decision ajourné, no mention', alanRes.decision === 'ajourne' && alanRes.mention === null);
  // Rules of 2026-12-03: failed BOTH sessions (the retake mark counts and the decision is still ajourné) = redoublant.
  check('Alan sat the resit and is still ajourné → failedResit (status « redoublant », not « ajourné »)', alanRes.failedResit === true);
  check('Ada passed the main session → no failedResit (status « admis »)', adaRes.failedResit === undefined);
  check('summary: 2 students, 1 admis, 1 ajourné', computed.summary.total === 2 && computed.summary.admis === 1 && computed.summary.ajourne === 1);
  check('class average = (14 + 7.5) / 2 = 10.75', computed.summary.classAverage === 10.75);
  check('unknown class → 404', (await send('POST', '/deliberation/compute', acme, { classId: '999999' })).status === 404);

  // ==========================================================================
  banner('3. Save PV snapshot + validate');
  const savedRes = await send('POST', '/deliberation/save', acme, { classId: cls.id });
  const saved = savedRes.body.deliberation;
  check('save stores the snapshot with the same results', savedRes.ok && saved.data.summary.classAverage === 10.75 && saved.pvValidated === false);
  const listed = (await send('GET', `/deliberation?classId=${cls.id}`, acme)).body.deliberations as any[];
  check('list returns the saved PV', listed.length === 1 && listed[0].id === saved.id);
  const validated = await send('POST', `/deliberation/${saved.id}/validate-pv`, acme);
  check('validate-pv flips the flag', validated.ok && validated.body.deliberation.pvValidated === true);
  // Snapshot stability: change a grade AFTER saving — the stored PV must not move.
  await send('POST', '/grades', acme, { classId: cls.id, studentId: ada.id, value: 0, category: 'exam' });
  const after = (await send('GET', `/deliberation?classId=${cls.id}`, acme)).body.deliberations[0];
  check('stored PV is a stable snapshot (grade changes do not alter it)', after.data.summary.classAverage === 10.75);

  // A PV saved before the name parts existed (feedback #575) is read back WITH them, so the page can order
  // it by the school's name order — and its frozen figures stay exactly as saved.
  await db.tenantQueryForTenant(
    'acme',
    `UPDATE deliberation__deliberation
        SET data = jsonb_set(data, '{results}', (SELECT jsonb_agg(r - 'firstName' - 'lastName') FROM jsonb_array_elements(data->'results') r))
      WHERE id = $1`,
    [saved.id],
  );
  const legacyList = (await send('GET', `/deliberation?classId=${cls.id}`, acme)).body.deliberations[0];
  const legacyOne = (await send('GET', `/deliberation/${saved.id}`, acme)).body.deliberation;
  check('an old snapshot without name parts is returned with them (list and by id)',
    [legacyList, legacyOne].every((d) => d.data.results.length > 0 && d.data.results.every((r: any) => 'firstName' in r && 'lastName' in r)));
  check('…and its stored figures and names are untouched',
    legacyList.data.summary.classAverage === 10.75
    && JSON.stringify(legacyList.data.results.map((r: any) => [r.studentId, r.studentName, r.finalAverage]))
      === JSON.stringify(after.data.results.map((r: any) => [r.studentId, r.studentName, r.finalAverage])));

  // ==========================================================================
  banner('4. Module debts');
  const debts = (await send('GET', '/deliberation/module-debts', acme)).body.debts as any[];
  // Alan's grades in the module: 6, 4, 9 and Ada now has 16, 12, 0 → Ada avg 9.33 (<10) too.
  const alanDebt = debts.find((d) => String(d.studentId) === String(alan.id));
  check('Alan has a module debt in Maths UE', !!alanDebt && alanDebt.moduleName === 'Maths UE' && alanDebt.average < 10);
  check('debts include per-module averages < 10 only', debts.every((d) => d.average < 10));

  // ==========================================================================
  banner('4b. Per-class grading formula (overrides the program formula)');

  // Baseline: no override yet, so the program formula decides.
  const noOverride = (await send('GET', `/classes/${cls.id}/grading-formula`, acme)).body;
  check('a class with no override reports null weights', noOverride.ccWeight === null && noOverride.examWeight === null);
  const beforeOverride = (await send('POST', '/deliberation/compute', acme, { classId: cls.id })).body.deliberation;
  const adaBefore = beforeOverride.results.find((r: any) => String(r.studentId) === String(ada.id));

  // Validation happens before anything is written.
  check('weights that do not total 100 → 4xx',
    (await send('PATCH', `/classes/${cls.id}/grading-formula`, acme, { ccWeight: 30, examWeight: 60 })).status >= 400);
  check('non-integer weights → 4xx',
    (await send('PATCH', `/classes/${cls.id}/grading-formula`, acme, { ccWeight: 33.5, examWeight: 66.5 })).status >= 400);
  const stillNull = (await send('GET', `/classes/${cls.id}/grading-formula`, acme)).body;
  check('a rejected update writes nothing', stillNull.ccWeight === null && stillNull.examWeight === null);

  // Set a deliberately lopsided split so the effect on the average is unmistakable.
  const setRes = await send('PATCH', `/classes/${cls.id}/grading-formula`, acme, { ccWeight: 80, examWeight: 20 });
  check('Admin can set 80/20', setRes.ok && setRes.body.ccWeight === 80 && setRes.body.examWeight === 20);
  check('the override reads back', (await send('GET', `/classes/${cls.id}/grading-formula`, acme)).body.ccWeight === 80);

  const afterOverride = (await send('POST', '/deliberation/compute', acme, { classId: cls.id })).body.deliberation;
  const adaAfter = afterOverride.results.find((r: any) => String(r.studentId) === String(ada.id));
  check('the class override CHANGES the computed average', adaBefore.finalAverage !== adaAfter.finalAverage);
  // cc and exam averages are unchanged — only the weighting moved.
  check('cc/exam components are untouched by the reweighting',
    adaBefore.ccAverage === adaAfter.ccAverage && adaBefore.examAverage === adaAfter.examAverage);
  check('the reported formula reflects the class, not the program', adaAfter.gradeFormula === 'CC_80_EX_20');
  // Recompute the expectation independently of the implementation.
  const expected = Math.round((adaAfter.ccAverage * 80 + Math.max(adaAfter.examAverage ?? 0, adaAfter.rattrapageAverage ?? 0) * 20) / 100 * 100) / 100;
  check('the average matches an independently computed 80/20', Math.abs(adaAfter.finalAverage - expected) < 0.011);

  // Clearing restores the program formula — the fallback path.
  check('both null clears the override',
    (await send('PATCH', `/classes/${cls.id}/grading-formula`, acme, { ccWeight: null, examWeight: null })).ok);
  const cleared = (await send('POST', '/deliberation/compute', acme, { classId: cls.id })).body.deliberation;
  const adaCleared = cleared.results.find((r: any) => String(r.studentId) === String(ada.id));
  check('after clearing, the average returns to the program formula', adaCleared.finalAverage === adaBefore.finalAverage);

  // Authorisation: a student may READ the weighting behind their own average
  // but must never set it.
  check('Student PATCH grading-formula → 4xx',
    (await send('PATCH', `/classes/${cls.id}/grading-formula`, acmeStudentRole, { ccWeight: 50, examWeight: 50 })).status >= 400);
  check('grading-formula without a token → 401',
    (await send('GET', `/classes/${cls.id}/grading-formula`)).status === 401);

  // ==========================================================================
  banner('5. RBAC + auth');
  check('non-admin role → 403', (await send('POST', '/deliberation/compute', acmeStudentRole, { classId: cls.id })).status === 403);
  check('no token → 401', (await send('GET', '/deliberation')).status === 401);

  // ==========================================================================
  banner('6. Events emitted on the backbone');
  const gotSaved = await waitFor(() => events.some((e) => e.type === 'deliberation.deliberation.saved' && e.tenantId === 'acme'));
  check('saved + pv.validated published', gotSaved && events.some((e) => e.type === 'deliberation.pv.validated'));

  // ==========================================================================
  banner('7. Deliberation printables (PV / émargement / lauréat / rattrapage)');
  /**
   * Additional students, added HERE rather than with the other fixtures so the
   * exact-arithmetic assertions in section 2 keep their known counts.
   *
   * Grace sits in the old 8–10 band, which no longer exists (2026-12-02): below
   * 10 is ajourné and summoned to the resit, so she and Alan (7.5) are both on
   * the resit list and nobody gets the « rattrapage » decision.
   */
  const grace = (await send('POST', '/students', acme, { gender: 'F', name: 'Grace Hopper', email: 'grace@acme.test', programId: program.id })).body.student;
  await send('POST', `/classes/${cls.id}/students`, acme, { studentId: grace.id });
  await send('POST', '/grades', acme, { classId: cls.id, studentId: grace.id, value: 9, category: 'cc' });
  await send('POST', '/grades', acme, { classId: cls.id, studentId: grace.id, value: 9, category: 'exam' });
  const withGrace = (await send('POST', '/deliberation/compute', acme, { classId: cls.id })).body.deliberation;
  const graceRes = withGrace.results.find((r: any) => String(r.studentId) === String(grace.id));
  check('Grace: 9/9 → final 9 → decision ajourné (no 8–10 band since 2026-12-02)', graceRes.finalAverage === 9 && graceRes.decision === 'ajourne' && graceRes.mention === null);
  check('no student gets the old « rattrapage » decision', withGrace.results.every((r: any) => r.decision !== 'rattrapage') && withGrace.summary.rattrapage === 0);
  const tied = (await send('POST', '/students', acme, { gender: 'F', name: 'Gina Turing', email: 'gina@acme.test', programId: program.id })).body.student;
  await send('POST', `/classes/${cls.id}/students`, acme, { studentId: tied.id });
  await send('POST', '/grades', acme, { classId: cls.id, studentId: tied.id, value: 9, category: 'cc' });
  await send('POST', '/grades', acme, { classId: cls.id, studentId: tied.id, value: 9, category: 'exam' });
  const withTie = (await send('POST', '/deliberation/compute', acme, { classId: cls.id })).body.deliberation;
  const tiedGrace = withTie.results.find((r: any) => String(r.studentId) === String(grace.id));
  const tiedGina = withTie.results.find((r: any) => String(r.studentId) === String(tied.id));
  check('students tied on average share a rank', tiedGrace.finalAverage === 9 && tiedGina.finalAverage === 9 && tiedGrace.rank === tiedGina.rank);

  /** Fetch a PDF as raw bytes (fetch() JSON-parsing would corrupt it). */
  const getPdf = async (path: string, tok?: string) => {
    const r = await fetch(`${B}${path}`, { headers: tok ? { Authorization: `Bearer ${tok}` } : {} });
    const buf = Buffer.from(await r.arrayBuffer());
    return { status: r.status, type: r.headers.get('content-type') ?? '', buf };
  };

  /**
   * Expected values are DERIVED from the computation above, never hardcoded:
   * the sections between the fixtures and here add further grades, so Ada's
   * numbers are legitimately no longer section 2's. Asserting a literal here
   * would test the fixture history rather than the document.
   */
  const nameOf = (r: any) => String(r.studentName).split(' ')[0];
  const admis = withGrace.results.filter((r: any) => r.decision === 'admis');
  const resitters = withGrace.results.filter((r: any) => r.decision === 'ajourne');
  const others = (keep: any[]) => withGrace.results.filter((r: any) => !keep.includes(r));

  const pv = await getPdf(`/documents/pdf/deliberation-pv?classId=${cls.id}&session=rattrapage`, acme);
  const pvText = pdfText(pv.buf);
  const ajournes = withTie.results.filter((r: any) => r.decision === 'ajourne');
  check('PV → 200 application/pdf', pv.status === 200 && pv.type.includes('application/pdf'));
  check('PV starts with the %PDF- magic bytes', pv.buf.subarray(0, 5).toString() === '%PDF-');
  check('PV is a non-trivial document (>1KB)', pv.buf.length > 1024);
  check('PV text contains the class name', pvText.includes('INF-A'));
  check('PV names the course and the teacher', pvText.includes('Analyse') && pvText.includes('Dr Grade'));
  check('resit PV lists only students marked ajourné',
    ajournes.length > 0
      && ajournes.every((r: any) => pvText.includes(nameOf(r)))
      && withTie.results.filter((r: any) => r.decision !== 'ajourne').every((r: any) => !pvText.includes(nameOf(r))));
  // Rules of 2026-12-03: a resit-session PV prints « Redoublant » for who failed both sessions, never « Ajourné ».
  const failedBoth = withTie.results.filter((r: any) => r.failedResit === true);
  check('resit PV prints « Redoublant » for each student who failed both sessions, not « Ajourné »',
    failedBoth.length === 0 || (pvText.includes('Redoublant') && !/Ajourné\s*$/m.test(pvText.split('\n').filter((l) => failedBoth.some((r: any) => l.includes(nameOf(r)))).join('\n'))));
  check(
    'PV prints each computed average to 2dp',
    ajournes.every((r: any) => r.finalAverage === null || pvText.includes(Number(r.finalAverage).toFixed(2))),
  );
  check('resit PV shows the ajourné decision', pvText.includes('Ajourné'));
  check('PV carries the jury signature block', pvText.includes('jury'));
  check('PV carries the synthèse totals', pvText.includes(`Inscrits : ${withTie.summary.total}`));

  const laureat = await getPdf(`/documents/pdf/deliberation-laureat?classId=${cls.id}`, acme);
  const laureatText = pdfText(laureat.buf);
  check('Lauréat → 200 PDF', laureat.status === 200 && laureat.buf.subarray(0, 5).toString() === '%PDF-');
  // The whole point of the document: ONLY those who passed.
  check('Lauréat lists every admis student with their mention', admis.length > 0 && admis.every((r: any) => laureatText.includes(nameOf(r)) && (!r.mention || laureatText.includes(r.mention))));
  check('Lauréat excludes everyone who did not pass', others(admis).every((r: any) => !laureatText.includes(nameOf(r))));

  const ratt = await getPdf(`/documents/pdf/deliberation-rattrapage?classId=${cls.id}`, acme);
  const rattText = pdfText(ratt.buf);
  check('Rattrapage → 200 PDF', ratt.status === 200 && ratt.buf.subarray(0, 5).toString() === '%PDF-');
  // Every ajourné (average < 10, 7.5 as much as 9) is summoned to the resit (2026-12-02).
  check('Rattrapage lists every ajourné student, below 8 included', resitters.length > 1
    && resitters.some((r: any) => r.finalAverage < 8) && resitters.some((r: any) => r.finalAverage >= 8)
    && resitters.every((r: any) => rattText.includes(nameOf(r))));
  check('Rattrapage excludes the admis', others(resitters).every((r: any) => !rattText.includes(nameOf(r))));
  // Feedback #682: a class with no subject / teacher (a cohort) prints no empty "—" lines on its
  // class-level documents; a class that has them (INF-A above) still prints them.
  const bare = (await send('POST', '/classes', acme, { name: 'INF-B', capacity: 30 })).body.class;
  const bareTexts = await Promise.all(['deliberation-rattrapage', 'deliberation-laureat', 'deliberation-pv']
    .map(async (k) => pdfText((await getPdf(`/documents/pdf/${k}?classId=${bare.id}`, acme)).buf)));
  check('class-level documents of a class without subject / teacher omit those lines',
    bareTexts.every((txt) => txt.includes('INF-B') && !txt.includes('Module :') && !txt.includes('Enseignant(e)')));
  check('a class with a subject / teacher still prints them on the resit list', rattText.includes('Analyse') && rattText.includes('Dr Grade'));

  // --- émargement: sourced from the exam SEATING plan ------------------------
  const exam = (await send('POST', '/exams', acme, {
    examType: 'exam',
    classId: cls.id, name: 'Examen Analyse S1', date: '2027-01-15', startTime: '09:00', endTime: '11:00', room: 'B-101', coefficient: 1,
  })).body.exam;
  const noSeating = await getPdf(`/documents/pdf/deliberation-emargement?classId=${cls.id}`, acme);
  check('émargement without a seating plan → 4xx, not a blank sheet', noSeating.status >= 400 && noSeating.status < 500);

  // « Print all » (feedback #713): the panel's documents in one PDF, each as its own button prints it.
  const bundleOf = async (tok?: string) => {
    const r = await fetch(`${B}/documents/pdf-bundle/class?classId=${cls.id}&session=principale`, { headers: tok ? { Authorization: `Bearer ${tok}` } : {} });
    const buf = Buffer.from(await r.arrayBuffer());
    const raw = r.headers.get('x-document-skipped');
    const skipped = raw ? (JSON.parse(decodeURIComponent(raw)) as Array<{ kind: string; reason: string }>) : [];
    const pages = r.status === 200 ? (await PDFDocument.load(buf)).getPageCount() : 0;
    return { status: r.status, skipped, pages };
  };
  const pagesOf = async (path: string) => (await PDFDocument.load((await getPdf(path, acme)).buf)).getPageCount();
  const singlePages =
    (await pagesOf(`/documents/pdf/class-grade-sheet?classId=${cls.id}`)) +
    (await pagesOf(`/documents/pdf/deliberation-pv?classId=${cls.id}&session=principale`)) +
    (await pagesOf(`/documents/pdf/deliberation-laureat?classId=${cls.id}&session=principale`)) +
    (await pagesOf(`/documents/pdf/deliberation-rattrapage?classId=${cls.id}&session=principale`));
  const bundleNoSeating = await bundleOf(acme);
  check(
    'print all without a seating plan → one PDF of the other four documents, the émargement named with its reason',
    bundleNoSeating.status === 200 && bundleNoSeating.pages === singlePages &&
      bundleNoSeating.skipped.length === 1 && bundleNoSeating.skipped[0].kind === 'deliberation-emargement' && /seating/i.test(bundleNoSeating.skipped[0].reason),
  );
  check('print all as a Student role → 4xx', (await bundleOf(acmeStudentRole)).status >= 400);
  check('print all without a token → 401', (await bundleOf()).status === 401);
  check("print all for another tenant's class → 4xx", (await bundleOf(token('globex', 'Admin'))).status >= 400);

  await send('POST', `/exams/${exam.id}/seating/generate`, acme, {});
  const emarg = await getPdf(`/documents/pdf/deliberation-emargement?classId=${cls.id}`, acme);
  const emargText = pdfText(emarg.buf);
  check('émargement → 200 PDF once seating exists', emarg.status === 200 && emarg.buf.subarray(0, 5).toString() === '%PDF-');
  check('émargement names the exam and room', emargText.includes('Analyse') && emargText.includes('B-101'));
  check('émargement lists the seated students', ['Ada', 'Alan', 'Grace'].every((n) => emargText.includes(n)));
  check('émargement has a Signature column to sign', emargText.includes('Signature'));
  const bundleAll = await bundleOf(acme);
  check(
    'print all once seating exists → all five documents, nothing left out',
    bundleAll.status === 200 && bundleAll.skipped.length === 0 && bundleAll.pages === singlePages + (await PDFDocument.load(emarg.buf)).getPageCount(),
  );

  // --- authorisation --------------------------------------------------------
  // These sheets carry EVERY student's marks, so they need class AUTHORITY.
  check('PV as a Student role → 4xx', (await getPdf(`/documents/pdf/deliberation-pv?classId=${cls.id}`, acmeStudentRole)).status >= 400);
  check('PV without a token → 401', (await getPdf(`/documents/pdf/deliberation-pv?classId=${cls.id}`)).status === 401);
  check('PV without classId → 400', (await getPdf('/documents/pdf/deliberation-pv', acme)).status === 400);
  check(
    "another tenant's class → 4xx",
    (await getPdf(`/documents/pdf/deliberation-pv?classId=${cls.id}`, token('globex', 'Admin'))).status >= 400,
  );

  // ==========================================================================
  banner('8. PV broken down by semester → UE → module for one study year (feedback #557)');
  // The class joins the programme, whose semester 1 gets one UE of two modules: the existing
  // "Analyse" (coef 2) and a new "Algèbre" (coef 1). Algèbre is graded here with KNOWN values;
  // Analyse's final is read back from the response, because earlier sections keep adding marks.
  await send('PATCH', `/classes/${cls.id}`, acme, { programId: program.id });
  await send('PATCH', `/modules/${mod.id}`, acme, { unit: 'UE Sciences', coefficient: 2, credits: 4 });
  const mod2 = (await send('POST', '/modules', acme, { programId: program.id, name: 'Algèbre', code: 'UE2', semester: 1, unit: 'UE Sciences', coefficient: 1, credits: 2 })).body.module;
  const course2 = (await send('POST', '/courses', acme, { name: 'Algèbre', code: 'AL1', credits: 2, teacherId: teacher.id, programId: program.id, moduleId: mod2.id })).body.course;
  // A semester-2 module of the same year: the PV shows it beside semester 1.
  const mod3 = (await send('POST', '/modules', acme, { programId: program.id, name: 'Probabilités', code: 'UE3', semester: 2, unit: 'UE S2', coefficient: 1, credits: 3 })).body.module;
  const course3 = (await send('POST', '/courses', acme, { name: 'Probabilités', code: 'PR1', credits: 3, teacherId: teacher.id, programId: program.id, moduleId: mod3.id })).body.course;
  // UE headers the iTeam import stored as unit-less, course-less modules (feedback #556): one in a
  // semester with real UEs, one alone in a year-2 semester. Neither may reach the PV.
  await send('POST', '/modules', acme, { programId: program.id, name: 'UE Sciences', code: 'U1.1', semester: 1, coefficient: 3, credits: 6 });
  await send('POST', '/modules', acme, { programId: program.id, name: 'UE Fantôme', code: 'U3.1', studyYear: 2, semester: 1, coefficient: 7, credits: 7 });
  // Ada: algèbre cc 8 / exam 12 under the programme's 50/50 ⇒ 10; probabilités 14 / 14 ⇒ 14.
  await send('POST', '/grades', acme, { classId: cls.id, studentId: ada.id, courseId: course2.id, value: 8, category: 'cc' });
  await send('POST', '/grades', acme, { classId: cls.id, studentId: ada.id, courseId: course2.id, value: 12, category: 'exam' });
  await send('POST', '/grades', acme, { classId: cls.id, studentId: ada.id, courseId: course3.id, value: 14, category: 'cc' });
  await send('POST', '/grades', acme, { classId: cls.id, studentId: ada.id, courseId: course3.id, value: 14, category: 'exam' });

  // A whole study year is what `studyYear` alone asks for (the PV printout's ?studyYear=).
  const bd = (await send('POST', '/deliberation/compute', acme, { classId: cls.id, studyYear: 1 })).body.deliberation;
  const yr = bd.year;
  check('studyYear alone covers that whole year (year 1, no single semester)', !!yr && yr.studyYear === 1 && yr.semester === undefined);
  check('the PV covers BOTH semesters of the year, in order', yr?.semesters?.length === 2 && yr.semesters[0].semester === 1 && yr.semesters[1].semester === 2);
  check('the year-2 header-only semester is not offered (available = [1])', JSON.stringify(yr?.available) === '[1]');
  const s1 = yr?.semesters?.[0];
  const unit = s1?.units?.find((u: any) => u.name === 'UE Sciences');
  check('UE carries its modules with their coefficient / ECTS', !!unit && unit.modules.length === 2 && unit.coefficient === 3 && unit.credits === 6);
  check('the semester-2 module is in semester 2, not semester 1', !s1.units.some((u: any) => u.name === 'UE S2') && yr.semesters[1].units[0]?.name === 'UE S2');
  check('a unit-less module with no course is not a PV column (no "Uncategorized" block)', !s1.units.some((u: any) => u.name === 'Uncategorized') && s1.credits === 6 && yr.credits === 9);
  const adaBd = bd.results.find((r: any) => String(r.studentId) === String(ada.id));
  const alanBd = bd.results.find((r: any) => String(r.studentId) === String(alan.id));
  check('Ada: Algèbre module average = (8 + 12) / 2 = 10', adaBd.moduleAverages[mod2.id] === 10);
  check('Ada: Probabilités (semester 2) module average = 14', adaBd.moduleAverages[mod3.id] === 14);
  const analyse = adaBd.moduleAverages[mod.id];
  const adaS1 = adaBd.semesters.find((x: any) => x.semester === 1);
  const adaS2 = adaBd.semesters.find((x: any) => x.semester === 2);
  check('Ada: UE average = Analyse × 2 + Algèbre × 1, over 3', analyse !== null && adaS1.unitAverages['UE Sciences'] === Math.round(((analyse * 2 + 10) / 3) * 100) / 100);
  check('Ada: semester 1 average equals her only UE', adaS1.average === adaS1.unitAverages['UE Sciences']);
  check('Ada: semester 2 average = 14', adaS2.average === 14 && adaS2.unitAverages['UE S2'] === 14);
  const adaYear = Math.round(((analyse * 2 + 10 + 14) / 4) * 100) / 100;
  const expectedCapitalized = yr.semesters.flatMap((s: any) => s.units).flatMap((u: any) => u.modules)
    .filter((m: any) => adaBd.moduleAverages[m.moduleId] !== null && adaBd.moduleAverages[m.moduleId] >= 10)
    .reduce((sum: number, m: any) => sum + m.credits, 0);
  const expectedValidated = yr.semesters.reduce((sum: number, s: any) => sum + s.units
    .filter((u: any) => adaBd.semesters.find((x: any) => x.semester === s.semester)?.unitAverages[u.name] >= 10)
    .reduce((unitSum: number, u: any) => unitSum + u.credits, 0), 0);
  const expectedOwed = yr.semesters.flatMap((s: any) => s.units).flatMap((u: any) => u.modules)
    .filter((m: any) => adaBd.moduleAverages[m.moduleId] !== null && adaBd.moduleAverages[m.moduleId] < 10)
    .reduce((sum: number, m: any) => sum + m.credits, 0);
  check('PV reports credits capitalized by subject and validated by UE', adaBd.creditsCapitalized === expectedCapitalized && adaBd.creditsValidated === expectedValidated);
  check('PV reports subject credits below 10', adaBd.creditsOwed === expectedOwed);
  check('Ada: year average = every graded module weighted by coefficient', adaBd.yearAverage === adaYear);
  check('Ada: the year average IS the final average, and the decision / mention follow it',
    adaBd.finalAverage === adaYear && adaBd.decision === (adaYear >= 10 ? 'admis' : 'ajourne'));
  const principalYear = (await send('POST', '/deliberation/compute', acme, { classId: cls.id, session: 'principale' })).body.deliberation;
  const resitYear = (await send('POST', '/deliberation/compute', acme, { classId: cls.id, session: 'rattrapage' })).body.deliberation;
  const adaPrincipal = principalYear.results.find((r: any) => String(r.studentId) === String(ada.id));
  const adaResit = resitYear.results.find((r: any) => String(r.studentId) === String(ada.id));
  check('each session computes the whole study year across both semesters',
    principalYear.year.semester === undefined && principalYear.year.semesters.length === 2 &&
      resitYear.year.semester === undefined && resitYear.year.semesters.length === 2);
  check('each session uses one annual average for the result',
    adaPrincipal.finalAverage === adaYear && adaPrincipal.yearAverage === adaYear &&
      adaResit.finalAverage === adaYear && adaResit.yearAverage === adaYear);
  check('Alan: ungraded Algèbre is null, not 0', alanBd.moduleAverages[mod2.id] === null);

  // Debts are owed per UE, the school's "module" (feedback #726): the modules of a UE add up,
  // weighted by their coefficient, and a module outside any UE is a line of its own.
  const inUe = [String(mod.id), String(mod2.id), String(mod3.id)];
  const ueDebts = (await send('GET', '/deliberation/module-debts', acme)).body.debts as any[];
  const alanUe = ueDebts.find((d) => String(d.studentId) === String(alan.id) && d.unit === 'UE Sciences');
  check('debts: Alan owes the UE "UE Sciences" (its name, not its module\'s)', !!alanUe && alanUe.moduleName === 'UE Sciences' && alanUe.average < 10);
  check('debts: no line names a module that sits in a UE', !ueDebts.some((d) => inUe.includes(String(d.moduleId))));
  // Compensation: a 20 in Algèbre (coef 1) beside Analyse (coef 2, Alan's only mark so far = the UE's average).
  const alanAnalyse = alanUe?.average as number;
  const comp = (await send('POST', '/grades', acme, { classId: cls.id, studentId: alan.id, courseId: course2.id, value: 20, category: 'exam' })).body.grade;
  const compDebts = (await send('GET', '/deliberation/module-debts', acme)).body.debts as any[];
  const alanComp = compDebts.find((d) => String(d.studentId) === String(alan.id) && d.unit === 'UE Sciences');
  const expectedUe = Math.round(((alanAnalyse * 2 + 20) / 3) * 100) / 100;
  check('debts: the UE average weighs its modules by coefficient — a compensated UE is no debt',
    expectedUe >= 10 ? !alanComp : alanComp?.average === expectedUe);
  if (comp?.id) await send('DELETE', `/grades/${comp.id}`, acme);
  check('modules follow the programme order (by code): UE1 Maths before UE2 Algèbre', unit.modules[0].moduleId === String(mod.id) && unit.modules[1].moduleId === String(mod2.id));
  check('a study year the programme lacks → 404', (await send('POST', '/deliberation/compute', acme, { classId: cls.id, studyYear: 5 })).status === 404);
  const savedYear = (await send('POST', '/deliberation/save', acme, { classId: cls.id, studyYear: 1 })).body.deliberation;
  check('the saved PV snapshot keeps the year breakdown', savedYear.data.year?.studyYear === 1 && savedYear.data.year.semesters.length === 2 && savedYear.data.results[0].moduleAverages !== undefined);

  const pvYear = await getPdf(`/documents/pdf/deliberation-pv?classId=${cls.id}&studyYear=1&session=principale`, acme);
  const pvYearText = pdfText(pvYear.buf);
  const pvYearFlatText = pvYearText.replace(/\s+/g, ' ');
  check('year PV → 200 PDF', pvYear.status === 200 && pvYear.type.includes('application/pdf'));
  check('main-session year PV lists every student on the roster', withTie.results.every((r: any) => pvYearText.includes(nameOf(r))));
  check('year PV has a table per semester', pvYearText.includes('Semestre 1') && pvYearText.includes('Semestre 2'));
  check('year PV prints rank', pvYearText.includes('Rang') && pvYearText.includes(String(adaBd.rank)));
  check('year PV prints the general average column', pvYearFlatText.includes('Moyenne générale'));
  check('year PV prints capitalized and validated credit columns',
    pvYearFlatText.includes('ECTS capitalisés') && pvYearFlatText.includes('ECTS UE validés'));
  check('year PV prints Ada’s capitalized and validated credit totals',
    pvYearText.includes(String(adaBd.creditsCapitalized)) && pvYearText.includes(String(adaBd.creditsValidated)));
  // No "Légende" block under the tables (feedback #577): the UEs and modules are named by the column headers.
  check('year PV has no legend block, its column headers name the UEs and modules', !pvYearText.includes('Légende') && !pvYearText.includes('coef. 3') && pvYearText.includes('Sciences') && pvYearText.includes('Maths') && pvYearText.includes('Alg') && pvYearText.includes('Probabilit'));
  check('year PV prints Ada\'s Algèbre, Probabilités and year averages', pvYearText.includes('10.00') && pvYearText.includes('14.00') && pvYearText.includes(adaYear.toFixed(2)));
  // ==========================================================================
  banner('8b. PV of ONE semester, chosen by the Semester selector (feedback #568)');
  const dflt = (await send('POST', '/deliberation/compute', acme, { classId: cls.id })).body.deliberation.year;
  check('nothing picked → the latest semester with marks (year 1, semester 2)', dflt?.studyYear === 1 && dflt.semester === 2 && dflt.semesters.length === 1 && dflt.semesters[0].semester === 2);
  check('the selector lists every semester with modules, the header-only year 2 excluded', JSON.stringify(dflt?.options) === '[{"studyYear":1,"semester":1},{"studyYear":1,"semester":2}]');
  check('the selector offers ONE year: just semester 1 and semester 2 (feedback #572)', new Set((dflt?.options ?? []).map((o: any) => o.studyYear)).size === 1 && dflt.options.length === 2);
  const sem1 = (await send('POST', '/deliberation/compute', acme, { classId: cls.id, studyYear: 1, semester: 1 })).body.deliberation;
  const adaSem1 = sem1.results.find((r: any) => String(r.studentId) === String(ada.id));
  check('semester 1 → only semester 1 is covered', sem1.year.semester === 1 && sem1.year.semesters.length === 1 && sem1.year.semesters[0].semester === 1 && sem1.year.credits === 6);
  check('semester 1: Ada has no semester-2 module in it', adaSem1.moduleAverages[mod3.id] === undefined && adaSem1.moduleAverages[mod2.id] === 10);
  check('semester 1: the average and the decision follow the semester, not the year',
    adaSem1.yearAverage === adaS1.average && adaSem1.finalAverage === adaS1.average && adaSem1.decision === (adaS1.average >= 10 ? 'admis' : 'ajourne'));
  check('the whole year stays unchanged beside it', (await send('POST', '/deliberation/compute', acme, { classId: cls.id, studyYear: 1 })).body.deliberation.year.semesters.length === 2);
  check('a semester the programme lacks → 404', (await send('POST', '/deliberation/compute', acme, { classId: cls.id, studyYear: 1, semester: 7 })).status === 404);
  check('a semester without its year is ignored (latest semester again)', (await send('POST', '/deliberation/compute', acme, { classId: cls.id, semester: 1 })).body.deliberation.year.semester === 2);
  const savedSem = (await send('POST', '/deliberation/save', acme, { classId: cls.id, studyYear: 1, semester: 1 })).body.deliberation;
  check('the saved snapshot remembers its semester', savedSem.data.year?.semester === 1 && savedSem.data.year.semesters.length === 1);
  const pvSem = pdfText((await getPdf(`/documents/pdf/deliberation-pv?classId=${cls.id}&studyYear=1&semester=2`, acme)).buf);
  check('semester PV prints that semester only', pvSem.includes('Semestre 2') && !pvSem.includes('Semestre 1') && pvSem.includes('14.00'));

  // ==========================================================================
  banner('9. Engineering cycle rules + session (feedback #559, rules of 2026-12-02)');
  check('rule: avg ≥ 10 and no UE < 8 → admis', engineeringDecision(11, [12, 10]) === 'admis' && engineeringDecision(10, [8, 12]) === 'admis');
  check('rule: a UE < 8 → ajourné, even with avg ≥ 10', engineeringDecision(12, [16, 7.99]) === 'ajourne');
  check('rule: avg < 10 → ajourné', engineeringDecision(9.99, [10, 9]) === 'ajourne');
  check('rule: a UE with no mark does not trip the floor', engineeringDecision(11, [null, 12]) === 'admis');
  // Feedback #728: in the RESIT the school's PVs admit on the year average alone once the resit is sat.
  check('resit rule: sat the resit, avg ≥ 10 → admis even with a UE < 8 (credits owed)', engineeringResitDecision(12.47, true) === 'admis');
  check('resit rule: sat the resit, avg < 10 → ajourné (read Redoublant)', engineeringResitDecision(7.85, true) === 'ajourne');
  check('resit rule: resit not sat → ajourné, the UE floor is what sent the student to it', engineeringResitDecision(12.21, false) === 'ajourne');
  check('rule (other programmes): ≥ 10 admis, otherwise ajourné', deliberationDecision(10) === 'admis' && deliberationDecision(9.99) === 'ajourne' && deliberationDecision(7) === 'ajourne');

  const progEng = (await send('POST', '/programs', acme, { name: 'Ingénieur Info', code: 'ING1', level: 'Ingénieur', gradeFormula: 'CC_50_EX_50' })).body.program;
  await send('PATCH', `/classes/${cls.id}`, acme, { programId: progEng.id });
  const modA = (await send('POST', '/modules', acme, { programId: progEng.id, name: 'Systèmes', code: 'E1', semester: 1, unit: 'UE A', coefficient: 1, credits: 4 })).body.module;
  const modB = (await send('POST', '/modules', acme, { programId: progEng.id, name: 'Réseaux', code: 'E2', semester: 1, unit: 'UE B', coefficient: 1, credits: 3 })).body.module;
  const courseA = (await send('POST', '/courses', acme, { name: 'Systèmes', code: 'SY1', credits: 4, teacherId: teacher.id, programId: progEng.id, moduleId: modA.id })).body.course;
  const courseB = (await send('POST', '/courses', acme, { name: 'Réseaux', code: 'RE1', credits: 3, teacherId: teacher.id, programId: progEng.id, moduleId: modB.id })).body.course;
  // Ada: UE A = 16, UE B = 6 ⇒ year average 11, but UE B is under the 8/20 floor.
  for (const [c, v] of [[courseA, 16], [courseB, 6]] as const) {
    await send('POST', '/grades', acme, { classId: cls.id, studentId: ada.id, courseId: c.id, value: v, category: 'cc' });
    await send('POST', '/grades', acme, { classId: cls.id, studentId: ada.id, courseId: c.id, value: v, category: 'exam' });
  }
  const adaOf = (d: any) => d.results.find((r: any) => String(r.studentId) === String(ada.id));
  const eng1 = (await send('POST', '/deliberation/compute', acme, { classId: cls.id })).body.deliberation;
  check('engineering class → rules flagged, session defaults to principale', eng1.rules === 'ingenieur' && eng1.session === 'principale');
  // Feedback #711 (reversing #684): the main-session PV lists the whole class, the ajournés included.
  check('principale: avg 11 but UE B = 6 < 8 → ajourné, listed on the main-session PV with UE B named',
    adaOf(eng1)?.finalAverage === 11 && adaOf(eng1)?.decision === 'ajourne' && adaOf(eng1)?.ueBelowFloor?.[0] === 'UE B' && adaOf(eng1)?.mention === null && eng1.summary.ajourne >= 1);
  const eng2 = (await send('POST', '/deliberation/compute', acme, { classId: cls.id, session: 'rattrapage' })).body.deliberation;
  check('rattrapage: Ada is listed at 11 with UE B named under the floor', adaOf(eng2).finalAverage === 11 && adaOf(eng2).ueBelowFloor?.[0] === 'UE B');
  // 2026-12-02: the resit session decides with the same rule — no admission with credit, no repeat.
  check('rattrapage: UE B still < 8 → ajourné, no mention, even with avg ≥ 10 and 3 ECTS owed',
    adaOf(eng2).decision === 'ajourne' && adaOf(eng2).mention === null && adaOf(eng2).creditsOwed === 3);
  check('engineering: failed the first session, resit not sat yet → ajourné, not flagged as having failed both', adaOf(eng1)?.failedResit === undefined && adaOf(eng2).failedResit === undefined);
  check('engineering summary no longer counts admis avec crédit / redoublants',
    eng2.summary.admisCredit === undefined && eng2.summary.redoublant === undefined && eng2.summary.ajourne >= 1);
  // A resit mark of 12 on Réseaux: CC kept (6), the better exam (12) counts ⇒ 9, so UE B clears the floor.
  // Feedback #728: a resit mark that leaves UE B under the floor (6.5): the year average (11.25) now decides.
  const weakResit = (await send('POST', '/grades', acme, { classId: cls.id, studentId: ada.id, courseId: courseB.id, value: 7, category: 'rattrapage' })).body.grade;
  const eng3 = (await send('POST', '/deliberation/compute', acme, { classId: cls.id, session: 'rattrapage' })).body.deliberation;
  check('rattrapage: resit sat, UE B still < 8 but avg ≥ 10 → admis (credits owed), not Redoublant (feedback #728)',
    adaOf(eng3).decision === 'admis' && adaOf(eng3).ueBelowFloor?.[0] === 'UE B' && adaOf(eng3).creditsOwed === 3 && adaOf(eng3).failedResit === undefined);
  await send('PATCH', `/grades/${weakResit.id}`, acme, { value: 12 });
  const eng4 = (await send('POST', '/deliberation/compute', acme, { classId: cls.id, session: 'rattrapage' })).body.deliberation;
  const eng5 = (await send('POST', '/deliberation/compute', acme, { classId: cls.id, session: 'principale' })).body.deliberation;
  check('rattrapage: CC kept + better exam ⇒ UE B 9, avg 12.5 → admis', adaOf(eng4).finalAverage === 12.5 && adaOf(eng4).decision === 'admis');
  check('failed principale, passed rattrapage → admis, never flagged as failed both', adaOf(eng4).decision === 'admis' && adaOf(eng4).failedResit === undefined);
  check('engineering main-session PV never flags failedResit (a failure there only sends the student to the resit)', eng5.results.every((r: any) => r.failedResit === undefined));
  check('principale ignores the resit mark → still ajourné at 11', adaOf(eng5)?.finalAverage === 11 && adaOf(eng5)?.decision === 'ajourne');
  // Feedback #667: the resit session lists only the students the main session did not admit.
  for (const c of [courseA, courseB]) {
    await send('POST', '/grades', acme, { classId: cls.id, studentId: alan.id, courseId: c.id, value: 14, category: 'cc' });
    await send('POST', '/grades', acme, { classId: cls.id, studentId: alan.id, courseId: c.id, value: 14, category: 'exam' });
  }
  const eng6 = (await send('POST', '/deliberation/compute', acme, { classId: cls.id, session: 'principale' })).body.deliberation;
  const eng7 = (await send('POST', '/deliberation/compute', acme, { classId: cls.id, session: 'rattrapage' })).body.deliberation;
  const alanOf = (d: any) => d.results.find((r: any) => String(r.studentId) === String(alan.id));
  // Feedback #715: a relevé's jury decision computes ONE student's line (the student's own marks, not
  // every subject sheet of the class) — it must be the PV's line, figure for figure, in both sessions.
  {
    const line = (r: any) => r && JSON.stringify([r.decision, r.mention ?? null, r.yearAverage, r.finalAverage, r.semesters, r.moduleAverages, r.ueBelowFloor, r.creditsOwed, r.creditsCapitalized, r.creditsValidated]);
    let same = true;
    let lines = 0;
    for (const full of [eng6, eng7]) {
      for (const st of eng6.results) {
        const res = await bus.request({ targetPlugin: 'deliberation', operation: 'compute', version: 1, tenantId: 'acme', source: 'deliberation-e2e', correlationId: `e2e-one-${Date.now()}`, payload: { classId: String(cls.id), session: full.session, studentId: String(st.studentId) } } as any);
        const one = (res.payload as any)?.deliberation;
        const listed = full.results.find((r: any) => r.studentId === st.studentId);
        if (!res.ok || one.results.length !== (listed ? 1 : 0) || line(one.results[0]) !== line(listed)) same = false;
        if (listed) lines++;
      }
    }
    check('one student\'s computed line equals their line on the class PV, main session and resit', same && lines >= 3);
  }
  check('principale: Alan validates the year and stays on the main-session PV', alanOf(eng6)?.decision === 'admis' && alanOf(eng6)?.rank === 1);
  // Feedback #711: …and the main session also lists the students it sends to the resit, with their decision.
  check('principale: the whole class is listed, admitted and ajournés alike',
    adaOf(eng6)?.decision === 'ajourne' && eng6.results.some((r: any) => r.decision === 'admis') && eng6.summary.ajourne >= 1);
  // Feedback #685: the head count is the whole class in both sessions, not the listed students.
  check('both sessions count the whole class as students',
    eng6.summary.total === eng6.results.length && eng7.summary.total === eng6.summary.total && eng7.results.length < eng6.results.length);
  const engMainPv = pdfText((await getPdf(`/documents/pdf/deliberation-pv?classId=${cls.id}&studyYear=1&session=principale`, acme)).buf);
  check('engineering main-session PV prints the admitted student and the ajourné one (feedback #711)',
    engMainPv.includes(nameOf(alanOf(eng6))) && engMainPv.includes(nameOf(adaOf(eng6))));
  check('rattrapage: a student admitted in the main session is not listed', alanOf(eng7) === undefined);
  check('rattrapage: a first-session failure is listed with the resit outcome', adaOf(eng7)?.decision === 'admis');
  const firstAdmitted = new Set(eng6.results.filter((r: any) => r.decision === 'admis').map((r: any) => String(r.studentId)));
  check('rattrapage: no listed student was admitted in the main session', eng7.results.every((r: any) => !firstAdmitted.has(String(r.studentId))));
  // Feedback #681: the resit summary also carries the main-session admis, the principale summary does not.
  check('rattrapage: summary counts the main-session admis taken off the list',
    eng7.summary.admisPrincipale === firstAdmitted.size && firstAdmitted.size >= 1 && eng6.summary.admisPrincipale === undefined);
  // Feedback #680: the class average is the whole class's, not only the resit students'.
  const listedAvg = eng7.results.filter((r: any) => r.finalAverage !== null);
  const listedOnly = Math.round((listedAvg.reduce((s: number, r: any) => s + r.finalAverage, 0) / listedAvg.length) * 100) / 100;
  check('rattrapage: class average still covers the main-session admis',
    alanOf(eng6)?.finalAverage === 14 && eng7.summary.classAverage !== null && eng7.summary.classAverage !== listedOnly);
  const engSaved = (await send('POST', '/deliberation/save', acme, { classId: cls.id, session: 'rattrapage' })).body.deliberation;
  check('the saved snapshot keeps the rules and session', engSaved.data.rules === 'ingenieur' && engSaved.data.session === 'rattrapage');
  const engPvResponse = await getPdf(`/documents/pdf/deliberation-pv?classId=${cls.id}&studyYear=1&session=rattrapage`, acme);
  const engPv = pdfText(engPvResponse.buf);
  check('PV titles the session and shows admis / ajournés only',
    engPvResponse.status === 200 && engPv.includes('SESSION DE RATTRAPAGE') && engPv.includes('Ajournés') && !engPv.includes('Redoublants') && !engPv.includes('Admis avec crédit'));
  check('engineering resit PV keeps the student the resit admitted and omits the main-session admis',
    engPv.includes(nameOf(adaOf(eng7))) && !engPv.includes(nameOf(alanOf(eng6))));
  check('engineering PV prints the year and included semester', engPv.includes('1ère année') && engPv.includes('Semestre 1'));
  check('engineering PV prints the live curriculum modules', engPv.includes('Systèmes') && engPv.includes('Réseaux'));
  check('engineering PV combines semesters in one dynamic template', engPv.includes('Semestres couverts'));
  const engResit = await getPdf(`/documents/pdf/deliberation-rattrapage?classId=${cls.id}`, acme);
  const engResitText = pdfText(engResit.buf);
  check('resit convocation (engineering) lists the first-session failures', engResit.status === 200 && engResitText.includes('Total convoqu') && engResitText.includes(nameOf(adaOf(eng7))));
  // The PV lists the class by last name then first name (feedback #562), not by enrolment order.
  const asNamed = (r: any) => ({ name: r.studentName, first_name: r.firstName, last_name: r.lastName });
  const sortedIds = [...eng2.results].sort((x: any, y: any) => compareStudentNames(asNamed(x), asNamed(y), 'last')).map((r: any) => r.studentId);
  check('PV results are alphabetical (last name, then first name) and carry the name parts',
    eng2.results.length > 1 && JSON.stringify(eng2.results.map((r: any) => r.studentId)) === JSON.stringify(sortedIds) && eng2.results.every((r: any) => 'firstName' in r && 'lastName' in r));
  // Back to the standard rule for the sections that follow / re-runs.
  await send('PATCH', `/classes/${cls.id}`, acme, { programId: program.id });

  // ==========================================================================
  banner('Deliberation plugin — E2E');
  const allPass = Object.values(results).every(Boolean);
  console.log(allPass ? '\nALL CHECKS PASSED ✅' : '\nSOME CHECKS FAILED ❌');
  await app.close();
  process.exit(allPass ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
