#!/usr/bin/env node
/**
 * Demo timetables: give EVERY class a weekly schedule of séances (feedback #419,
 * "make all the classes have timetables (demo time tables)").
 *
 *   node scripts/seed-demo-timetables.mjs                 # dry run: what would be created
 *   node scripts/seed-demo-timetables.mjs --apply         # create them
 *   node scripts/seed-demo-timetables.mjs --rollback      # dry run of the removal
 *   node scripts/seed-demo-timetables.mjs --rollback --apply
 *
 * Options: --year <id> (only that academic year), --per-class <n> (default 8).
 * Env: GATEWAY_URL (default http://localhost:4010, the DEV stack), TENANT
 * (default iteam_university), AUTH_SECRET (read from the env, else .env),
 * SEED_WRITE_DELAY_MS (default 150).
 *
 * How it stays safe and repeatable:
 *  - It drives the HTTP API (POST /planning/seances), so the planning plugin's
 *    existence checks and conflict refusal apply. It NEVER sends `force`: a
 *    teacher/room/class clash is a 409, and the script tries the next free slot.
 *  - Every séance it creates carries MARK in `notes`, and --rollback deletes
 *    exactly those (by marker, no state file needed). Real séances are never
 *    touched.
 *  - Idempotent: a (class, year) that already has ANY séance is skipped, so a
 *    re-run creates nothing and a class someone planned by hand is left alone.
 *  - Subjects come, in order, from the class's own affectations (Pédagogiques
 *    → Affectation: matière + enseignant), then courses linked to its
 *    programme, then the general catalogue. Teachers come from the affectation,
 *    else the course's teacher, else round-robin over teachers on file for
 *    the year.
 *  - Refuses the PROD gateway (:4020) unless ALLOW_PROD=1: these are fake
 *    schedules on REAL classes, which is a product decision there, not a
 *    default.
 */
import { existsSync, readFileSync } from 'fs';
import jwt from 'jsonwebtoken';

const argv = process.argv.slice(2);
const APPLY = argv.includes('--apply');
const ROLLBACK = argv.includes('--rollback');
const opt = (name) => {
  const i = argv.indexOf(name);
  if (i >= 0) return argv[i + 1];
  const eq = argv.find((a) => a.startsWith(`${name}=`));
  return eq ? eq.slice(name.length + 1) : undefined;
};
const ONLY_YEAR = opt('--year');
const PER_CLASS = Math.max(1, Math.min(15, Number(opt('--per-class') || 8)));

const GATEWAY_URL = process.env.GATEWAY_URL || 'http://localhost:4010';
const TENANT = (process.env.TENANT || 'iteam_university').replace(/-/g, '_'); // people type the hyphen form (iteam-university)
const WRITE_DELAY_MS = Number(process.env.SEED_WRITE_DELAY_MS || 150);
const MARK = '[DEMO] Emploi du temps de démonstration';

if (/:4020\b/.test(GATEWAY_URL) && process.env.ALLOW_PROD !== '1') {
  console.error('Refusing the PROD gateway (:4020). Set ALLOW_PROD=1 if fake timetables on real classes are really wanted there.');
  process.exit(1);
}

function secret() {
  if (process.env.AUTH_SECRET) return process.env.AUTH_SECRET;
  if (existsSync('.env')) {
    const m = readFileSync('.env', 'utf8').match(/^AUTH_SECRET=(.*)$/m);
    if (m) return m[1].trim().replace(/^"|"$/g, '');
  }
  console.error('AUTH_SECRET not found. Set it explicitly.');
  process.exit(1);
}
const SECRET = secret();
const mint = () => jwt.sign(
  { userId: 'seed-demo-timetables', email: `seed@${TENANT}.local`, tenantId: TENANT, role: 'Admin', emailVerified: true },
  SECRET, { algorithm: 'HS256', expiresIn: 900 },
);
let TOKEN = mint();
let tokenAt = Date.now();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Returns { status, body }; retries 429s; throws only on transport errors. */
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
    if (method !== 'GET') await sleep(WRITE_DELAY_MS);
    let parsed = null;
    try { parsed = text ? JSON.parse(text) : null; } catch { parsed = text; }
    return { status: res.status, body: parsed };
  }
  throw new Error(`${method} ${path} -> still rate limited after retries`);
}
async function get(path) {
  const r = await call('GET', path);
  if (r.status >= 400) throw new Error(`GET ${path} -> ${r.status} ${JSON.stringify(r.body).slice(0, 200)}`);
  return r.body;
}

