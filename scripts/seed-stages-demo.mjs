#!/usr/bin/env node
/**
 * seed-stages-demo.mjs — the people and dossiers to click through the Stages & PFE
 * module on the DEV `acme` school (Phase 1 of the "Stages & PFE" spec).
 *
 *   AUTH_SECRET=… DEMO_PASSWORD=… node scripts/seed-stages-demo.mjs                  # dry run
 *   AUTH_SECRET=… DEMO_PASSWORD=… node scripts/seed-stages-demo.mjs --apply          # write
 *   AUTH_SECRET=… node scripts/seed-stages-demo.mjs --rollback [--apply]             # remove it all
 *
 * Env (no credential has a default): AUTH_SECRET (mints a short-lived Admin token
 * for acme, like the other data scripts), DEMO_PASSWORD (the password of every
 * login it creates; ≥ the platform's password policy), GATEWAY_URL (default the
 * DEV gateway http://localhost:4010 — the script refuses the prod port 4020).
 *
 * WHAT IT CREATES (idempotent: found by e-mail, never duplicated)
 *   people   2 supervising teachers, 1 jury teacher, 3 students (with a speciality,
 *            which the PFE form copies automatically), 1 company supervisor
 *   logins   one per person + one "Stages admin" (Admin role), all with DEMO_PASSWORD
 *   dossiers Amine — PFE, draft (start of the journey: documents)
 *            Sarra — PFE, draft, her company supervisor = the seeded one
 *            Yassine — mandatory (normal) internship, draft
 * Later phases extend it to a full lifecycle (supervision, journal, defenses, PV).
 *
 * SAFETY
 *   - acme ONLY (the shared e2e tenant, chosen 2026-11-18). Never a real school.
 *   - Every row is marked: names start with `[STAGES]`, e-mails end with
 *     `@stages-demo.example` (RFC 2606 — undeliverable). The rollback keys on
 *     exactly those markers, so it needs no state file and survives a crash.
 *   - e2e suites reset parts of acme; just re-run --apply afterwards.
 *   - Paced writes + 429 back-off (the gateway allows ~100 requests/min).
 */
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(ROOT, 'package.json'));
const jwt = require('jsonwebtoken');

const TENANT = 'acme';
const args = process.argv.slice(2);
const APPLY = args.includes('--apply');
const ROLLBACK = args.includes('--rollback');
const GATEWAY = process.env.GATEWAY_URL || 'http://localhost:4010';
const AUTH_SECRET = process.env.AUTH_SECRET;
const DEMO_PASSWORD = process.env.DEMO_PASSWORD;

const fail = (msg) => {
  console.error(msg);
  process.exit(1);
};
if (process.env.TENANT && process.env.TENANT !== TENANT) fail(`this seed only ever writes to "${TENANT}" — refusing TENANT=${process.env.TENANT}`);
if (/:4020\b/.test(GATEWAY)) fail('refusing the PROD gateway (port 4020): this seed is for the dev stack only');
if (!AUTH_SECRET) fail('set AUTH_SECRET (no default)');
if (!ROLLBACK && !DEMO_PASSWORD) fail('set DEMO_PASSWORD (no default) — the password of every demo login');

const MARK = '[STAGES]';
const DOMAIN = 'stages-demo.example';
const mail = (local) => `${local}@${DOMAIN}`;
const isDemoEmail = (e) => String(e ?? '').toLowerCase().endsWith(`@${DOMAIN}`);

const TEACHERS = [
  { key: 'benali', name: `${MARK} Pr. Karim Benali`, email: mail('karim.benali'), specialization: 'Génie logiciel' },
  { key: 'mansour', name: `${MARK} Dr. Leila Mansour`, email: mail('leila.mansour'), specialization: 'Réseaux et sécurité' },
  { key: 'trabelsi', name: `${MARK} Pr. Nabil Trabelsi`, email: mail('nabil.trabelsi'), specialization: 'Systèmes d’information', jury: true },
];
const STUDENTS = [
  { key: 'amine', firstName: 'Amine', lastName: 'Ben Salah', email: mail('amine.bensalah'), specialization: 'Génie logiciel' },
  { key: 'sarra', firstName: 'Sarra', lastName: 'Gharbi', email: mail('sarra.gharbi'), specialization: 'Réseaux et sécurité' },
  { key: 'yassine', firstName: 'Yassine', lastName: 'Jaziri', email: mail('yassine.jaziri'), specialization: 'Génie logiciel' },
];
const COMPANY = { name: 'Ines Haddad', email: mail('ines.haddad'), company: 'Vermeg' };
const ADMIN = { name: `${MARK} Administration des stages`, email: mail('admin') };

/* ------------------------------------------------------------------ http */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let token = null;
let tokenAt = 0;
const mint = () =>
  jwt.sign({ userId: 'seed-stages-demo', email: `seed-stages@${TENANT}.local`, tenantId: TENANT, role: 'Admin', emailVerified: true }, AUTH_SECRET, {
    algorithm: 'HS256',
    expiresIn: 900,
  });

