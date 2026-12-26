#!/usr/bin/env node
/**
 * Import a yearly roster workbook into iteam_university, through the HTTP API.
 *
 *   AUTH_SECRET=… GATEWAY_URL=http://localhost:4020 node scripts/import-iteam-students.mjs <file.xlsx> --year=2023/2024           # dry run
 *   AUTH_SECRET=… GATEWAY_URL=http://localhost:4020 node scripts/import-iteam-students.mjs <file.xlsx> --year=2023/2024 --apply
 *
 * Every row becomes a student of that year (which must exist), whether or not the person exists in another year
 * (the same CIN links them to one identity). Classes and missing programmes are created.
 * Rerunnable: programmes, classes and students already there are left as they are.
 * No login is created and no e-mail is sent.
 */
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const XLSX = require('xlsx');
const jwt = require('jsonwebtoken');

const TENANT = 'iteam_university';
const YEAR_NAME = process.argv.find((a) => a.startsWith('--year='))?.slice(7);
const APPLY = process.argv.includes('--apply');
const FILE = process.argv.slice(2).find((a) => !a.startsWith('--'));
const { AUTH_SECRET, GATEWAY_URL } = process.env;
if (!FILE || !/^\d{4}\/\d{4}$/.test(YEAR_NAME ?? '') || !AUTH_SECRET || !GATEWAY_URL) {
  console.error('usage: AUTH_SECRET=… GATEWAY_URL=… import-iteam-students.mjs <file.xlsx> --year=2023/2024 [--apply]');
  process.exit(1);
}

const clean = (v) => String(v ?? '').trim().replace(/\s+/g, ' ');
const norm = (v) => clean(v).toLowerCase();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let yearId = null;
let token = null;
let mintedAt = 0;
async function api(method, url, body, attempt = 0) {
  if (Date.now() - mintedAt > 600_000) {
    token = jwt.sign({ userId: 'iteam-import-cli', email: 'iteam-import-cli@local', tenantId: TENANT, role: 'Admin' }, AUTH_SECRET, { algorithm: 'HS256', expiresIn: 1800 });
    mintedAt = Date.now();
  }
  const res = await fetch(`${GATEWAY_URL}${url}`, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Tenant-Code': TENANT, Authorization: `Bearer ${token}`, ...(yearId ? { 'X-Academic-Year': yearId } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  if (res.status === 429 && attempt < 8) {
    await sleep(Number(res.headers.get('retry-after')) * 1000 || 5000 * 2 ** attempt);
    return api(method, url, body, attempt + 1);
  }
  if (!res.ok) throw new Error(`${method} ${url} → ${res.status}: ${text.slice(0, 250)}`);
  return text ? JSON.parse(text) : null;
}
const write = async (method, url, body) => {
  const out = await api(method, url, body);
  await sleep(120);
  return out;
};

/** Level and duration of a programme the school does not have yet, from its title. */
function programmeKind(name) {
  if (/ingénieur/.test(norm(name))) return ['Ingénieur', 3];
  if (/^mast/.test(norm(name))) return ['Master', 2];
  if (/^cycle prép/.test(norm(name))) return ['Licence', 2];
  if (/^(licence|bachelor)/.test(norm(name))) return ['Licence', 3];
  throw new Error(`cannot tell the level of programme "${name}"`);
}
const LEVELS = { '1ère année': '1ère année', '2ème année': '2ème année', '3ème année': '3ème année', '1st grade': '1ère année', '2nd grade': '2ème année', '3rd grade': '3ème année' };
const GENDERS = { mr: 'M', mme: 'F', mlle: 'F' };

function readRows() {
  const wb = XLSX.readFile(FILE);
  const raw = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: '', raw: true });
  const seenEmail = new Set();
  const seenCin = new Set();
  return raw.filter((r) => clean(r['Nom'])).map((r, i) => {
    const line = i + 2;
    const d = typeof r['Date de naissance'] === 'number' ? XLSX.SSF.parse_date_code(r['Date de naissance']) : null;
    const emailPro = norm(r['Email Pro']);
    // `email` is the personal address and `emailPro` the school's, so neither is lost.
    let email = norm(r['EmailPerso']) || emailPro;
    // A person listed twice: the second record takes the school address, as `email` is unique within a year.
    if (seenEmail.has(email)) email = emailPro;
    seenEmail.add(email);
    const id = clean(r['CIN / Passeport']);
    const isCin = /^\d+$/.test(id);
    const repeated = id !== '' && seenCin.has(norm(id));
    seenCin.add(norm(id));
    const level = LEVELS[norm(r['Niveau'])];
    if (!level) throw new Error(`row ${line}: unknown level "${r['Niveau']}"`);
    const body = {
      name: `${clean(r['Prénom'])} ${clean(r['Nom'])}`,
      firstName: clean(r['Prénom']),
      lastName: clean(r['Nom']),
      email,
      emailPro,
      gender: GENDERS[norm(r['Civilite'])],
      // The workbook does not always record the sex: said so, never guessed.
      ...(GENDERS[norm(r['Civilite'])] ? {} : { genderUnknown: true }),
      nationality: clean(r['Nationalité']),
      dateOfBirth: d ? `${d.y}-${String(d.m).padStart(2, '0')}-${String(d.d).padStart(2, '0')}` : '',
      placeOfBirth: clean(r['Lieu de naissance']),
      ...(isCin ? { cin: id } : { passport: id }),
      phone1: clean(r['Tel2']),
      bacYear: clean(r['Année Bac']),
      bacType: clean(r['Type Bac']),
      year: YEAR_NAME.replace('/', '-'),
      status: 'registered',
    };
    return { line, body, repeated, className: clean(r['Classe']), programme: clean(r['Filiére']), level };
  });
}

