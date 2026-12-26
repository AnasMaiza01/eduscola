#!/usr/bin/env node
/**
 * seed-pedagogique.mjs — populate the four empty/thin tabs of the
 * Pédagogiques page (Absences, Planning des cours, Examens/DS, Réclamations)
 * with demonstration data.
 *
 *   node scripts/seed-pedagogique.mjs                  # dry run (default)
 *   node scripts/seed-pedagogique.mjs --apply          # write
 *   node scripts/seed-pedagogique.mjs --rollback       # dry-run the removal
 *   node scripts/seed-pedagogique.mjs --rollback --apply
 *
 * Env: GATEWAY_URL (default http://localhost:4020 — the PROD stack, where the
 * real feedback and the tenant being demoed live), TENANT (default
 * iteam_university), AUTH_SECRET (auto-read from pm2 or .env, like
 * scripts/list-feedback.mjs).
 *
 * WHY THE HTTP API AND NOT SQL
 * ----------------------------
 * Same reasoning as import-iteam-data.mjs and seed-demo-parents.mjs: going
 * through the gateway means plugin validation, cross-module resolution,
 * events and tenant scoping all apply exactly as they do for a real user, so
 * the seeded rows cannot be shaped in a way the app itself would never
 * produce. Writes are paced and back off on 429 (RATE_LIMIT is on).
 *
 * EVERYTHING IS REVERSIBLE
 * ------------------------
 * This writes into a tenant holding REAL students, so exams and complaints
 * carry a `[DEMO]` marker in their free text. Attendance sessions and
 * timetable slots have no usable text field — sessions have no text column at
 * all, and `TimetableSlotInput` has no `description`, so the gateway silently
 * drops one — therefore their ids are recorded in
 * `.ai-fixer/seed-pedagogique-<tenant>.json` and removed by id.
 * DO NOT DELETE THAT FILE if you intend to undo.
 *
 * `--rollback` is SQL rather than HTTP because the attendance and complaints
 * controllers expose no delete endpoint at all (only exams and timetable
 * slots do). Seeding something into a live tenant that the tooling cannot
 * then remove would not be acceptable, so the undo drops to the database.
 *
 * Absence records are the one genuinely sensitive thing here: they are
 * academic records attached to real named students. They are deliberately
 * few, recent, and heavily weighted to "present" (~92%); the rollback deletes
 * the records and their sessions outright, leaving no trace on any student.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, existsSync, mkdirSync, writeFileSync } from 'fs';
import jwt from 'jsonwebtoken';
import { psqlVariableArgs, quoteIdentifier, tenantSchemaFor } from './lib/sql-safety.mjs';

const APPLY = process.argv.includes('--apply');
const ROLLBACK = process.argv.includes('--rollback');
const GATEWAY_URL = process.env.GATEWAY_URL || 'http://localhost:4020';
const TENANT = (process.env.TENANT || 'iteam_university').replace(/-/g, '_'); // people type the hyphen form (iteam-university)
const SCHEMA = tenantSchemaFor(TENANT);
const SCHEMA_SQL = quoteIdentifier(SCHEMA);
const STATE_DIR = '.ai-fixer';
const STATE_FILE = `${STATE_DIR}/seed-pedagogique-${TENANT}.json`;
const MARK = '[DEMO]';
const WRITE_DELAY_MS = Number(process.env.SEED_WRITE_DELAY_MS || 120);

/* The anchors this seed hangs off — all REAL rows already in the tenant, and
 * all in the ACTIVE academic year, because the header's year selector scopes
 * every one of these tabs and defaults to the active year. Seeding a
 * non-active year would write data the page does not show by default. */
const YEAR = '7';                    // 2025/2026, is_active
const CLASSES = ['1132', '1151'];    // the only year-7 cohorts holding students
const COURSES = ['5415', '5416'];
const ROOMS = ['195', '196', '197', '198'];
const TEACHERS = ['405', '406', '407', '408'];

