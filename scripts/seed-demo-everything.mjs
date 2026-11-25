#!/usr/bin/env node
/**
 * seed-demo-everything.mjs — fill EVERY module with fake data so the whole
 * product can be tried end to end, without touching one real record.
 *
 *   node scripts/seed-demo-everything.mjs                    # dry run (default)
 *   node scripts/seed-demo-everything.mjs --apply            # write
 *   node scripts/seed-demo-everything.mjs --apply --only finance,internships
 *   node scripts/seed-demo-everything.mjs --rollback         # print the undo SQL
 *   node scripts/seed-demo-everything.mjs --rollback --apply # run it
 *
 * Env: GATEWAY_URL (default http://localhost:4020, the PROD stack), TENANT
 * (default iteam_university), AUTH_SECRET / DATABASE_URL (auto-read from pm2,
 * like list-feedback.mjs), SEED_WRITE_DELAY_MS (default 650), DEMO_PASSWORD
 * (optional, NO default — when set, one login per role is created so the
 * Student / Teacher / Parent views can be tried; unset = no logins).
 *
 * THE RULE THAT MAKES THIS SAFE ON A TENANT HOLDING 2 000 REAL STUDENTS
 * ---------------------------------------------------------------------
 * Nothing fake is ever attached to a real person. The seed first creates its
 * OWN world — a [DEMO] filière, modules, matières, a [DEMO] class, fake
 * students, teachers and parents — and every grade, absence, payment,
 * internship, document, etc. hangs off THOSE. A real student's balance,
 * average, attendance and transcript are byte-identical before and after.
 * `assertDemoStudent` enforces it at every student-keyed write.
 *
 * Fake people are recognisable three ways: the `[DEMO]` name prefix, an e-mail
 * on the reserved `.example` TLD (RFC 2606 — can never be delivered), and the
 * `DEMO-` code prefix on the curriculum rows. The rollback keys on exactly
 * those markers, so it needs NO state file and still works after a crash, a
 * partial run or a lost `.ai-fixer/`.
 *
 * THE COHORT TRAP (why the class is one raw INSERT)
 * -------------------------------------------------
 * iteam_university runs in COHORT mode: `classes__class` is empty and the
 * classes plugin serves `classes__cohort` instead — but ONLY while
 * `classes__class` has no row at all (`cohortMode()` in plugins/classes).
 * `POST /classes` would create that first row and make all 188 real cohorts
 * vanish from the application. There is no create-cohort endpoint (the rows
 * came from the Audexy import), so in cohort mode the demo class is a single
 * SQL INSERT into `classes__cohort`; on a tenant with real classes it goes
 * through `POST /classes` like everything else. The script decides by LOOKING,
 * never by assuming.
 *
 * EVERYTHING ELSE GOES THROUGH THE HTTP API (same reasoning as
 * import-iteam-data.mjs): plugin validation, cross-module resolution, events
 * and tenant scoping apply exactly as for a real user. Writes are paced under
 * the gateway's 100 req/min budget and back off on 429.
 *
 * WHAT IS DELIBERATELY NOT SEEDED — each would reach a real person or corrupt
 * real books:
 *  - messages and notification broadcasts: every delivery sends a real e-mail
 *    (Brevo is live) and a broadcast goes to EVERY user of the school;
 *  - student `credentials` on create: it e-mails the password — logins use
 *    `POST /users`, which mails nobody;
 *  - the cash LEDGER (`cash__transaction`, "pay" on an expense, paying an
 *    installment): it is append-only with a stored running `balance_after`, so
 *    removing demo rows later would leave every subsequent REAL row wrong;
 *  - published blog posts: the school's blog is public — posts stay drafts;
 *  - more than 2 absences per student: the 3rd triggers a parent alert e-mail;
 *  - document e-signature: "document signed" notifies by e-mail.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'fs';
import jwt from 'jsonwebtoken';
import { psqlVariableArgs, quoteIdentifier, tenantSchemaFor } from './lib/sql-safety.mjs';

const argv = process.argv.slice(2);
const APPLY = argv.includes('--apply');
const ROLLBACK = argv.includes('--rollback');
const ONLY = (() => {
  const i = argv.indexOf('--only');
  const v = i >= 0 ? argv[i + 1] : (argv.find((a) => a.startsWith('--only=')) || '').slice(7);
  return v ? new Set(v.split(',').map((s) => s.trim()).filter(Boolean)) : null;
})();

const GATEWAY_URL = process.env.GATEWAY_URL || 'http://localhost:4020';
const TENANT = (process.env.TENANT || 'iteam_university').replace(/-/g, '_'); // people type the hyphen form (iteam-university)
const SCHEMA = tenantSchemaFor(TENANT);
const SCHEMA_SQL = quoteIdentifier(SCHEMA);
const WRITE_DELAY_MS = Number(process.env.SEED_WRITE_DELAY_MS || 650);
const DEMO_PASSWORD = process.env.DEMO_PASSWORD || '';

const MARK = '[DEMO]';
const DOMAIN = 'demo-eduscola.example';
const CODE = 'DEMO-';
const COHORT_NAME = `${MARK} Classe de démonstration`;

/* ------------------------------------------------------------------ infra */

function pm2Env(key) {
  const port = (GATEWAY_URL.match(/:(\d+)/) || [])[1];
  const name = port === '4020' ? 'eduscola2-prod' : port === '4010' ? 'eduscola2-backend' : null;
  if (!name) return null;
  try {
    const list = JSON.parse(execFileSync('pm2', ['jlist'], { stdio: ['ignore', 'pipe', 'ignore'] }).toString());
    const proc = list.find((p) => p.name === name);
    if (!proc) return null;
    const out = execFileSync('pm2', ['env', String(proc.pm_id)], { stdio: ['ignore', 'pipe', 'ignore'] })
      .toString().replace(/\x1b\[[0-9;]*m/g, '');
    const m = out.match(new RegExp(`^${key}:\\s*(.+)$`, 'm'));
    return m ? m[1].trim() : null;
  } catch { return null; }
}
function fromDotenv(key) {
  if (!existsSync('.env')) return null;
  const m = readFileSync('.env', 'utf8').match(new RegExp(`^${key}=(.*)$`, 'm'));
  return m ? m[1].trim() : null;
}
function required(key) {
  const v = process.env[key] || pm2Env(key) || fromDotenv(key);
  if (!v) { console.error(`${key} not found. Set it explicitly.`); process.exit(1); }
  return v;
}

const SECRET = required('AUTH_SECRET');
const mint = () => jwt.sign(
  { userId: 'seed-demo', email: `seed@${TENANT}.local`, tenantId: TENANT, role: 'Admin', emailVerified: true },
  SECRET, { algorithm: 'HS256', expiresIn: 900 },
);
let TOKEN = mint();
let tokenAt = Date.now();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function call(method, path, body) {
  if (Date.now() - tokenAt > 600_000) { TOKEN = mint(); tokenAt = Date.now(); }
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const res = await fetch(`${GATEWAY_URL}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${TOKEN}`, 'X-Tenant-Code': TENANT },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (res.status === 429) {
      const wait = Number(res.headers.get('retry-after')) || 5 * (attempt + 1);
      await sleep(Math.min(wait, 65) * 1000);
      continue;
    }
    const text = await res.text();
    if (!res.ok) throw new Error(`${method} ${path} -> ${res.status} ${text.slice(0, 220)}`);
    if (method !== 'GET') await sleep(WRITE_DELAY_MS);
    return text ? JSON.parse(text) : null;
  }
  throw new Error(`${method} ${path} -> still rate limited after retries`);
}