/** A short-lived token AS one seeded student: their drafts are declared by them, as in real life. */
const mintStudent = (email) =>
  jwt.sign({ userId: `seed-stages-demo-${email}`, email, tenantId: TENANT, role: 'Student', emailVerified: true }, AUTH_SECRET, {
    algorithm: 'HS256',
    expiresIn: 300,
  });

async function call(method, url, body, attempt = 0, asToken = null) {
  if (!token || Date.now() - tokenAt > 600_000) {
    token = mint();
    tokenAt = Date.now();
  }
  const res = await fetch(`${GATEWAY}${url}`, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Tenant-Code': TENANT, Authorization: `Bearer ${asToken ?? token}` },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (res.status === 429 && attempt < 6) {
    const wait = Number(res.headers.get('retry-after')) * 1000 || 5000 * 2 ** attempt;
    process.stdout.write(`[429 ${Math.round(wait / 1000)}s] `);
    await sleep(wait);
    return call(method, url, body, attempt + 1, asToken);
  }
  const text = await res.text();
  let parsed = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    /* non-JSON */
  }
  if (!res.ok) {
    const m = parsed?.message ?? text.slice(0, 200);
    throw new Error(`${method} ${url} → ${res.status}: ${Array.isArray(m) ? m.join('; ') : m}`);
  }
  if (method !== 'GET') await sleep(400);
  return parsed;
}

const log = (verb, what) => console.log(`   ${APPLY ? verb : `would ${verb}`} ${what}`);

/* ----------------------------------------------------------------- dates */
const iso = (d) => d.toISOString().slice(0, 10);
const addDays = (d, n) => new Date(d.getTime() + n * 86_400_000);
const addMonths = (d, n) => {
  const x = new Date(d);
  x.setUTCMonth(x.getUTCMonth() + n);
  return x;
};
const today = new Date(`${iso(new Date())}T00:00:00Z`);

/* ------------------------------------------------------------------ seed */
async function seed() {
  const roles = (await call('GET', '/roles')).roles ?? [];
  const roleByName = (n) => roles.find((r) => String(r.name).toLowerCase() === n.toLowerCase());
  for (const needed of ['Admin', 'Teacher', 'Student']) if (!roleByName(needed)) fail(`acme has no "${needed}" role — cannot seed`);

  // The company supervisor's role name is FIXED: ScopeService keys on it (CLAUDE.md).
  let companyRole = roleByName('Company supervisor');
  if (!companyRole) {
    log('create', 'role "Company supervisor" (view+write internships, as the platform creates it on demand)');
    if (APPLY) companyRole = (await call('POST', '/roles', { name: 'Company supervisor', permissions: { view: ['internships'], write: ['internships'] } })).role;
  }

  // People — teachers and students are matched by e-mail (ScopeService resolves a login to its record that way).
  const teachersNow = (await call('GET', '/teachers')).teachers ?? [];
  const teacherIds = {};
  for (const t of TEACHERS) {
    const found = teachersNow.find((x) => String(x.email).toLowerCase() === t.email);
    if (found) teacherIds[t.key] = String(found.id);
    else {
      log('create', `teacher ${t.name}${t.jury ? ' (jury)' : ''}`);
      if (APPLY) teacherIds[t.key] = String((await call('POST', '/teachers', { name: t.name, email: t.email, specialization: t.specialization })).teacher.id);
    }
  }
  const studentsNow = (await call('GET', '/students')).students ?? [];
  const studentIds = {};
  for (const s of STUDENTS) {
    const found = studentsNow.find((x) => String(x.email).toLowerCase() === s.email);
    if (found) studentIds[s.key] = String(found.id);
    else {
      log('create', `student ${MARK} ${s.firstName} ${s.lastName} — ${s.specialization}`);
      if (APPLY) {
        studentIds[s.key] = String(
          (await call('POST', '/students', {
            name: `${MARK} ${s.firstName} ${s.lastName}`, email: s.email, firstName: s.firstName, lastName: s.lastName, specialization: s.specialization,
          })).student.id,
        );
      }
    }
  }

  // Logins — one per person, plus the module's admin.
  const usersNow = (await call('GET', '/users')).users ?? [];
  const logins = [
    { email: ADMIN.email, name: ADMIN.name, role: 'Admin' },
    ...TEACHERS.map((t) => ({ email: t.email, name: t.name, role: 'Teacher' })),
    ...STUDENTS.map((s) => ({ email: s.email, name: `${MARK} ${s.firstName} ${s.lastName}`, role: 'Student' })),
    { email: COMPANY.email, name: `${MARK} ${COMPANY.name}`, role: 'Company supervisor' },
  ];
  const notes = [];
  for (const l of logins) {
    if (usersNow.some((u) => String(u.email).toLowerCase() === l.email)) continue;
    const role = l.role === 'Company supervisor' ? companyRole : roleByName(l.role);
    log('create', `login ${l.email} (${l.role})`);
    if (!APPLY) continue;
    if (!role) fail(`role ${l.role} missing`);
    const r = await call('POST', '/users', { email: l.email, password: DEMO_PASSWORD, roleId: role.id, fullName: l.name });
    if (r?.verificationSent) notes.push(`${l.email}: the platform requires e-mail verification for new Admin accounts — use your usual acme admin, or verify it`);
  }

  // Dossiers — matched by student + subject.
  const types = (await call('GET', '/internships/types')).types ?? [];
  const pfeType = types.find((t) => t.code === 'pfe' && t.isActive);
  const normalType = types.find((t) => t.code === 'obligatoire' && t.isActive) ?? types.find((t) => (t.nature ?? 'mandatory') === 'mandatory' && !t.pfeWorkflow && t.isActive);
  if (!pfeType) fail('acme has no active "pfe" internship type — is the internships plugin enabled there?');
  if (!normalType) fail('acme has no active mandatory (normal) internship type');
  const dossiers = [
    {
      student: 'amine', type: pfeType, company: 'Sopra HR Software', subject: `${MARK} Plateforme de recrutement assistée par l’IA`,
      start: addDays(today, -21), months: 5,
    },
    {
      student: 'sarra', type: pfeType, company: COMPANY.company, subject: `${MARK} Supervision de la sécurité d’un SI bancaire`,
      start: addDays(today, -45), months: 5, supervisor: COMPANY,
    },
    {
      student: 'yassine', type: normalType, company: 'Telnet', subject: `${MARK} Stage d’été — tests automatisés`,
      start: addDays(today, -7), months: 4, // the school's default period is 4-6 months, for every type
    },
  ];
  const existing = (await call('GET', '/internships')).internships ?? [];
  for (const d of dossiers) {
    const studentId = studentIds[d.student];
    const hit = existing.find((i) => String(i.studentId ?? i.student_id) === String(studentId) && String(i.subject) === d.subject);
    if (hit) continue;
    const startDate = iso(d.start);
    const endDate = iso(addDays(addMonths(d.start, d.months), -1));
    log('create', `dossier « ${d.subject} » (${d.type.label}, ${startDate} → ${endDate})`);
    if (!APPLY) continue;
    // Declared BY the student, so it stays a draft in their hands: an office-created file goes
    // straight into validation (QA L6). The date rules apply when the student submits it.
    const email = STUDENTS.find((x) => x.key === d.student).email;
    await call('POST', '/internships/declare', {
      typeId: d.type.id, company: d.company, subject: d.subject, startDate, endDate,
      ...(d.supervisor ? { professionalSupervisorName: d.supervisor.name, professionalSupervisorEmail: d.supervisor.email } : {}),
    }, 0, mintStudent(email));
  }
  return notes;
}