function authSecret() {
  if (process.env.AUTH_SECRET) return process.env.AUTH_SECRET;
  const port = (GATEWAY_URL.match(/:(\d+)/) || [])[1];
  const name = port === '4020' ? 'eduscola2-prod' : port === '4010' ? 'eduscola2-backend' : null;
  if (name) {
    try {
      const list = JSON.parse(execFileSync('pm2', ['jlist'], { stdio: ['ignore', 'pipe', 'ignore'] }).toString());
      const proc = list.find((p) => p.name === name);
      if (proc) {
        const out = execFileSync('pm2', ['env', String(proc.pm_id)], { stdio: ['ignore', 'pipe', 'ignore'] })
          .toString().replace(/\x1b\[[0-9;]*m/g, '');
        const m = out.match(/^AUTH_SECRET:\s*(.+)$/m);
        if (m) return m[1].trim();
      }
    } catch { /* fall through */ }
  }
  if (existsSync('.env')) {
    const m = readFileSync('.env', 'utf8').match(/^AUTH_SECRET=(.*)$/m);
    if (m) return m[1].trim();
  }
  console.error('AUTH_SECRET not found. Set it explicitly.');
  process.exit(1);
}

const SECRET = authSecret();
const token = () => jwt.sign(
  { userId: 'seed-pedagogique', email: `seed@${TENANT}.local`, tenantId: TENANT, role: 'Admin', emailVerified: true },
  SECRET, { algorithm: 'HS256', expiresIn: 900 },
);
let TOKEN = token();

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function call(method, path, body) {
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const res = await fetch(`${GATEWAY_URL}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${TOKEN}`, 'X-Tenant-Code': TENANT },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (res.status === 429) { await sleep(2000 * (attempt + 1)); TOKEN = token(); continue; }
    const text = await res.text();
    if (!res.ok) throw new Error(`${method} ${path} -> ${res.status} ${text.slice(0, 200)}`);
    await sleep(WRITE_DELAY_MS);
    return text ? JSON.parse(text) : null;
  }
  throw new Error(`${method} ${path} -> rate limited after retries`);
}

const readState = () => {
  const s = existsSync(STATE_FILE) ? JSON.parse(readFileSync(STATE_FILE, 'utf8')) : {};
  return { attendanceSessions: s.attendanceSessions ?? [], slots: s.slots ?? [] };
};
function saveState(s) {
  mkdirSync(STATE_DIR, { recursive: true });
  writeFileSync(STATE_FILE, JSON.stringify(s, null, 2));
}

/** Weekday dates going back from today, most recent first. */
function recentWeekdays(n) {
  const out = [];
  const d = new Date();
  while (out.length < n) {
    d.setDate(d.getDate() - 1);
    if (d.getDay() !== 0 && d.getDay() !== 6) out.push(d.toISOString().slice(0, 10));
  }
  return out;
}
function futureWeekdays(n) {
  const out = [];
  const d = new Date();
  while (out.length < n) {
    d.setDate(d.getDate() + 1);
    if (d.getDay() !== 0 && d.getDay() !== 6) out.push(d.toISOString().slice(0, 10));
  }
  return out;
}

const COMPLAINTS = [
  ['facility', 'Vidéoprojecteur hors service en S1-1', "Le vidéoprojecteur de la salle S1-1 ne s'allume plus depuis lundi.", 'open'],
  ['course', 'Support de cours non disponible', 'Les supports du dernier chapitre ne sont pas déposés sur la plateforme.', 'open'],
  ['facility', 'Chauffage insuffisant en salle S2-1', 'La salle est très froide le matin, difficile de suivre le cours.', 'in_progress'],
  ['teacher', 'Créneau de TP déplacé sans préavis', "Le TP de mercredi a été déplacé sans que le groupe soit prévenu.", 'in_progress'],
  ['course', 'Chevauchement de deux examens', 'Deux évaluations sont programmées sur le même créneau.', 'resolved'],
  ['other', 'Accès au laboratoire réseau', "Demande d'accès au laboratoire en dehors des heures de TP.", 'resolved'],
];