function psql(sql, { quiet = false, variables = {} } = {}) {
  return execFileSync('psql', [
    required('DATABASE_URL'),
    ...psqlVariableArgs({
      tenant_schema: SCHEMA,
      tenant_id: TENANT,
      domain: DOMAIN,
      code: CODE,
      mark: MARK,
      ...variables,
    }),
    '-At', '-F|', '-v', 'ON_ERROR_STOP=1',
  ], {
    input: sql, stdio: ['pipe', 'pipe', quiet ? 'ignore' : 'inherit'],
  }).toString().trim();
}

/* ---------------------------------------------------------------- helpers */

const counts = {};
const failures = [];
const bump = (k, n = 1) => { counts[k] = (counts[k] ?? 0) + n; };

/** Run one write; a failure is recorded and the seed carries on. */
async function attempt(kind, fn) {
  try { const r = await fn(); bump(kind); return r; }
  catch (e) { failures.push(`${kind}: ${String(e.message).slice(0, 200)}`); return null; }
}

const iso = (d) => d.toISOString().slice(0, 10);
function weekdays(n, dir) {
  const out = []; const d = new Date();
  while (out.length < n) { d.setDate(d.getDate() + dir); if (d.getDay() !== 0 && d.getDay() !== 6) out.push(iso(d)); }
  return out;
}
const past = (n) => weekdays(n, -1);
const future = (n) => weekdays(n, 1);
function shiftDays(n) { const d = new Date(); d.setDate(d.getDate() + n); return iso(d); }

/** Deterministic pseudo-random, so two runs produce the same marks. */
let seedState = 20260918;
function rnd() { seedState = (seedState * 1103515245 + 12345) % 2147483648; return seedState / 2147483648; }
const between = (lo, hi) => Math.round((lo + rnd() * (hi - lo)) * 4) / 4;