/* -------------------------------------------------------------- rollback */
async function rollback() {
  const students = ((await call('GET', '/students')).students ?? []).filter((s) => isDemoEmail(s.email));
  const studentIdSet = new Set(students.map((s) => String(s.id)));
  const internships = ((await call('GET', '/internships')).internships ?? []).filter((i) => studentIdSet.has(String(i.studentId ?? i.student_id)));
  for (const i of internships) {
    log('delete', `dossier #${i.id} « ${i.subject} »`);
    if (APPLY) await call('DELETE', `/internships/${i.id}`);
  }
  for (const u of ((await call('GET', '/users')).users ?? []).filter((x) => isDemoEmail(x.email))) {
    log('remove', `login ${u.email} from acme`);
    if (APPLY) await call('DELETE', `/users/${u.id}/membership`);
  }
  for (const s of students) {
    log('delete', `student ${s.name}`);
    if (APPLY) await call('DELETE', `/students/${s.id}`);
  }
  for (const t of ((await call('GET', '/teachers')).teachers ?? []).filter((x) => isDemoEmail(x.email))) {
    log('delete', `teacher ${t.name}`);
    if (APPLY) await call('DELETE', `/teachers/${t.id}`);
  }
  return ['the "Company supervisor" role is left in place (the platform uses it for every company account)'];
}

console.log(`\n  Stages & PFE demo — tenant ${TENANT} @ ${GATEWAY} — ${ROLLBACK ? 'ROLLBACK' : 'SEED'} ${APPLY ? '(writing)' : '(dry run)'}\n`);
const notes = await (ROLLBACK ? rollback() : seed());
for (const n of notes) console.log(`   note: ${n}`);
if (!APPLY) console.log('\n  dry run — re-run with --apply to write');
else if (!ROLLBACK) {
  console.log('\n  Logins (password = DEMO_PASSWORD):');
  console.log(`   admin        ${ADMIN.email}`);
  for (const t of TEACHERS) console.log(`   ${t.jury ? 'jury   ' : 'teacher'}      ${t.email}`);
  for (const s of STUDENTS) console.log(`   student      ${s.email}`);
  console.log(`   company      ${COMPANY.email}`);
}
