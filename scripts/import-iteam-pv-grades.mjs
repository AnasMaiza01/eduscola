#!/usr/bin/env node
/* eslint-disable no-console */
/**
 * import-iteam-pv-grades.mjs — carry a jury PV's subject averages into Saisie des notes, as
 * 'final' (PV) marks: one per student and subject, which the grades plugin takes as the
 * subject's average as-is (the PV gives no CC / DS / exam breakdown to recompute it from).
 *
 *   node scripts/import-iteam-pv-grades.mjs --file <pv.json>            # DRY RUN
 *   node scripts/import-iteam-pv-grades.mjs --file <pv.json> --apply
 *
 * Env: GATEWAY_URL (default http://localhost:4010 — the DEV stack; point at 4020 for prod),
 * AUTH_SECRET (mints a short-lived Admin token like the other iTeam scripts — no default).
 * Refuses any tenant but iteam_university.
 *
 * The data file (kept OUT of the repo — it carries names and CINs) is transcribed from the PV
 * and checked against the PV's own UE averages before it gets here:
 *   { academicYear: "2025/2026", classId, className,
 *     courses:  [{ id, pvName, coefficient, semester: "S1" | "S2" }],
 *     students: [{ name, cin, marks: { <courseId>: <0-20> } }] }
 *
 * Safety: the year is looked up by NAME and the class must belong to it and carry the expected
 * name; every course must exist with the PV's coefficient; a student is matched by CIN among
 * that year's records AND must be on the class roster — anyone else is reported and left out.
 * Idempotent: an existing PV mark with the same value is skipped, a different one is PATCHed.
 * Drives the HTTP API only, paced under the rate limiter.
 */
import { createRequire } from 'node:module';
import fs from 'node:fs';

const require = createRequire(import.meta.url);
const jwt = require('jsonwebtoken');

const GATEWAY = (process.env.GATEWAY_URL ?? 'http://localhost:4010').replace(/\/$/, '');
const TENANT = (process.env.TENANT ?? 'iteam_university').replace(/-/g, '_'); // people type the hyphen form (iteam-university)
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
  console.error('usage: --file <pv.json> [--apply]');
  process.exit(2);
}
const token = jwt.sign(
  { userId: 'pv-import-cli', email: `pv-import@${TENANT}.local`, tenantId: TENANT, role: 'Admin' },
  SECRET, { algorithm: 'HS256', expiresIn: 900 },
);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const WRITE_DELAY_MS = Number(process.env.IMPORT_WRITE_DELAY_MS ?? 120);
const fold = (s) => String(s ?? '').trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ');
const normCin = (s) => String(s ?? '').replace(/\s+/g, '').toUpperCase();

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
console.log(`${APPLY ? 'APPLY' : 'DRY RUN'} · ${GATEWAY} · ${TENANT} · ${data.className} · ${data.academicYear}`);

// 1. The year, by name, and the class in it.
const years = (await api('GET', '/academic-years')).years ?? [];
const year = years.find((y) => fold(y.name) === fold(data.academicYear));
if (!year) throw new Error(`academic year ${data.academicYear} not found`);
const klass = (await api('GET', `/classes/${data.classId}`)).class;
const classYear = klass?.academic_year_id ?? klass?.academicYearId ?? null;
if (!klass || fold(klass.name) !== fold(data.className)) throw new Error(`class ${data.classId} is "${klass?.name}", expected "${data.className}"`);
if (classYear !== null && String(classYear) !== String(year.id)) throw new Error(`class ${data.classId} is in year ${classYear}, not ${data.academicYear} (${year.id})`);
console.log(`year ${year.name} = ${year.id} · class ${klass.name} = ${klass.id}`);

// 2. Every subject exists with the PV's coefficient.
let structural = 0;
for (const c of data.courses) {
  const course = await api('GET', `/courses/${c.id}`).then((r) => r.course, (e) => (/→ 404/.test(e.message) ? null : Promise.reject(e)));
  const coef = course?.coefficient === null || course?.coefficient === undefined ? null : Number(course.coefficient);
  const ok = course && coef === Number(c.coefficient);
  if (!ok) structural++;
  console.log(`  ${ok ? '✓' : '✗'} ${c.semester} ${c.id} "${course?.name ?? '— missing —'}" coef ${coef}  ⇐ PV "${c.pvName}" coef ${c.coefficient}`);
}
if (structural) throw new Error(`${structural} subject(s) do not match the PV — nothing written`);