async function seed() {
  const state = readState();
  const created = { sessions: 0, slots: 0, exams: 0, complaints: 0 };

  // ---- 1. Absences: recent sessions with a realistic present/absent split ----
  const dates = recentWeekdays(6);
  for (const classId of CLASSES) {
    const roster = await call('GET', `/students?classId=${classId}&academicYearId=${YEAR}`);
    const ids = (roster.students ?? roster).map((s) => String(s.id));
    if (ids.length === 0) continue;
    for (const [i, date] of dates.entries()) {
      if (!APPLY) { created.sessions += 1; continue; }
      const { session } = await call('POST', '/attendance/sessions', {
        classId, date, time: i % 2 === 0 ? '08:30' : '10:30',
        teacherId: TEACHERS[i % TEACHERS.length], academicYearId: YEAR,
      });
      // Mostly present: drop 0–2 students per session, rotating who is absent
      // so no single student accumulates an implausible record.
      const absentCount = i % 3;
      const present = ids.filter((_, idx) => (idx + i) % ids.length >= absentCount);
      await call('POST', `/attendance/sessions/${session.id}/mark`, { presentStudentIds: present });
      state.attendanceSessions.push(String(session.id));
      created.sessions += 1;
    }
  }

  // ---- 2. Planning des cours: a weekly grid ----
  const slots = [];
  for (const [ci, classId] of CLASSES.entries()) {
    for (let day = 1; day <= 4; day += 1) {
      slots.push({
        classId, dayOfWeek: day,
        startTime: day % 2 === 0 ? '08:30' : '10:30',
        endTime: day % 2 === 0 ? '10:00' : '12:00',
        roomId: ROOMS[(ci + day) % ROOMS.length],
        teacherId: TEACHERS[(ci + day) % TEACHERS.length],
        courseId: COURSES[(ci + day) % COURSES.length],
        academicYearId: YEAR,
        description: `${MARK} créneau hebdomadaire`,
      });
    }
  }
  for (const slot of slots) {
    if (!APPLY) { created.slots += 1; continue; }
    try {
      // TimetableSlotInput has NO `description` field — the gateway silently
      // drops it, so a slot cannot carry the [DEMO] marker the other three
      // entities use. Record the id instead, or the rollback cannot find it.
      const res = await call('POST', '/timetable', slot);
      const id = res?.slot?.id;
      if (id) state.slots.push(String(id));
      created.slots += 1;
    } catch (e) { console.log(`   slot skipped (${String(e.message).slice(0, 90)})`); }
  }

  // ---- 3. Examens/DS ----
  const exDates = futureWeekdays(8);
  const exams = [];
  for (const [ci, classId] of CLASSES.entries()) {
    for (let k = 0; k < 3; k += 1) {
      const idx = ci * 3 + k;
      exams.push({
        classId, name: `${MARK} DS ${k + 1} — ${k === 2 ? 'Examen final' : 'Devoir surveillé'}`,
        date: exDates[idx % exDates.length], startTime: '09:00', endTime: '11:00',
        roomId: ROOMS[idx % ROOMS.length], courseId: COURSES[idx % COURSES.length],
        coefficient: k === 2 ? 2 : 1, academicYearId: YEAR, semester: 'S1', examType: k === 2 ? 'exam' : 'ds',
        description: `${MARK} données de démonstration`,
      });
    }
  }
  for (const exam of exams) {
    if (!APPLY) { created.exams += 1; continue; }
    try { await call('POST', '/exams', exam); created.exams += 1; }
    catch (e) { console.log(`   exam skipped (${String(e.message).slice(0, 90)})`); }
  }

  // ---- 4. Réclamations ----
  const roster = await call('GET', `/students?classId=${CLASSES[0]}&academicYearId=${YEAR}`);
  const studentIds = (roster.students ?? roster).map((s) => String(s.id));
  for (const [i, [type, subject, message, status]] of COMPLAINTS.entries()) {
    if (!APPLY) { created.complaints += 1; continue; }
    try {
      const { complaint } = await call('POST', '/complaints', {
        studentId: studentIds[i % studentIds.length],
        type, subject: `${MARK} ${subject}`, message,
        ...(type === 'course' ? { courseId: COURSES[i % COURSES.length] } : {}),
        ...(type === 'teacher' ? { teacherId: TEACHERS[i % TEACHERS.length] } : {}),
      });
      if (status !== 'open') {
        await call('PATCH', `/complaints/${complaint.id}`, {
          status,
          response: status === 'resolved' ? 'Traité par le service scolarité.' : 'Pris en charge, en cours de traitement.',
        });
      }
      created.complaints += 1;
    } catch (e) { console.log(`   complaint skipped (${String(e.message).slice(0, 90)})`); }
  }

  if (APPLY) saveState(state);
  return created;
}