// Monday..Friday × three 1h30 blocks = 15 possible slots a week.
const BLOCKS = [['08:30', '10:00'], ['10:15', '11:45'], ['13:30', '15:00']];
const SLOTS = [];
for (let day = 1; day <= 5; day += 1) for (const [s, e] of BLOCKS) SLOTS.push({ day, start: s, end: e });
const slotKey = (yearId, slot) => `${yearId}|${slot.day}|${slot.start}`;
const toHHMM = (t) => String(t ?? '').slice(0, 5);

async function rollback(years) {
  let found = 0;
  let deleted = 0;
  for (const y of years) {
    const { seances } = await get(`/planning/seances?academicYearId=${encodeURIComponent(y.id)}`);
    const mine = (seances ?? []).filter((s) => (s.notes ?? '').startsWith(MARK));
    found += mine.length;
    console.log(`  ${y.name}: ${mine.length} demo séance(s)`);
    if (!APPLY) continue;
    for (const s of mine) {
      const r = await call('DELETE', `/planning/seances/${s.id}`);
      if (r.status < 300) deleted += 1;
      else console.warn(`    ! could not delete ${s.id}: ${r.status}`);
    }
  }
  console.log(APPLY ? `\nDeleted ${deleted}/${found} demo séances.` : `\nDry run: ${found} demo séances would be deleted. Re-run with --apply.`);
}

