#!/usr/bin/env node
/* eslint-disable no-console */
/**
 * import-iteam-pv-retakes.mjs — record the retake marks a « Session de Rattrapage » PV shows, as
 * 'rattrapage' marks in Saisie des notes: one per student and retaken subject.
 *
 *   node scripts/import-iteam-pv-retakes.mjs --file <retakes.json>            # DRY RUN
 *   node scripts/import-iteam-pv-retakes.mjs --file <retakes.json> --apply
 *
 * Env: GATEWAY_URL (default http://localhost:4010 — the DEV stack; point at 4020 for prod),
 * AUTH_SECRET (mints a short-lived Admin token like the other iTeam scripts — no default).
 * Refuses any tenant but iteam_university.
 *
 * A retake PV repeats every subject's mark, with the retaken ones replaced; the data file (kept
 * OUT of the repo — names and identity numbers) holds only the subjects whose mark differs from
 * the main-session PV:
 *   { academicYear: "2025/2026",
 *     classes: [{ classId, className, students: [{ name, idNumber,
 *       retakes: [{ courseId, semester: "S1" | "S2", principale, value }] }] }] }
 *
 * The subject's 'final' (PV) mark is its main-session average and the retake mark its average after
 * the retake — the better one is the final average (contracts `computeGradeAverages`). The first PV
 * import had stored the retake PV's value as the PV mark, so a PV mark that differs from the file's
 * `principale` is set back to it.
 *
 * Safety: the year is looked up by NAME, each class must belong to it and carry the expected name;
 * a student is matched by CIN or passport among that year's records AND must be on the class
 * roster; the subject must already hold the student's PV mark. Anyone else is reported and left out.
 * Idempotent: an existing retake mark with the same value is skipped, a different one is PATCHed.
 */
import { createRequire } from 'node:module';
import fs from 'node:fs';

const require = createRequire(import.meta.url);
const jwt = require('jsonwebtoken');

const GATEWAY = (process.env.GATEWAY_URL ?? 'http://localhost:4010').replace(/\/$/, '');
const TENANT = (process.env.TENANT ?? 'iteam_university').replace(/-/g, '_');
const APPLY = process.argv.includes('--apply');
const FILE = process.argv[process.argv.indexOf('--file') + 1];
const SECRET = process.env.AUTH_SECRET;
if (TENANT !== 'iteam_university') {
  console.error(`refusing tenant ${TENANT} — iTeam PVs belong to iteam_university only`);
  process.exit(2);
}
if (!SECRET) {
  console.error('set AUTH_SECRET — no default');
  process.exit(2);
}
if (!process.argv.includes('--file') || !FILE) {
  console.error('usage: --file <retakes.json> [--apply]');
  process.exit(2);
}
const token = jwt.sign(
  { userId: 'pv-import-cli', email: `pv-import@${TENANT}.local`, tenantId: TENANT, role: 'Admin' },
  SECRET, { algorithm: 'HS256', expiresIn: 900 },
);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const WRITE_DELAY_MS = Number(process.env.IMPORT_WRITE_DELAY_MS ?? 120);
const fold = (s) => String(s ?? '').trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ');
const normId = (s) => String(s ?? '').replace(/\s+/g, '').toUpperCase();