/**
 * The rollback is SQL, not HTTP, and deliberately so: the attendance and
 * complaints controllers expose NO delete endpoint (only exams and timetable
 * slots do), so an API-only undo could not remove the two things that matter
 * most — the fabricated absence records attached to real students, and the
 * complaints attributed to them. Seeding something into a live tenant that
 * the tooling cannot then remove is not acceptable, so the undo drops to the
 * database, keyed on the `[DEMO]` marker plus the session ids recorded at
 * seed time. `attendance__record` is removed explicitly rather than trusting
 * a cascade.
 */
function rollbackSql(sessionIds, slotIds) {
  const variables = { marker: MARK };
  const parameterList = (name, values) => (values.length
    ? values.map((value, i) => {
      const variable = `${name}_${i}`;
      variables[variable] = String(value);
      return `:'${variable}'`;
    }).join(',')
    : 'NULL');
  const sessions = parameterList('session_id', sessionIds);
  const slots = parameterList('slot_id', slotIds);
  return {
    sql: `BEGIN;
DELETE FROM ${SCHEMA_SQL}.attendance__record WHERE session_id IN (SELECT id FROM ${SCHEMA_SQL}.attendance__session WHERE id::text IN (${sessions}));
DELETE FROM ${SCHEMA_SQL}.attendance__session       WHERE id::text IN (${sessions});
-- Slots are removed BY ID, not by marker: TimetableSlotInput has no
-- description field so the gateway drops it, leaving a seeded slot
-- indistinguishable from a real one by content alone.
DELETE FROM ${SCHEMA_SQL}.scheduling__timetable_slot WHERE id::text IN (${slots});
DELETE FROM ${SCHEMA_SQL}.exams__exam               WHERE name LIKE '%' || :'marker' || '%';
DELETE FROM ${SCHEMA_SQL}.complaints__complaint     WHERE subject LIKE '%' || :'marker' || '%';
COMMIT;`,
    variables,
  };
}

function dbUrl() {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  const port = (GATEWAY_URL.match(/:(\d+)/) || [])[1];
  const name = port === '4020' ? 'eduscola2-prod' : 'eduscola2-backend';
  const list = JSON.parse(execFileSync('pm2', ['jlist'], { stdio: ['ignore', 'pipe', 'ignore'] }).toString());
  const proc = list.find((p) => p.name === name);
  const out = execFileSync('pm2', ['env', String(proc.pm_id)], { stdio: ['ignore', 'pipe', 'ignore'] })
    .toString().replace(/\x1b\[[0-9;]*m/g, '');
  return (out.match(/^DATABASE_URL:\s*(.+)$/m) || [])[1].trim();
}

async function rollback() {
  const state = readState();
  const { sql, variables } = rollbackSql(state.attendanceSessions ?? [], state.slots ?? []);
  console.log(sql);
  if (!APPLY) return { note: 'dry run — SQL above not executed' };
  execFileSync('psql', [dbUrl(), ...psqlVariableArgs(variables), '-v', 'ON_ERROR_STOP=1'], {
    input: sql,
    stdio: ['pipe', 'inherit', 'inherit'],
  });
  saveState({ attendanceSessions: [], slots: [] });
  return { note: 'rolled back' };
}

async function main() {
  console.log(`${ROLLBACK ? 'ROLLBACK' : 'SEED'} — tenant=${TENANT} gateway=${GATEWAY_URL} ${APPLY ? '(APPLY)' : '(dry run)'}\n`);
  const counts = ROLLBACK ? await rollback() : await seed();
  console.log('\n' + Object.entries(counts).map(([k, v]) => `  ${k}: ${v}`).join('\n'));
  if (!APPLY) console.log('\nDry run — nothing written. Re-run with --apply.');
}

main().catch((e) => { console.error('FAILED:', e.message); process.exit(1); });