// 3. Students: matched by CIN among this year's records, and on the class roster.
const roster = new Set(((await api('GET', `/classes/${klass.id}/students`)).students ?? []).map((s) => String(s.id)));
const exported = (await api('GET', `/students/export?academicYearId=${year.id}`)).students ?? [];
const byCin = new Map();
for (const s of exported) {
  const k = normCin(s.cin);
  if (k) byCin.set(k, [...(byCin.get(k) ?? []), s]);
}
const matched = [];
for (const st of data.students) {
  const candidates = byCin.get(normCin(st.cin)) ?? [];
  const onRoster = candidates.filter((s) => roster.has(String(s.id)));
  if (onRoster.length !== 1) {
    console.log(`  ✗ ${st.name} (CIN ${st.cin}): ${candidates.length ? `${candidates.length} record(s) in ${year.name}, ${onRoster.length} on the class roster` : `no ${year.name} record with this CIN`} — left out`);
    continue;
  }
  const rec = onRoster[0];
  const recName = [rec.last_name, rec.first_name].filter(Boolean).join(' ') || rec.name;
  console.log(`  ✓ ${st.name} (CIN ${st.cin}) → student ${rec.id} "${recName}"`);
  matched.push({ ...st, studentId: String(rec.id) });
}

// 4. What is already there (any category), per student × subject.
const existing = ((await api('GET', `/grades/class/${klass.id}?academicYearId=${year.id}`)).grades ?? []);
const key = (sid, cid) => `${sid}:${cid}`;
const pvMarks = new Map();
const otherMarks = new Map();
for (const g of existing) {
  const k = key(String(g.student_id), String(g.course_id ?? ''));
  const target = g.category === 'final' ? pvMarks : otherMarks;
  target.set(k, [...(target.get(k) ?? []), g]);
}

const plan = { create: new Map(), update: [], same: 0, shadowing: 0 };
for (const st of matched) {
  for (const c of data.courses) {
    const value = st.marks[c.id];
    if (value === undefined || value === null) continue;
    const k = key(st.studentId, c.id);
    if (otherMarks.has(k)) plan.shadowing++;
    const [have, ...dupes] = pvMarks.get(k) ?? [];
    if (dupes.length) console.log(`  ! ${st.name} · ${c.pvName}: ${dupes.length + 1} PV marks already — updating the first`);
    if (!have) {
      plan.create.set(c.id, [...(plan.create.get(c.id) ?? []), { studentId: st.studentId, value }]);
    } else if (Number(have.value) === value) {
      plan.same++;
    } else {
      plan.update.push({ id: have.id, from: Number(have.value), value, who: st.name, what: c.pvName });
    }
  }
}
const toCreate = [...plan.create.values()].reduce((a, l) => a + l.length, 0);
console.log(`\n${matched.length}/${data.students.length} students matched · ${toCreate} PV marks to create · ${plan.update.length} to update · ${plan.same} unchanged`);
for (const u of plan.update) console.log(`  ~ ${u.who} · ${u.what}: ${u.from} → ${u.value}`);
if (plan.shadowing) console.log(`  note: ${plan.shadowing} student×subject pair(s) also hold CC/DS/exam marks — the PV mark is what counts`);

if (!APPLY) {
  console.log('\nDRY RUN — nothing written. Re-run with --apply.');
  process.exit(0);
}

const semesterOf = new Map(data.courses.map((c) => [c.id, c.semester]));
let created = 0;
for (const [courseId, grades] of plan.create) {
  const res = await api('POST', '/grades/bulk', {
    classId: String(klass.id), courseId, category: 'final', type: 'PV', semester: semesterOf.get(courseId), academicYearId: String(year.id), grades,
  });
  created += res?.count ?? 0;
  await sleep(WRITE_DELAY_MS);
}
for (const u of plan.update) {
  await api('PATCH', `/grades/${u.id}`, { value: u.value });
  await sleep(WRITE_DELAY_MS);
}
console.log(`\nAPPLIED — ${created} PV marks created, ${plan.update.length} updated.`);