async function api(method, path, body) {
  for (let attempt = 0; attempt < 6; attempt++) {
    const r = await fetch(`${GATEWAY}${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, 'X-Tenant-Code': TENANT, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (r.status === 429) {
      const wait = Number(r.headers.get('retry-after')) * 1000 || 5000 * 2 ** attempt;
      process.stdout.write(`[429, waiting ${Math.round(wait / 1000)}s] `);
      await sleep(wait);
      continue;
    }
    const text = await r.text();
    let parsed = null;
    try { parsed = text ? JSON.parse(text) : null; } catch { /* non-JSON error body */ }
    if (!r.ok) throw new Error(`${method} ${path} → ${r.status}: ${parsed?.message ?? text.slice(0, 200)}`);
    return parsed;
  }
  throw new Error(`${method} ${path} → still rate-limited`);
}

const data = JSON.parse(fs.readFileSync(FILE, 'utf8'));
console.log(`${APPLY ? 'APPLY' : 'DRY RUN'} · ${GATEWAY} · ${TENANT} · ${data.academicYear}`);

const years = (await api('GET', '/academic-years')).years ?? [];
const year = years.find((y) => fold(y.name) === fold(data.academicYear));
if (!year) throw new Error(`academic year ${data.academicYear} not found`);
const exported = (await api('GET', `/students/export?academicYearId=${year.id}`)).students ?? [];
const byIdNumber = new Map();
for (const s of exported) {
  for (const k of new Set([normId(s.cin), normId(s.passport)])) {
    if (k) byIdNumber.set(k, [...(byIdNumber.get(k) ?? []), s]);
  }
}

// Plan every class before writing anything: a class that does not check out stops the whole run.
const plans = [];
let leftOut = 0;
for (const c of data.classes) {
  const klass = (await api('GET', `/classes/${c.classId}`)).class;
  const classYear = klass?.academic_year_id ?? klass?.academicYearId ?? null;
  if (!klass || fold(klass.name) !== fold(c.className)) throw new Error(`class ${c.classId} is "${klass?.name}", expected "${c.className}"`);
  if (classYear !== null && String(classYear) !== String(year.id)) throw new Error(`class ${c.classId} is in year ${classYear}, not ${data.academicYear} (${year.id})`);
  const roster = new Set(((await api('GET', `/classes/${klass.id}/students`)).students ?? []).map((s) => String(s.id)));
  const existing = ((await api('GET', `/grades/class/${klass.id}?academicYearId=${year.id}`)).grades ?? []);
  const key = (sid, cid) => `${sid}:${cid}`;
  const pvMarks = new Map();
  const retakes = new Map();
  for (const g of existing) {
    const k = key(String(g.student_id), String(g.course_id ?? ''));
    if (g.category === 'final') pvMarks.set(k, g);
    if (g.category === 'rattrapage') retakes.set(k, [...(retakes.get(k) ?? []), g]);
  }
  const plan = { klass, create: new Map(), update: [], pvFix: [], same: 0 };
  console.log(`\n${klass.name} (class ${klass.id})`);
  for (const st of c.students) {
    const onRoster = (byIdNumber.get(normId(st.idNumber)) ?? []).filter((s) => roster.has(String(s.id)));
    if (onRoster.length !== 1) {
      console.log(`  ✗ ${st.name} (${st.idNumber}): ${onRoster.length} record(s) on the class roster — left out`);
      leftOut++;
      continue;
    }
    const studentId = String(onRoster[0].id);
    console.log(`  ✓ ${st.name} → student ${studentId}: ${st.retakes.map((r) => `${r.courseId} ${r.principale}→${r.value}`).join(', ')}`);
    for (const r of st.retakes) {
      const k = key(studentId, r.courseId);
      const pvMark = pvMarks.get(k);
      if (!pvMark) {
        console.log(`    ✗ subject ${r.courseId}: no PV mark for this student — left out`);
        leftOut++;
        continue;
      }
      if (Number(pvMark.value) !== r.principale) {
        // Only the value the first import wrote is replaced: any other figure was entered by someone.
        if (Number(pvMark.value) !== r.value) {
          console.log(`    ✗ subject ${r.courseId}: PV mark is ${Number(pvMark.value)}, neither ${r.principale} nor ${r.value} — left out`);
          leftOut++;
          continue;
        }
        plan.pvFix.push({ id: pvMark.id, value: r.principale });
      }
      const [have, ...dupes] = retakes.get(k) ?? [];
      if (dupes.length) console.log(`    ! subject ${r.courseId}: ${dupes.length + 1} retake marks already — updating the first`);
      if (!have) {
        const slot = `${r.courseId}:${r.semester}`;
        plan.create.set(slot, [...(plan.create.get(slot) ?? []), { studentId, value: r.value }]);
      } else if (Number(have.value) === r.value) {
        plan.same++;
      } else {
        plan.update.push({ id: have.id, value: r.value });
        console.log(`    ~ subject ${r.courseId}: retake mark ${Number(have.value)} → ${r.value}`);
      }
    }
  }
  plans.push(plan);
}

const count = (p) => [...p.create.values()].reduce((a, l) => a + l.length, 0);
console.log(`\n${plans.reduce((a, p) => a + count(p), 0)} retake marks to create · ${plans.reduce((a, p) => a + p.update.length, 0)} to update · ${plans.reduce((a, p) => a + p.same, 0)} unchanged · ${plans.reduce((a, p) => a + p.pvFix.length, 0)} PV marks to set back to the main session · ${leftOut} left out`);

if (!APPLY) {
  console.log('\nDRY RUN — nothing written. Re-run with --apply.');
  process.exit(0);
}

let created = 0;
let updated = 0;
let pvFixed = 0;
for (const plan of plans) {
  for (const [slot, grades] of plan.create) {
    const [courseId, semester] = slot.split(':');
    const res = await api('POST', '/grades/bulk', {
      classId: String(plan.klass.id), courseId, category: 'rattrapage', type: 'rattrapage', semester, academicYearId: String(year.id), grades,
    });
    created += res?.count ?? 0;
    await sleep(WRITE_DELAY_MS);
  }
  for (const u of plan.update) {
    await api('PATCH', `/grades/${u.id}`, { value: u.value });
    updated++;
    await sleep(WRITE_DELAY_MS);
  }
  // Last, so a PV mark never drops to its main-session value before its retake mark exists.
  for (const u of plan.pvFix) {
    await api('PATCH', `/grades/${u.id}`, { value: u.value });
    pvFixed++;
    await sleep(WRITE_DELAY_MS);
  }
}
console.log(`\nAPPLIED — ${created} retake marks created, ${updated} updated, ${pvFixed} PV marks set back to the main session.`);