async function main() {
  console.log(`${ROLLBACK ? 'ROLLBACK' : 'SEED'} demo timetables — ${GATEWAY_URL} tenant=${TENANT} ${APPLY ? '(APPLY)' : '(dry run)'}`);
  const { years: allYears } = await get('/academic-years');
  const years = (allYears ?? []).filter((y) => !ONLY_YEAR || String(y.id) === String(ONLY_YEAR)).map((y) => ({ id: String(y.id), name: y.name }));
  if (!years.length) { console.log('No academic year found.'); return; }
  if (ROLLBACK) { await rollback(years); return; }

  const [{ assignments = [] }, coursesBody, roomsBody, modulesBody] = await Promise.all([
    get('/classes/course-teachers'),
    get('/courses'),
    get('/rooms'),
    get('/modules'),
  ]);
  const courses = coursesBody.courses ?? coursesBody ?? [];
  const rooms = (roomsBody.rooms ?? roomsBody ?? []).filter((r) => r.isActive !== false);
  const moduleProgram = new Map((modulesBody.modules ?? modulesBody ?? []).map((m) => [String(m.id), String(m.programId)]));
  const courseById = new Map(courses.map((c) => [String(c.id), c]));
  // Catalogue fallback: one course per distinct name, stable order.
  const seenNames = new Set();
  const catalogue = courses
    .filter((c) => { const k = (c.name ?? '').trim().toLowerCase(); if (!k || seenNames.has(k)) return false; seenNames.add(k); return true; })
    .sort((a, b) => Number(a.id) - Number(b.id));
  const byProgram = new Map();
  for (const c of courses) {
    const pid = c.program_id ? String(c.program_id) : c.module_id ? moduleProgram.get(String(c.module_id)) : null;
    if (!pid) continue;
    if (!byProgram.has(pid)) byProgram.set(pid, []);
    byProgram.get(pid).push(c);
  }
  const affByClass = new Map();
  for (const a of assignments) {
    const k = String(a.classId);
    if (!affByClass.has(k)) affByClass.set(k, []);
    affByClass.get(k).push(a);
  }
  if (!catalogue.length) { console.error('No course exists — nothing to schedule.'); process.exit(1); }

  let created = 0;
  let skipped = 0;
  let classesDone = 0;
  let conflicts = 0;
  let classCursor = 0;
  for (const y of years) {
    const { classes = [] } = await get(`/classes?academicYearId=${encodeURIComponent(y.id)}`);
    if (!classes.length) continue;
    const teachersBody = await get(`/teachers?academicYearId=${encodeURIComponent(y.id)}`);
    const teachers = teachersBody.teachers ?? teachersBody ?? [];
    const { seances: existing = [] } = await get(`/planning/seances?academicYearId=${encodeURIComponent(y.id)}`);
    // Busy maps from what already exists, so the plan avoids clashes up front
    // (the server re-checks every write anyway).
    const busyTeacher = new Set();
    const busyRoom = new Set();
    const classHas = new Set();
    for (const s of existing) {
      const slot = { day: s.dayOfWeek, start: toHHMM(s.startTime) };
      busyTeacher.add(`${slotKey(y.id, slot)}|${s.professeurId}`);
      if (s.salleId) busyRoom.add(`${slotKey(y.id, slot)}|${s.salleId}`);
      classHas.add(String(s.classeId));
    }
    console.log(`\n${y.name}: ${classes.length} classes, ${teachers.length} teachers on file, ${existing.length} séances already`);
    let teacherCursor = 0;

    for (const klass of classes) {
      const cid = String(klass.id);
      classCursor += 1;
      if (classHas.has(cid)) { skipped += 1; continue; }

      // Subject list: affectations → programme courses → catalogue.
      const subjects = [];
      const used = new Set();
      const push = (courseId, teacherId) => {
        const k = String(courseId);
        if (used.has(k) || !courseById.has(k)) return;
        used.add(k);
        subjects.push({ courseId: k, teacherId: teacherId ? String(teacherId) : null });
      };
      for (const a of affByClass.get(cid) ?? []) push(a.courseId, a.teacherId);
      for (const c of byProgram.get(String(klass.program_id ?? '')) ?? []) if (subjects.length < 6) push(c.id, c.teacher_id);
      for (let i = 0; subjects.length < 6 && i < catalogue.length; i += 1) {
        const c = catalogue[(classCursor * 7 + i * 13) % catalogue.length];
        push(c.id, c.teacher_id);
      }

      // Spread classes over the week: each class starts at a different slot.
      const order = SLOTS.map((_, i) => SLOTS[(i * 4 + classCursor) % SLOTS.length]);
      let placed = 0;
      let subjectIdx = 0;
      for (const slot of order) {
        if (placed >= PER_CLASS) break;
        const subject = subjects[subjectIdx % subjects.length];
        const sk = slotKey(y.id, slot);
        let teacherId = subject.teacherId && !busyTeacher.has(`${sk}|${subject.teacherId}`) ? subject.teacherId : null;
        for (let i = 0; !teacherId && i < teachers.length; i += 1) {
          const t = String(teachers[(teacherCursor + i) % teachers.length].id);
          if (!busyTeacher.has(`${sk}|${t}`)) { teacherId = t; teacherCursor = (teacherCursor + i + 1) % teachers.length; }
        }
        if (!teacherId) continue;
        const room = rooms.find((r) => !busyRoom.has(`${sk}|${r.id}`));
        const body = {
          matiereId: subject.courseId,
          professeurId: teacherId,
          classeId: cid,
          academicYearId: y.id,
          salleId: room ? String(room.id) : null,
          dayOfWeek: slot.day,
          startTime: slot.start,
          endTime: slot.end,
          weekParity: 'all',
          notes: MARK,
        };
        if (APPLY) {
          const r = await call('POST', '/planning/seances', body);
          if (r.status === 409) { conflicts += 1; continue; }
          if (r.status >= 400) { console.warn(`    ! ${klass.name}: ${r.status} ${JSON.stringify(r.body).slice(0, 160)}`); continue; }
        }
        busyTeacher.add(`${sk}|${teacherId}`);
        if (room) busyRoom.add(`${sk}|${room.id}`);
        placed += 1;
        subjectIdx += 1;
        created += 1;
      }
      classesDone += 1;
      console.log(`  ${klass.name}: ${placed} séance(s)`);
    }
  }
  console.log(`\n${APPLY ? 'Created' : 'Would create'} ${created} séances for ${classesDone} classes; ${skipped} class-year(s) skipped (already planned)${APPLY ? `; ${conflicts} slot(s) refused as conflicts and re-placed` : ''}.`);
  if (!APPLY) console.log('Dry run — re-run with --apply to write.');
}

main().catch((e) => { console.error(e); process.exit(1); });