/** A minimal but valid one-page PDF, for every "upload a file" feature. */
function tinyPdf(label) {
  const text = `BT /F1 18 Tf 60 760 Td (${label.replace(/[()\\]/g, '')}) Tj ET`;
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${text.length} >>\nstream\n${text}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let out = '%PDF-1.4\n'; const offs = [];
  objs.forEach((o, i) => { offs.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offs.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('');
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1').toString('base64');
}

/* ------------------------------------------------------------------- data */

const STUDENTS = [
  ['Amira', 'Ben Salah', 'F'], ['Youssef', 'Trabelsi', 'M'], ['Ines', 'Chaabane', 'F'], ['Mehdi', 'Gharbi', 'M'],
  ['Salma', 'Jaziri', 'F'], ['Karim', 'Mansouri', 'M'], ['Nour', 'Haddad', 'F'], ['Aziz', 'Bouazizi', 'M'],
  ['Rania', 'Khelifi', 'F'], ['Omar', 'Sassi', 'M'], ['Lina', 'Mejri', 'F'], ['Skander', 'Dridi', 'M'],
];
const TEACHERS = [
  ['Dr.', 'Hela', 'Zouari', 'permanent', 'Algorithmique'], ['M.', 'Nabil', 'Ferjani', 'vacataire', 'Bases de données'],
  ['Mme', 'Sonia', 'Laabidi', 'vacataire', 'Développement Web'], ['Prof.', 'Tarek', 'Hamdi', 'contractuel', 'Mathématiques'],
];
const PARENTS = [['Mounir', 'Ben Salah', [0]], ['Leila', 'Trabelsi', [1]], ['Hichem', 'Chaabane', [2, 3]]];
const MODULES = [
  ['M1', 'Fondamentaux de l’informatique', 1, 'UE Informatique'], ['M2', 'Outils mathématiques', 1, 'UE Sciences'],
  ['M3', 'Développement logiciel', 2, 'UE Informatique'], ['M4', 'Langues et communication', 2, 'UE Transversale'],
];
// [code, name, module index, teacher index, type]
const COURSES = [
  ['ALGO', 'Algorithmique et structures de données', 0, 0, 'CM'], ['BDD', 'Bases de données relationnelles', 0, 1, 'CM'],
  ['MATH', 'Analyse et algèbre', 1, 3, 'CM'], ['WEB', 'Développement Web', 2, 2, 'TP'],
  ['POO', 'Programmation orientée objet', 2, 0, 'TD'], ['ANG', 'Anglais technique', 3, 3, 'TD'],
];

/* --------------------------------------------------------------- the seed */

const world = { programId: null, classId: null, students: [], teachers: [], courses: [], modules: [], rooms: [], yearId: null };

function assertDemoStudent(id) {
  if (!world.students.some((s) => s.id === String(id))) throw new Error(`REFUSED: student ${id} is not a demo student`);
}

/** The active year (may be absent on a bare dev tenant) and a few real rooms. */
async function loadAnchors() {
  const year = await call('GET', '/academic-years/active').catch(() => null);
  const id = year?.year?.id ?? year?.id ?? null;
  world.yearId = id == null ? null : String(id);
  const rooms = await call('GET', '/rooms');
  world.rooms = (rooms.rooms ?? rooms).filter((r) => Number(r.capacity) >= 15).slice(0, 4).map((r) => ({ id: String(r.id), name: r.name }));
}
/** `academicYearId` only when the tenant has an active year — several columns are bigint and reject a placeholder. */
const yr = () => (world.yearId ? { academicYearId: world.yearId } : {});

async function alreadySeeded() {
  const classes = await call('GET', '/classes');
  return (classes.classes ?? classes).some((c) => String(c.name ?? '').startsWith(MARK));
}

async function stepWorld() {
  await loadAnchors();

  const prog = await attempt('programme', () => call('POST', '/programs', {
    name: `${MARK} Filière de démonstration`, code: `${CODE}PROG`, durationYears: 3, level: 'Licence',
    gradeFormula: 'CC_40_EX_60', ccGradeFormula: '=50%DS1 + 50%DS2', tuition: 4500, registrationFee: 300,
    description: 'Filière fictive — données de démonstration, sans lien avec un cursus réel.', ...yr(),
  }));
  if (!prog) throw new Error('could not create the demo programme — nothing else can hang off it');
  world.programId = String(prog.program.id);

  for (const [code, name, semester, unit] of MODULES) {
    const m = await attempt('modules', () => call('POST', '/modules', {
      programId: world.programId, name: `${MARK} ${name}`, code: `${CODE}${code}`, studyYear: 1, semester, unit,
      credits: 6, coefficient: 2, heuresCours: 21, heuresTd: 10.5, heuresTp: 10.5, regime: 'mixte', ...yr(),
    }));
    world.modules.push(m ? String(m.module.id) : null);
  }

  for (const [title, first, last, type, subject] of TEACHERS) {
    const t = await attempt('teachers', () => call('POST', '/teachers', {
      name: `${MARK} ${first} ${last}`, email: `${first}.${last}`.toLowerCase().replace(/\s+/g, '') + `@${DOMAIN}`, subject,
    }));
    if (!t) continue;
    const id = String(t.teacher.id);
    await attempt('teacher details', () => call('PATCH', `/teachers/${id}`, {
      firstName: first, lastName: last, title, type, specialization: subject, qualification: 'Doctorat', phone: '+216 20 000 000', isActive: true,
    }));
    world.teachers.push({ id, name: `${first} ${last}`, email: t.teacher.email, type });
  }

  for (const [code, name, mi, ti, type] of COURSES) {
    const teacher = world.teachers[ti % Math.max(world.teachers.length, 1)];
    const c = await attempt('courses', () => call('POST', '/courses', {
      name: `${MARK} ${name}`, code: `${CODE}${code}`, credits: 3, coefficient: 1.5, type, hoursPerWeek: 3,
      programId: world.programId, ...(world.modules[mi] ? { moduleId: world.modules[mi] } : {}), ...yr(),
      ...(teacher ? { teacherIds: [teacher.id] } : {}),
      heuresCours: 21, heuresTp: 10.5, heuresProjet: 6, regime: 'mixte',
      description: 'Matière fictive de démonstration.',
      objectives: 'Acquérir les notions fondamentales et savoir les appliquer sur des cas pratiques.',
      learningOutcomes: 'Analyser un problème ; concevoir une solution ; la mettre en œuvre et la tester.',
      teachingMethods: 'Cours magistral, travaux dirigés, travaux pratiques et mini-projet.',
      bibliography: 'Support de cours interne ; ouvrages de référence communiqués en séance.',
    }));
    if (c) world.courses.push({ id: String(c.course.id), name, teacherId: teacher?.id ?? null, semester: MODULES[mi][2] });
  }

  // The class. See THE COHORT TRAP in the header: look, never assume.
  const classMode = psql(`SELECT EXISTS(SELECT 1 FROM ${SCHEMA_SQL}.classes__class)`, { quiet: true }) === 't';
  if (classMode) {
    const k = await call('POST', '/classes', {
      name: COHORT_NAME, room: world.rooms[0]?.name ?? 'Salle démo', capacity: 30, programId: world.programId, level: '1ère année', ...yr(),
    });
    world.classId = String(k.class.id);
  } else {
    world.classId = psql(`INSERT INTO ${SCHEMA_SQL}.classes__cohort (id, name, program_id, level, year, capacity, academic_year_id)
      SELECT COALESCE(MAX(id),0)+1, :'cohort_name', :'program_id', '1A',
             COALESCE((SELECT name FROM ${SCHEMA_SQL}.scheduling__academic_year WHERE id::text = NULLIF(:'year_id', '')), ''),
             30, NULLIF(:'year_id', '')
      FROM ${SCHEMA_SQL}.classes__cohort RETURNING id`, {
      quiet: true,
      variables: { cohort_name: COHORT_NAME, program_id: world.programId, year_id: world.yearId ?? '' },
    }).split('\n')[0];
  }
  bump('class');

  for (const [i, [first, last, gender]] of STUDENTS.entries()) {
    const s = await attempt('students', () => call('POST', '/students', {
      name: `${MARK} ${first} ${last}`, firstName: first, lastName: `${MARK} ${last}`, gender,
      email: `${first}.${last}`.toLowerCase().replace(/\s+/g, '') + `@${DOMAIN}`,
      programId: world.programId, ...yr(), status: 'registered', nationality: 'Tunisienne',
      dateOfBirth: `200${4 + (i % 3)}-0${1 + (i % 9)}-1${i % 9}`, placeOfBirth: 'Tunis', phone1: '+216 50 000 0' + String(10 + i),
      address: `${10 + i} rue de la Démonstration, Tunis`, bacType: i % 2 ? 'Mathématiques' : 'Sciences informatiques', bacYear: 2024,
      bacMention: ['Passable', 'Assez bien', 'Bien', 'Très bien'][i % 4], year: '1', specialization: MARK,
    }));
    if (s) world.students.push({ id: String(s.student.id), name: `${first} ${last}`, email: s.student.email });
  }
  if (world.students.length) {
    const r = await attempt('class membership', () => call('POST', '/students/assign-batch', { studentIds: world.students.map((s) => s.id), classId: world.classId }));
    if (r && r.failed) failures.push(`class membership: ${r.failed} student(s) refused`);
  }

  for (const [first, last, kids] of PARENTS) {
    const studentIds = kids.map((k) => world.students[k]?.id).filter(Boolean);
    if (!studentIds.length) continue;
    await attempt('parents', () => call('POST', '/parents', {
      name: `${MARK} ${first} ${last}`, email: `parent.${first}.${last}`.toLowerCase().replace(/\s+/g, '') + `@${DOMAIN}`, phone: '+216 98 000 000', studentIds,
    }));
  }

  for (const c of world.courses) {
    if (!c.teacherId) continue;
    await attempt('affectations', () => call('POST', `/classes/${world.classId}/course-teachers`, { courseId: c.id, teacherId: c.teacherId, semester: `S${c.semester}` }));
  }
}

async function stepLogins() {
  if (!DEMO_PASSWORD) { console.log('   (DEMO_PASSWORD unset — no demo logins created)'); return; }
  const roles = (await call('GET', '/roles')).roles;
  const roleId = (n) => roles.find((r) => r.name === n)?.id;
  const parents = (await call('GET', '/parents')).parents ?? [];
  const parent = parents.find((p) => String(p.email).endsWith(`@${DOMAIN}`));
  const logins = [
    ['Student', world.students[0]?.email, world.students[0]?.name], ['Teacher', world.teachers[1]?.email, world.teachers[1]?.name],
    ['Parent', parent?.email, parent?.name],
  ];
  for (const [role, email, name] of logins) {
    if (!email || !roleId(role)) continue;
    // POST /users mails nobody for a non-Admin role; the student `credentials`
    // door would have e-mailed the password to an undeliverable address.
    const u = await attempt('logins', () => call('POST', '/users', { email, password: DEMO_PASSWORD, roleId: roleId(role), fullName: `${MARK} ${name}`.replace(`${MARK} ${MARK}`, MARK) }));
    if (u) console.log(`   login ${role.padEnd(8)} ${email}`);
  }
}

async function stepAcademics() {
  // Marks: a CC and an exam per (student, S1 matière); a spread wide enough to
  // exercise every deliberation decision (admis / rattrapage / ajourné).
  const s1 = world.courses.filter((c) => c.semester === 1);
  for (const [si, s] of world.students.entries()) {
    assertDemoStudent(s.id);
    const bias = [4, 2, 0, -1, 3, -3, 1, -5, 2, 0, -2, 5][si % 12];
    for (const c of s1) {
      for (const [category, type] of [['cc', 'DS 1'], ['exam', 'Examen final']]) {
        const value = Math.max(2, Math.min(19.5, between(9, 14) + bias));
        await attempt('grades', () => call('POST', '/grades', {
          classId: world.classId, studentId: s.id, courseId: c.id, value, category, type, semester: 'S1',
          coefficient: 1, date: past(20)[category === 'cc' ? 15 : 3], ...(c.teacherId ? { teacherId: c.teacherId } : {}), validated: true,
        }));
      }
    }
  }
  await attempt('grade publication', () => call('POST', '/grades/publish', { classId: world.classId, published: true }));

  // Exams: two sat, two to come — seating and an absence on the first.
  const done = past(12); const todo = future(10);
  const plan = [
    [world.courses[0], done[10], 'completed', '09:00', '11:00'], [world.courses[1], done[8], 'completed', '13:30', '15:30'],
    [world.courses[2], todo[5], 'scheduled', '09:00', '11:00'], [world.courses[3], todo[8], 'scheduled', '13:30', '15:30'],
  ];
  for (const [i, [course, date, status, startTime, endTime]] of plan.entries()) {
    if (!course) continue;
    const room = world.rooms[i % Math.max(world.rooms.length, 1)];
    const e = await attempt('exams', () => call('POST', '/exams', {
      classId: world.classId, courseId: course.id, name: `${MARK} Examen — ${course.name}`, date, startTime, endTime, status,
      semester: 'S1', session: 'normal', coefficient: 2, ...yr(), description: 'Épreuve fictive de démonstration.',
      ...(room ? { roomId: room.id, room: room.name } : {}), invigilators: world.teachers.slice(0, 2).map((t) => t.id),
    }));
    if (!e) continue;
    await attempt('exam seating', () => call('POST', `/exams/${e.exam.id}/seating/generate`, { seed: 42 + i }));
    if (i === 0 && world.students[7]) {
      await attempt('exam absences', () => call('POST', `/exams/${e.exam.id}/absences`, { studentId: world.students[7].id, reason: `${MARK} Certificat médical fourni` }));
    }
  }

  // Attendance. NEVER a 3rd absence for anyone: that is what e-mails a parent.
  const absences = new Map();
  for (const [i, date] of past(8).entries()) {
    const sess = await attempt('attendance sessions', () => call('POST', '/attendance/sessions', {
      classId: world.classId, date, time: i % 2 ? '14:00' : '09:00', ...yr(),
      ...(world.teachers[i % world.teachers.length] ? { teacherId: world.teachers[i % world.teachers.length].id } : {}),
    }));
    if (!sess) continue;
    const absent = world.students.filter((s, k) => (k + i) % 7 === 0 && (absences.get(s.id) ?? 0) < 2);
    absent.forEach((s) => absences.set(s.id, (absences.get(s.id) ?? 0) + 1));
    const presentStudentIds = world.students.filter((s) => !absent.includes(s)).map((s) => s.id);
    await attempt('attendance marks', () => call('POST', `/attendance/sessions/${sess.session.id}/mark`, { presentStudentIds }));
    if (absent[0] && i % 3 === 0) {
      await attempt('justified absences', () => call('PATCH', `/attendance/sessions/${sess.session.id}/records/${absent[0].id}`, { justified: true, notes: `${MARK} Justificatif reçu` }));
    }
  }

  // Deliberation + transcripts are DERIVED from the marks above.
  await attempt('deliberation', () => call('POST', '/deliberation/save', { classId: world.classId }));
  for (const s of world.students.slice(0, 4)) {
    assertDemoStudent(s.id);
    await attempt('transcripts', () => call('POST', '/transcripts', { studentId: s.id, classIds: [world.classId], includeDetails: true }));
  }
}

async function stepPlanning() {
  const slots = [[1, '08:30', '10:00'], [2, '10:15', '11:45'], [3, '13:30', '15:00'], [4, '08:30', '10:00'], [5, '10:15', '11:45'], [1, '15:15', '16:45']];
  /*
   * Re-runnable: a matière that already has a demo séance is skipped, so
   * `--only planning` tops the week up instead of tripping over itself.
   *
   * Never FORCED. A demo séance must not double-book the school's real
   * timetable, so a room clash is answered by dropping the ROOM (it is
   * optional) — the real séance keeps its salle — and any other clash
   * (professeur / classe) simply leaves that matière unscheduled.
   */
  const created = [];
  const existing = world.yearId
    ? ((await call('GET', `/planning/seances?classeId=${world.classId}&academicYearId=${world.yearId}`)).seances ?? [])
    : [];
  const scheduled = new Set(existing.map((x) => String(x.matiereId)));
  existing.forEach((x) => created.push({ id: x.id, dayOfWeek: x.dayOfWeek }));
  for (const [i, c] of world.courses.entries()) {
    if (!c.teacherId || !world.yearId || scheduled.has(c.id)) continue; // a séance is bound to a year
    const [dayOfWeek, startTime, endTime] = slots[i % slots.length];
    const room = world.rooms[i % Math.max(world.rooms.length, 1)];
    const body = {
      matiereId: c.id, professeurId: c.teacherId, classeId: world.classId, ...yr(), dayOfWeek, startTime, endTime,
      weekParity: i === 5 ? 'even' : 'all', notes: `${MARK} Séance fictive`,
    };
    const r = await attempt('séances', async () => {
      try { return await call('POST', '/planning/seances', { ...body, ...(room ? { salleId: room.id } : {}) }); }
      catch (e) {
        if (!room || !/-> 409 /.test(e.message) || !/"kind":"salle"/.test(e.message)) throw e;
        return call('POST', '/planning/seances', body);
      }
    });
    if (r?.seance) created.push({ id: r.seance.id, dayOfWeek });
  }
  if (created[0] && !existing.length) {
    const d = new Date(); do { d.setDate(d.getDate() + 1); } while ((d.getDay() || 7) !== created[0].dayOfWeek);
    await attempt('séance cancellations', () => call('POST', `/planning/seances/${created[0].id}/cancel`, { date: iso(d), reason: `${MARK} Enseignant en mission` }));
  }

  // Same re-run rule for the clocked sessions: only teachers who have none yet.
  for (const [i, t] of world.teachers.entries()) {
    const have = (await call('GET', `/teacher-sessions?teacherId=${t.id}`)).sessions ?? [];
    if (have.length) continue;
    const date = past(6)[i];
    const s = await attempt('teacher sessions', () => call('POST', '/teacher-sessions', {
      teacherId: t.id, classId: world.classId, date, plannedStart: '08:30', plannedEnd: '10:00',
      sessionType: ['course', 'td', 'tp', 'course'][i % 4], notes: `${MARK} Séance de démonstration`,
    }));
    if (s && i < 3) {
      await attempt('teacher session clock', () => call('POST', `/teacher-sessions/${s.session.id}/start`, { at: `${date}T08:32:00.000Z` }));
      await attempt('teacher session clock', () => call('POST', `/teacher-sessions/${s.session.id}/end`, { at: `${date}T10:01:00.000Z` }));
    }
    await attempt('teacher attendance', () => call('POST', '/teacher-attendance', {
      teacherId: t.id, date, status: ['present', 'present', 'late', 'justified'][i % 4], classId: world.classId,
      ...(i % 4 === 3 ? { justification: `${MARK} Jury de soutenance` } : {}),
    }));
  }
}

async function stepFinance() {
  const paymentIds = {};
  for (const [i, s] of world.students.entries()) {
    assertDemoStudent(s.id);
    for (const [feeType, amount, due] of [['registration', 300, shiftDays(-60)], ['tuition', 4500, shiftDays(i % 3 === 0 ? -10 : 45)]]) {
      const p = await attempt('charges', () => call('POST', '/payments', {
        studentId: s.id, amount, dueDate: due, feeType, ...yr(),
        description: `${MARK} ${feeType === 'tuition' ? 'Frais de scolarité 1ère année' : 'Frais d’inscription'}`,
      }));
      if (p) (paymentIds[s.id] ??= []).push({ id: String(p.payment.id), amount, feeType });
    }
  }
  // Receipts: status is DERIVED from these — full, partial, or nothing at all.
  for (const [i, s] of world.students.entries()) {
    for (const p of paymentIds[s.id] ?? []) {
      const share = p.feeType === 'registration' ? 1 : [1, 0.5, 0, 0.3, 1, 0][i % 6];
      if (!share) continue;
      await attempt('receipts', () => call('POST', '/payments/receipts', {
        paymentId: p.id, amount: Math.round(p.amount * share), receivedOn: shiftDays(-20 + i),
        method: ['cash', 'cheque', 'bank_transfer', 'versement'][i % 4], reference: `${CODE}REC-${i + 1}`, note: `${MARK} Encaissement fictif`,
      }));
    }
  }
  if (world.students[2]) await attempt('scholarships', () => call('PUT', '/payments/scholarship', {
    studentId: world.students[2].id, amount: 0, percentage: 50, type: 'merit', status: 'active', ...yr(),
    provider: 'Fondation fictive', description: `${MARK} Bourse d’excellence — 50 % des frais`,
  }));
  if (world.students[5]) await attempt('scholarships', () => call('PUT', '/payments/scholarship', {
    studentId: world.students[5].id, amount: 1000, type: 'need', status: 'active', ...yr(), description: `${MARK} Aide sociale`,
  }));
  for (const s of world.students.slice(0, 3)) {
    const items = (paymentIds[s.id] ?? []).map((p) => ({ description: `${MARK} ${p.feeType === 'tuition' ? 'Frais de scolarité' : 'Frais d’inscription'}`, amount: p.amount, paymentId: p.id }));
    if (items.length) await attempt('invoices', () => call('POST', '/payments/invoices', { studentId: s.id, items, status: 'sent', issuedOn: shiftDays(-30), dueDate: shiftDays(30), notes: `${MARK} Facture fictive` }));
  }

  // Payroll.
  for (const [i, t] of world.teachers.entries()) {
    await attempt('teacher rates', () => call('PUT', '/teacher-payments/rates', { teacherId: t.id, ratePerHour: 35 + i * 5, effectiveDate: shiftDays(-120) }));
    await attempt('teacher payments', () => call('POST', '/teacher-payments', {
      teacherId: t.id, amount: (35 + i * 5) * 24, totalHours: 24, ratePerHour: 35 + i * 5, periodStart: shiftDays(-45), periodEnd: shiftDays(-15),
      deductions: i % 2 ? Math.round((35 + i * 5) * 24 * 0.1) : 0, paymentMethod: 'bank_transfer', ...yr(),
      description: `${MARK} Vacations du mois — fictif`,
    })).then((p) => (p && i === 0 ? attempt('teacher payments settled', () => call('POST', `/teacher-payments/${p.payment.id}/mark-paid`, { paymentDate: shiftDays(-5) })) : null));
  }
  await attempt('fee configurations', () => call('POST', '/teacher-payments/fee-configurations', {
    name: `${MARK} Vacataire — taux horaire`, calculationType: 'hourly', hourlyRate: 40, teacherType: 'vacataire', ...yr(), description: 'Barème fictif.',
  }));

  // Cash: expenses and a plan only. NEVER the ledger — see the header.
  const expenses = [['supplies', 'Fournitures de bureau', 320, 'approve'], ['maintenance', 'Réparation climatisation', 850, 'approve'],
    ['equipment', 'Vidéoprojecteur salle S1-1', 2400, null], ['travel', 'Déplacement salon de l’étudiant', 410, 'reject'], ['services', 'Abonnement logiciel', 1200, null]];
  for (const [category, label, amount, then] of expenses) {
    const e = await attempt('expenses', () => call('POST', '/cash/expenses', { description: `${MARK} ${label}`, amount, category, notes: 'Dépense fictive de démonstration.' }));
    if (e && then) await attempt(`expenses ${then === 'reject' ? 'rejected' : 'approved'}`, () => call('POST', `/cash/expenses/${e.expense.id}/${then}`, {}));
  }
  await attempt('installment plans', () => call('POST', '/cash/plans', { label: `${MARK} Échéancier matériel pédagogique`, totalAmount: 6000, installmentCount: 6, startDate: shiftDays(15), description: 'Plan fictif.' }));
}

async function stepInternships() {
  const companies = [];
  for (const [name, sector] of [['Atlas Digital', 'Développement logiciel'], ['Carthage Data', 'Data & IA'], ['Medina Telecom', 'Réseaux']]) {
    const c = await attempt('companies', () => call('POST', '/internships/companies', {
      name: `${MARK} ${name}`, sector, address: 'Les Berges du Lac, Tunis', email: `rh@${name.toLowerCase().replace(/\s+/g, '-')}.${DOMAIN}`,
      phone: '+216 71 000 000', contactPerson: 'Service RH (fictif)', website: `https://${name.toLowerCase().replace(/\s+/g, '-')}.example`,
    }));
    if (c) companies.push(String(c.company.id));
  }
  const offers = [];
  for (const [i, [title, status]] of [['Stage développeur full-stack', 'published'], ['Stage data analyst', 'published'], ['Stage administration réseaux', 'published'], ['Stage cybersécurité', 'draft']].entries()) {
    if (!companies.length) break;
    const o = await attempt('offers', () => call('POST', '/internships/offers', {
      companyId: companies[i % companies.length], title: `${MARK} ${title}`, status, duration: '2 mois', location: 'Tunis', positions: 2,
      skills: 'JavaScript, SQL, Git', deadline: shiftDays(40), description: 'Offre fictive de démonstration.',
    }));
    if (o) offers.push(String(o.offer.id));
  }
  for (const [i, s] of world.students.slice(0, 5).entries()) {
    if (!offers.length) break;
    assertDemoStudent(s.id);
    const a = await attempt('applications', () => call('POST', '/internships/applications', {
      studentId: s.id, offerId: offers[i % Math.min(offers.length, 3)], motivation: `${MARK} Très motivé(e) par ce stage.`,
      cvFilename: 'cv-demo.pdf', cvBase64: tinyPdf(`CV fictif - ${s.name}`),
    }));
    if (!a) continue;
    const status = ['accepted', 'under_review', 'rejected', 'submitted', 'accepted'][i];
    if (status !== 'submitted') await attempt(`applications ${status}`, () => call('PATCH', `/internships/applications/${a.application.id}/status`, {
      status, ...(status === 'accepted' ? { startDate: shiftDays(60), endDate: shiftDays(120) } : {}),
    }));
  }
  const s = world.students[6];
  if (s) {
    // An office-created file goes through validation and needs a type (QA L6); a stage that ended a
    // month ago is outside the date window (QA L2), so each step is a recorded office override.
    const types = (await attempt('internship types', () => call('GET', '/internships/types?activeOnly=true')))?.types ?? [];
    const type = types.find((t) => !t.pfeWorkflow) ?? types[0];
    const why = 'Données de démonstration : stage passé, saisi après coup';
    const it = await attempt('internships', () => call('POST', '/internships', {
      studentId: s.id, company: `${MARK} Atlas Digital`, ...(companies[0] ? { companyId: companies[0] } : {}),
      subject: `${MARK} Refonte d’un portail étudiant`, startDate: shiftDays(-170), endDate: shiftDays(-35), compensation: 400,
      ...(type ? { typeId: type.id } : {}), override: true, overrideReason: why,
      ...(world.teachers[0] ? { supervisorTeacherId: world.teachers[0].id } : {}), professionalSupervisorName: 'Encadrant fictif',
      professionalSupervisorEmail: `encadrant@atlas-digital.${DOMAIN}`, description: 'Stage fictif, terminé et évalué.',
    }));
    if (it) {
      const id = it.internship.id;
      for (const status of ['approved', 'in-progress', 'completed']) {
        await attempt(`internship ${status}`, () => call('POST', `/internships/${id}/transition`, { status, override: true, reason: why }));
      }
      await attempt('internship reports', () => call('PUT', `/internships/${id}/report`, { filename: 'rapport-demo.pdf', base64: tinyPdf('Rapport de stage fictif') }));
      await attempt('internship reports submitted', () => call('POST', `/internships/${id}/submit-report`, {}));
      await attempt('internship evaluations', () => call('POST', `/internships/${id}/evaluate`, { evaluationGrade: 15.5, validated: true, override: true, reason: why }));
    }
  }
}

async function stepQuality() {
  for (const [clause, title, status] of [['4.1', 'Compréhension de l’organisme et de son contexte', 'compliant'], ['5.2', 'Politique qualité de l’établissement', 'implemented'],
    ['7.1', 'Ressources pédagogiques', 'under-review'], ['8.5', 'Prestation des services éducatifs', 'draft'], ['9.1', 'Satisfaction des apprenants', 'non-compliant']]) {
    const r = await attempt('ISO requirements', () => call('POST', '/iso/requirements', {
      clause, title: `${MARK} ${title}`, status, description: 'Exigence saisie à titre de démonstration.', kpi: 'Taux de conformité ≥ 90 %',
    }));
    if (r && status === 'compliant') await attempt('ISO evidence', () => call('POST', `/iso/requirements/${r.requirement.id}/evidence`, { evidence: `${MARK} Procès-verbal de revue de direction` }));
  }
  const a = await attempt('ISO audits', () => call('POST', '/iso/audits', { title: `${MARK} Audit interne — processus pédagogique`, date: shiftDays(-25), scope: 'Processus enseignement et évaluation', status: 'in-progress' }));
  if (a) await attempt('ISO audits completed', () => call('POST', `/iso/audits/${a.audit.id}/complete`, { findings: `${MARK} Deux écarts mineurs relevés.`, correctiveActions: ['Mettre à jour les fiches matières', 'Formaliser le suivi des absences'] }));
  await attempt('ISO audits', () => call('POST', '/iso/audits', { title: `${MARK} Audit de suivi`, date: shiftDays(35), scope: 'Suivi des actions correctives', status: 'scheduled' }));

  const comps = [];
  for (const [code, name, level, category] of [['C1', 'Concevoir un algorithme', 'intermediate', 'Technique'], ['C2', 'Modéliser une base de données', 'intermediate', 'Technique'],
    ['C3', 'Développer une application web', 'advanced', 'Technique'], ['C4', 'Travailler en équipe', 'beginner', 'Transversale'], ['C5', 'Communiquer en anglais technique', 'beginner', 'Transversale']]) {
    const c = await attempt('competencies', () => call('POST', '/iso/competencies', { code: `${CODE}${code}`, name: `${MARK} ${name}`, level, category, description: 'Compétence fictive.' }));
    if (c) comps.push(String(c.competency.id));
  }
  for (const [i, id] of comps.entries()) {
    const course = world.courses[i % Math.max(world.courses.length, 1)];
    if (course) await attempt('competency ↔ course', () => call('POST', `/iso/competencies/${id}/map`, { courseId: course.id, weight: 1 }));
  }
  const levels = ['beginner', 'intermediate', 'advanced', 'expert'];
  for (const [si, s] of world.students.slice(0, 6).entries()) {
    assertDemoStudent(s.id);
    for (const [ci, id] of comps.slice(0, 3).entries()) {
      await attempt('student assessments', () => call('POST', `/iso/students/${s.id}/assess`, { competencyId: id, level: levels[(si + ci) % 4], notes: `${MARK} Évaluation fictive` }));
    }
  }
}

async function stepContent() {
  for (const c of world.courses.slice(0, 4)) {
    await attempt('course posts', () => call('POST', '/materials/posts', { courseId: c.id, classId: world.classId, title: `${MARK} Bienvenue dans ${c.name}`, content: 'Le plan du cours et les modalités d’évaluation sont disponibles ci-dessous. (Annonce fictive.)' }));
    await attempt('course files', () => call('POST', '/materials', {
      courseId: c.id, classId: world.classId, title: `${MARK} Chapitre 1 — support`, description: 'Support fictif.', originalName: 'chapitre-1-demo.pdf',
      mimeType: 'application/pdf', data: tinyPdf(`Support fictif - ${c.name}`),
    }));
  }

  const types = ((await call('GET', '/documents/types')).types ?? []).slice(0, 3);
  for (const [i, s] of world.students.slice(0, 4).entries()) {
    assertDemoStudent(s.id);
    const type = types[i % Math.max(types.length, 1)];
    if (type) {
      const r = await attempt('document requests', () => call('POST', '/documents/requests', { studentId: s.id, typeId: String(type.id), notes: `${MARK} Demande fictive` }));
      // The workflow is sequential: requested → ready → delivered.
      for (const status of r ? [['ready'], ['ready', 'delivered'], ['rejected'], []][i] : []) {
        await attempt(`document requests → ${status}`, () => call('PATCH', `/documents/requests/${r.request.id}/status`, { status }));
      }
    }
    await attempt('student files', () => call('POST', `/documents/student/${s.id}/files`, {
      category: ['bac_certificate', 'cin', 'transcript', 'certificate'][i], originalName: `piece-demo-${i + 1}.pdf`, mimeType: 'application/pdf', dataBase64: tinyPdf('Pièce fictive'),
    }));
    await attempt('student requests', () => call('POST', `/students/${s.id}/requests`, { type: ['document', 'change', 'other', 'document'][i], message: `${MARK} Demande fictive n°${i + 1}` }))
      .then((r) => (r && i < 2 ? attempt('student requests answered', () => call('PATCH', `/students/requests/${r.request.id}`, { status: i ? 'rejected' : 'approved', adminResponse: `${MARK} Réponse fictive` })) : null));
  }

  for (const [i, [first, last]] of [['Yasmine', 'Ayari'], ['Hamza', 'Belhadj'], ['Farah', 'Zribi'], ['Anis', 'Khemiri']].entries()) {
    const a = await attempt('applicants', () => call('POST', '/applicants/public', {
      tenantCode: TENANT, firstName: first, lastName: `${MARK} ${last}`, email: `candidat.${first}.${last}`.toLowerCase() + `@${DOMAIN}`,
      programId: world.programId, phone: '+216 55 000 000', preferredStartDate: shiftDays(200), notes: `${MARK} Candidature fictive`,
      documents: [{ name: 'Relevé du baccalauréat', url: 'https://demo.example/releve.pdf' }],
    }));
    const path = [['under_review'], ['under_review', 'accepted'], ['under_review', 'rejected'], []][i];
    for (const status of a ? path : []) await attempt(`applicants ${status}`, () => call('PATCH', `/applicants/${a.applicant.id}`, { status }));
  }

  // DRAFTS only — the school's blog is public.
  for (const title of ['Rentrée : ce qui change cette année', 'Retour sur la journée portes ouvertes', 'Nos étudiants au hackathon national']) {
    await attempt('blog drafts', () => call('POST', '/blog/posts', { title: `${MARK} ${title}`, content: 'Article fictif de démonstration — non publié.', excerpt: 'Brouillon de démonstration.', author: 'Équipe démo', tags: ['demo'] }));
  }
  for (const [i, [name, subject]] of [['Visiteur Un', 'Demande de brochure'], ['Visiteur Deux', 'Conditions d’admission'], ['Visiteur Trois', 'Journée portes ouvertes']].entries()) {
    const q = await attempt('contact inquiries', () => call('POST', '/contact', { name: `${MARK} ${name}`, email: `visiteur${i + 1}@${DOMAIN}`, subject: `${MARK} ${subject}`, message: 'Message fictif de démonstration.' }));
    if (q && i === 0) await attempt('contact inquiries read', () => call('PATCH', `/contact/inquiries/${q.inquiry.id}`, { status: 'read' }));
  }
}

const STEPS = [['world', stepWorld], ['logins', stepLogins], ['academics', stepAcademics], ['planning', stepPlanning],
  ['finance', stepFinance], ['internships', stepInternships], ['quality', stepQuality], ['content', stepContent]];

/** Re-attach to an already-seeded world, so `--only` can add to it later. */
async function loadWorld() {
  await loadAnchors();
  const klass = ((await call('GET', '/classes')).classes ?? []).find((c) => String(c.name).startsWith(MARK));
  if (!klass) throw new Error('no demo world found — run without --only first');
  world.classId = String(klass.id); world.programId = String(klass.program_id);
  world.students = ((await call('GET', `/students?classId=${world.classId}`)).students ?? []).filter((s) => String(s.email).endsWith(`@${DOMAIN}`)).map((s) => ({ id: String(s.id), name: String(s.name).replace(`${MARK} `, ''), email: s.email }));
  world.teachers = ((await call('GET', '/teachers')).teachers ?? []).filter((t) => String(t.email).endsWith(`@${DOMAIN}`)).map((t) => ({ id: String(t.id), name: String(t.name).replace(`${MARK} `, ''), email: t.email }));
  world.courses = ((await call('GET', `/courses${world.yearId ? `?academicYearId=${world.yearId}` : ''}`)).courses ?? []).filter((c) => String(c.code).startsWith(CODE))
    .map((c) => {
      const spec = COURSES.find(([code]) => `${CODE}${code}` === c.code);
      return { id: String(c.id), name: String(c.name).replace(`${MARK} `, ''), teacherId: c.teacher_id ? String(c.teacher_id) : null, semester: spec ? MODULES[spec[2]][2] : 1, order: spec ? COURSES.indexOf(spec) : 99 };
    })
    // The API answers sorted by name; every per-index choice (slot, room,
    // teacher) must see the SAME order as the first run, or a top-up lands a
    // matière on another matière's slot.
    .sort((a, b) => a.order - b.order);
}

async function seed() {
  const wanted = STEPS.filter(([k]) => !ONLY || ONLY.has(k));
  if (!APPLY) {
    console.log('Would create, all under the [DEMO] marker:\n' + [
      '  world       1 filière, 4 modules, 6 matières, 1 classe, 12 étudiants, 4 enseignants, 3 parents, affectations',
      '  logins      1 Student + 1 Teacher + 1 Parent login (only when DEMO_PASSWORD is set)',
      '  academics   ~48 notes + publication, 4 examens + plans de salle + 1 absence, 8 séances d’appel, délibération, 4 relevés',
      '  planning    ≤6 séances hebdomadaires + 1 annulation, 4 séances enseignant (pointage) + présence enseignants',
      '  finance     24 frais, ~16 encaissements, 2 bourses, 3 factures, paie (taux, 4 paiements, 1 barème), 5 dépenses, 1 échéancier',
      '  internships 3 entreprises, 4 offres, 5 candidatures (2 acceptées), 1 stage terminé + rapport + évaluation',
      '  quality     5 exigences ISO, 2 audits, 5 compétences + liens matières + 18 évaluations étudiants',
      '  content     supports de cours, demandes de documents, pièces étudiants, requêtes, 4 candidats, 3 brouillons blog, 3 contacts',
    ].filter((l) => !ONLY || ONLY.has(l.trim().split(/\s+/)[0])).join('\n'));
    return;
  }
  const seeded = await alreadySeeded();
  if (seeded && (!ONLY || ONLY.has('world'))) throw new Error('a [DEMO] class already exists — run --rollback --apply first, or use --only <steps> to add to it');
  if (!seeded && ONLY && !ONLY.has('world')) throw new Error('no demo world yet — run without --only first');
  if (seeded) await loadWorld();
  for (const [name, fn] of wanted) { console.log(`— ${name}`); await fn(); }
}

/* --------------------------------------------------------------- rollback */

function rollbackSql() {
  const S = quoteIdentifier(SCHEMA);
  const have = new Set(psql(`SELECT table_name FROM information_schema.tables WHERE table_schema = :'tenant_schema'`, { quiet: true }).split('\n'));
  const DEMO_EMAIL = `email LIKE '%@' || :'domain'`;
  const DS = `(SELECT id::text FROM ${S}.students__student WHERE ${DEMO_EMAIL})`;
  const DT = `(SELECT id::text FROM ${S}.teachers__teacher WHERE ${DEMO_EMAIL})`;
  const DK = `(SELECT id::text FROM ${S}.courses__course WHERE code LIKE :'code' || '%')`;
  const DM = `(SELECT id::text FROM ${S}.modules__module WHERE code LIKE :'code' || '%')`;
  const DC = `(SELECT id::text FROM ${S}.classes__cohort WHERE name LIKE :'mark' || '%' UNION SELECT id::text FROM ${S}.classes__class WHERE name LIKE :'mark' || '%')`;
  const M = `:'mark' || '%'`;
  // [table, predicate] — children before parents.
  const plan = [
    ['exams__seating', `exam_id::text IN (SELECT id::text FROM ${S}.exams__exam WHERE class_id::text IN ${DC})`],
    ['exams__absence', `exam_id::text IN (SELECT id::text FROM ${S}.exams__exam WHERE class_id::text IN ${DC})`],
    ['exams__exam', `class_id::text IN ${DC}`],
    ['grades__grade', `class_id::text IN ${DC} OR student_id::text IN ${DS}`],
    ['grades__publication', `class_id::text IN ${DC}`],
    ['attendance__record', `session_id::text IN (SELECT id::text FROM ${S}.attendance__session WHERE class_id::text IN ${DC})`],
    ['attendance__session', `class_id::text IN ${DC}`],
    ['deliberation__deliberation', `class_id::text IN ${DC}`],
    ['transcripts__transcript', `student_id::text IN ${DS}`],
    ['payments__invoice_item', `invoice_id::text IN (SELECT id::text FROM ${S}.payments__invoice WHERE student_id::text IN ${DS})`],
    ['payments__invoice', `student_id::text IN ${DS}`],
    ['payments__receipt', `student_id::text IN ${DS}`],
    ['payments__scholarship', `student_id::text IN ${DS}`],
    ['payments__payment', `student_id::text IN ${DS}`],
    ['teacher_payments__payment', `teacher_id::text IN ${DT}`],
    ['teacher_payments__rate', `teacher_id::text IN ${DT}`],
    ['teacher_payments__fee_configuration', `name LIKE ${M}`],
    ['teacher_sessions__session', `teacher_id::text IN ${DT}`],
    ['teacher_sessions__attendance', `teacher_id::text IN ${DT}`],
    ['cash__installment', `plan_id::text IN (SELECT id::text FROM ${S}.cash__installment_plan WHERE label LIKE ${M})`],
    ['cash__installment_plan', `label LIKE ${M}`],
    ['cash__expense', `description LIKE ${M}`],
    ['internships__document', `internship_id::text IN (SELECT id::text FROM ${S}.internships__internship WHERE student_id::text IN ${DS})`],
    ['internships__application', `student_id::text IN ${DS}`],
    ['internships__internship', `student_id::text IN ${DS}`],
    ['internships__offer', `company_id::text IN (SELECT id::text FROM ${S}.internships__company WHERE name LIKE ${M})`],
    ['internships__company', `name LIKE ${M}`],
    ['iso_competency__student_competency', `student_id::text IN ${DS}`],
    ['iso_competency__course_competency', `competency_id::text IN (SELECT id::text FROM ${S}.iso_competency__competency WHERE code LIKE :'code' || '%')`],
    ['iso_competency__competency', `code LIKE :'code' || '%'`],
    ['iso_competency__audit', `title LIKE ${M}`],
    ['iso_competency__iso_requirement', `title LIKE ${M}`],
    ['materials__material', `course_id::text IN ${DK}`],
    ['documents__document_request', `student_id::text IN ${DS}`],
    ['documents__student_document', `student_id::text IN ${DS}`],
    ['students__student_request', `student_id::text IN ${DS}`],
    ['complaints__complaint', `student_id::text IN ${DS}`],
    ['admissions__applicant', DEMO_EMAIL],
    ['blog__post', `title LIKE ${M}`],
    ['contact__inquiry', DEMO_EMAIL],
    ['planning__seance_exception', `seance_id::text IN (SELECT id::text FROM ${S}.planning__seance WHERE classe_id::text IN ${DC})`],
    ['planning__seance', `classe_id::text IN ${DC}`],
    ['scheduling__timetable_slot', `class_id::text IN ${DC}`],
    ['classes__class_course_teacher', `class_id::text IN ${DC}`],
    ['classes__class_student', `class_id::text IN ${DC} OR student_id::text IN ${DS}`],
    ['parents__student_parent', `student_id::text IN ${DS}`],
    ['parents__parent', DEMO_EMAIL],
    ['students__enrollment', `student_id::text IN ${DS}`],
  ].filter(([t]) => have.has(t));

  const lines = ['BEGIN;'];
  // Persons are shared across a student's yearly rows, so one is removed only
  // when NO non-demo student points at it. Captured before the students go.
  if (have.has('students__person')) lines.push(`CREATE TEMP TABLE _demo_person ON COMMIT DROP AS SELECT DISTINCT person_id FROM ${S}.students__student WHERE ${DEMO_EMAIL} AND person_id IS NOT NULL;`);
  for (const [t, where] of plan) lines.push(`DELETE FROM ${S}.${quoteIdentifier(t)} WHERE ${where};`);
  lines.push(`DELETE FROM ${S}.students__student WHERE ${DEMO_EMAIL};`);
  if (have.has('students__person')) lines.push(`DELETE FROM ${S}.students__person p USING _demo_person d WHERE p.id = d.person_id AND NOT EXISTS (SELECT 1 FROM ${S}.students__student s WHERE s.person_id = p.id);`);
  if (have.has('courses__course_teacher')) lines.push(`DELETE FROM ${S}.courses__course_teacher WHERE course_id::text IN ${DK} OR teacher_id::text IN ${DT};`);
  if (have.has('courses__module_course')) lines.push(`DELETE FROM ${S}.courses__module_course WHERE course_id::text IN ${DK} OR module_id::text IN ${DM};`);
  lines.push(
    `DELETE FROM ${S}.teachers__teacher WHERE ${DEMO_EMAIL};`,
    `DELETE FROM ${S}.classes__cohort WHERE name LIKE ${M};`,
    `DELETE FROM ${S}.classes__class WHERE name LIKE ${M};`,
    `DELETE FROM ${S}.courses__course WHERE code LIKE :'code' || '%';`,
    `DELETE FROM ${S}.modules__module WHERE code LIKE :'code' || '%';`,
    `DELETE FROM ${S}.programs__program WHERE code = :'code' || 'PROG';`,
    // Demo logins. user_tenants cascades from users.
    `DELETE FROM control_plane.users WHERE ${DEMO_EMAIL} AND tenant_id = :'tenant_id';`,
    'COMMIT;',
  );
  return lines.join('\n');
}

async function rollback() {
  const sql = rollbackSql();
  if (!APPLY) { console.log(sql + '\n\nDry run — SQL above uses the script\'s safely supplied psql variables and was NOT executed. Re-run with --rollback --apply.'); return; }
  console.log(psql(sql));
  console.log('Rolled back. Every row keyed on the [DEMO] markers is gone; no real record was touched.');
}

async function main() {
  console.log(`${ROLLBACK ? 'ROLLBACK' : 'SEED'} — tenant=${TENANT} gateway=${GATEWAY_URL} ${APPLY ? '(APPLY)' : '(dry run)'}\n`);
  if (ROLLBACK) await rollback(); else await seed();
  const keys = Object.keys(counts);
  if (keys.length) console.log('\nCreated:\n' + keys.map((k) => `  ${k.padEnd(30)} ${counts[k]}`).join('\n'));
  if (failures.length) console.log(`\n${failures.length} write(s) failed and were skipped:\n` + failures.map((f) => `  - ${f}`).join('\n'));
  if (!APPLY && !ROLLBACK) console.log('\nDry run — nothing written. Re-run with --apply.');
}

main().catch((e) => { console.error('FAILED:', e.message); process.exit(1); });