(async () => {
  const all = readRows();
  // A student needs an e-mail address: a row without any is reported, not invented.
  const rows = all.filter((r) => r.body.email);
  for (const r of all.filter((x) => !x.body.email)) console.log(`skipped, no e-mail: row ${r.line} ${r.body.name} (${r.className})`);
  console.log(`${APPLY ? 'APPLY' : 'DRY RUN'} — ${TENANT} @ ${GATEWAY_URL} — ${rows.length} rows`);
  const year = (await api('GET', '/academic-years')).years.find((y) => y.name === YEAR_NAME);
  if (!year) throw new Error(`academic year ${YEAR_NAME} does not exist`);
  yearId = String(year.id);
  const failures = [];

  // ---- programmes
  const programmes = (await api('GET', '/programs?limit=500')).programs ?? [];
  const progId = new Map(programmes.map((p) => [norm(p.name), String(p.id)]));
  const missing = [...new Map(rows.filter((r) => !progId.has(norm(r.programme))).map((r) => [norm(r.programme), r.programme])).values()];
  console.log(`programmes to create: ${missing.length}`, missing);
  for (const [i, name] of missing.entries()) {
    const [level, durationYears] = programmeKind(name);
    if (!APPLY) continue;
    const code = `IMP-${YEAR_NAME.slice(0, 4)}-${i + 1}`;
    const { program } = await write('POST', '/programs', { name, code, level, durationYears, academicYearId: yearId });
    progId.set(norm(name), String(program.id));
  }

  // ---- classes
  const listClasses = async () => ((await api('GET', `/classes?academicYearId=${yearId}&limit=1000`)).classes ?? [])
    .filter((c) => String(c.academicYearId ?? c.academic_year_id ?? '') === yearId);
  const classId = new Map((await listClasses()).map((c) => [norm(c.name), String(c.id)]));
  const groups = new Map();
  for (const r of rows) groups.set(r.className, [...(groups.get(r.className) ?? []), r]);
  const newClasses = [...groups].filter(([name]) => !classId.has(norm(name)));
  console.log(`classes to create: ${newClasses.length} of ${groups.size}`);
  for (const [name, members] of newClasses) {
    if (!APPLY) continue;
    const { class: created } = await write('POST', '/classes', {
      name,
      programId: progId.get(norm(members[0].programme)),
      level: members[0].level,
      capacity: Math.max(35, members.length),
      academicYearId: yearId,
    });
    classId.set(norm(name), String(created.id));
  }

  // ---- students
  const present = new Map(((await api('GET', `/students/export?academicYearId=${yearId}`)).students ?? [])
    .filter((s) => String(s.academic_year_id ?? s.academicYearId ?? '') === yearId)
    .map((s) => [norm(s.email), s]));
  const todo = rows.filter((r) => !present.has(r.body.email));
  console.log(`students already in ${YEAR_NAME}: ${rows.length - todo.length}; to create: ${todo.length}`);
  console.log('listed twice in the file:', rows.filter((r) => r.repeated).map((r) => `row ${r.line} (${r.className})`));
  if (!APPLY) return;

  let created = 0;
  let assigned = 0;
  for (const r of rows) {
    try {
      let student = present.get(r.body.email);
      if (!student) {
        // The second record of a repeated person is its own identity: sharing one would give both
        // the same enrolment, hence the same class. Its CIN is set once the identity exists.
        const { cin, ...rest } = r.body;
        const body = Object.fromEntries(Object.entries({ ...(r.repeated ? rest : r.body), programId: progId.get(norm(r.programme)), academicYearId: yearId }).filter(([, v]) => v !== '' && v !== undefined));
        student = (await write('POST', '/students', body)).student;
        created++;
        if (r.repeated && cin) await write('PATCH', `/students/${student.id}`, { cin });
      }
      const target = classId.get(norm(r.className));
      if (String(student.class_id ?? student.classId ?? '') !== target) {
        await write('POST', `/classes/${target}/students`, { studentId: String(student.id) });
        assigned++;
      }
      if ((created + assigned) % 200 === 0) console.log(`  … ${created} created, ${assigned} placed`);
    } catch (e) {
      failures.push(`row ${r.line}: ${e.message}`);
      if (failures.length >= 10) throw new Error(`stopping after 10 failures:\n${failures.join('\n')}`);
    }
  }
  console.log(`created ${created}, placed in a class ${assigned}, failed ${failures.length}`);
  failures.forEach((f) => console.log('  ' + f));
  if (failures.length) process.exitCode = 1;
})().catch((e) => { console.error(e.message); process.exit(1); });
