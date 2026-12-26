#!/usr/bin/env node
/**
 * import-iteam-data.mjs — import the iTeam reference workbooks in `data/` into
 * the `iteam_university` tenant.
 *
 *   node scripts/import-iteam-data.mjs                 # DRY RUN — reports, writes nothing
 *   node scripts/import-iteam-data.mjs --apply         # actually write
 *   node scripts/import-iteam-data.mjs --apply --only teachers,fees
 *
 * Env: GATEWAY_URL (default http://localhost:4020 — the PROD stack), TENANT.
 *      Auth is EITHER ADMIN_EMAIL + ADMIN_PASSWORD (a real sign-in), OR
 *      AUTH_SECRET to mint a short-lived Admin token the way
 *      scripts/load-next-feedback.sh already does. Neither has a default: a
 *      literal credential here would be a working login for a live account.
 *
 * WHY IT LOOKS LIKE THIS
 *
 * It drives the HTTP API, not SQL — same reasoning as seed-demo-parents.mjs:
 * plugin validation, unique-code rules, cross-plugin events and TENANT SCOPING
 * all apply. Tenant scoping matters most here: the brief is "iteam_university
 * only", and a JWT minted for that tenant cannot reach another one even if this
 * script had a bug. A direct `INSERT INTO t_<x>` would bypass every one of those.
 *
 * IT IS NOT A FIRST IMPORT. The tenant already holds the bulk of this data from
 * the earlier Audexy migration (2041 students, 129 teachers, 29 rooms, 25
 * programmes, 841 courses). Re-importing wholesale would duplicate it, so every
 * step is UPSERT-BY-NATURAL-KEY and reports created/updated/skipped separately:
 *
 *   rooms      name                     (all 29 already present — expected no-op)
 *   teachers   email, else name         (~111 genuinely new)
 *   programmes name                     (enrich: regime, formulas, pricing)
 *   fees       programme + level + type (the price list — table starts empty)
 *   courses    name                     (~2 new "matières")
 *   students   CIN/passport, else email (~4 new; 1035 of 1039 already present)
 *
 * Nothing is ever deleted, truncated or overwritten with a blank: an existing
 * value is only replaced when the workbook carries a real one and it differs.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const XLSX = require('xlsx');

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = path.join(ROOT, 'data');
const GATEWAY = process.env.GATEWAY_URL ?? 'http://localhost:4020';
const TENANT = (process.env.TENANT ?? 'iteam_university').replace(/-/g, '_'); // people type the hyphen form (iteam-university)
const ADMIN_EMAIL = process.env.ADMIN_EMAIL ?? 'anas.maiza@iteam-univ.tn';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;

const args = process.argv.slice(2);
const APPLY = args.includes('--apply');
const argOf = (f) => { const i = args.indexOf(f); return i === -1 ? null : args[i + 1]; };
const ONLY = (argOf('--only') ?? '').split(',').map((s) => s.trim()).filter(Boolean);
const wants = (step) => ONLY.length === 0 || ONLY.includes(step);

/**
 * The brief is explicit that this data belongs to ONE tenant. A typo in $TENANT
 * would silently pour 2000 students into someone else's school, so refuse
 * anything else outright rather than trusting the caller to get it right.
 */
if (TENANT !== 'iteam_university') {
  console.error(`refusing to run against tenant "${TENANT}" — this data is iteam_university's only`);
  process.exit(1);
}
if (!ADMIN_PASSWORD && !process.env.AUTH_SECRET) {
  console.error('set ADMIN_PASSWORD (to sign in) or AUTH_SECRET (to mint an Admin token) — neither has a default');
  process.exit(1);
}

// --- helpers -----------------------------------------------------------------

const norm = (s) => String(s ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
const clean = (s) => { const v = String(s ?? '').trim().replace(/\s+/g, ' '); return v === '' ? null : v; };
/** "5,890.000" / "1200" → 5890 / 1200. Thousands separators are commas here. */
const num = (s) => { if (s == null || s === '') return null; const n = Number(String(s).replace(/[\s,](?=\d{3}\b)/g, '').replace(/,/g, '')); return Number.isFinite(n) ? n : null; };

const read = (file, sheet) => {
  const wb = XLSX.readFile(path.join(DATA, file));
  return XLSX.utils.sheet_to_json(wb.Sheets[sheet ?? wb.SheetNames[0]], { defval: null, raw: false });
};

let TOKEN = null;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * A few hundred writes will trip the gateway's rate limiter (RATE_LIMIT=true in
 * production), and a 429 mid-run would otherwise abandon the rest of a step —
 * capture-screenshots.mjs hit exactly this and learned to back off rather than
 * to raise the limit. Waiting is correct here: the limiter is protecting a live
 * server, and this import is not urgent.
 */
async function api(method, url, body, attempt = 0) {
  const res = await fetch(`${GATEWAY}${url}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      'X-Tenant-Code': TENANT,
      ...(TOKEN ? { Authorization: `Bearer ${TOKEN}` } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await res.text();
  let parsed = null;
  try { parsed = text ? JSON.parse(text) : null; } catch { /* non-JSON error body */ }
  if (res.status === 429 && attempt < 6) {
    // Honour Retry-After when the server sends one; otherwise ramp 5s→10s→20s…
    const wait = Number(res.headers.get('retry-after')) * 1000 || 5000 * 2 ** attempt;
    process.stdout.write(`[429, waiting ${Math.round(wait / 1000)}s] `);
    await sleep(wait);
    return api(method, url, body, attempt + 1);
  }
  if (!res.ok) {
    const msg = parsed?.message ?? text.slice(0, 200);
    const err = new Error(`${method} ${url} → ${res.status}: ${Array.isArray(msg) ? msg.join('; ') : msg}`);
    err.status = res.status;
    throw err;
  }
  return parsed;
}

/** Paced write — keeps a long import under the limiter instead of sprinting into it. */
const WRITE_DELAY_MS = Number(process.env.IMPORT_WRITE_DELAY_MS ?? 120);
async function write(method, url, body) {
  const out = await api(method, url, body);
  if (WRITE_DELAY_MS) await sleep(WRITE_DELAY_MS);
  return out;
}

/**
 * Every counter a step can report. `skipped` means "already correct, nothing to
 * do" — the expected outcome for most rows here, and NOT an error.
 */
const tally = () => ({ created: 0, updated: 0, skipped: 0, failed: 0 });
const REPORT = {};
const CONFLICTS = [];

function record(step, t, note) { REPORT[step] = { ...t, note }; }
const say = (...a) => console.log(...a);

// --- steps -------------------------------------------------------------------

/** Rooms — `Salle` + `Capacité`, keyed by name. */
async function importRooms() {
  const t = tally();
  const rows = read('Salles.xlsx').filter((r) => clean(r['Salle']));
  const existing = await api('GET', '/rooms');
  const byName = new Map((existing.rooms ?? existing).map((r) => [norm(r.name), r]));
  for (const r of rows) {
    const name = clean(r['Salle']);
    const capacity = num(r['Capacité']);
    const hit = byName.get(norm(name));
    if (hit) {
      if (capacity != null && Number(hit.capacity) !== capacity) {
        if (APPLY) await write('PATCH', `/rooms/${hit.id}`, { capacity });
        t.updated++;
      } else t.skipped++;
      continue;
    }
    try {
      if (APPLY) await write('POST', '/rooms', { name, capacity: capacity ?? 20 });
      t.created++;
    } catch (e) { t.failed++; CONFLICTS.push(`room "${name}": ${e.message}`); }
  }
  record('rooms', t, `${rows.length} in workbook`);
}

/** Teachers — keyed on email, falling back to name (232 rows, many emailless). */
async function importTeachers() {
  const t = tally();
  const rows = read('Table Enseignant.xls').filter((r) => clean(r['Nom']));
  // /teachers/export, NOT /teachers: the list endpoint is deliberately narrow
  // (6 of 18 columns) and omits `phone`, so matching against it reports a
  // phone-number update for every teacher who already has one.
  const existing = (await api('GET', '/teachers/export')).teachers ?? [];
  const byEmail = new Map(existing.filter((x) => x.email).map((x) => [norm(x.email), x]));
  const byName = new Map(existing.map((x) => [norm(x.name), x]));
  for (const r of rows) {
    const name = clean(r['Nom']);
    const email = clean(r['Email'])?.toLowerCase() ?? null;
    const phone = clean(r['Téléphone']);
    // "Civ." is Mr/Mme — the teachers plugin has no civility column, and
    // inventing one for a title that never appears in any output would be
    // schema churn for no reader. Dropped deliberately, not overlooked.
    const hit = (email && byEmail.get(email)) || byName.get(norm(name));
    if (hit) {
      const patch = {};
      if (phone && !hit.phone) patch.phone = phone;
      if (email && !hit.email) patch.email = email;
      if (Object.keys(patch).length) {
        if (APPLY) await write('PATCH', `/teachers/${hit.id}`, patch);
        t.updated++;
      } else t.skipped++;
      continue;
    }
    try {
      if (APPLY) {
        const created = await write('POST', '/teachers', {
          name,
          // The plugin requires an email. ~40% of this workbook has none, and a
          // teacher with no address is still a real teacher who must appear in
          // pickers and payroll — so mint a stable, obviously-internal
          // placeholder rather than dropping the row. Stable, because a rerun
          // must match it again instead of creating a second copy.
          email: email ?? `${norm(name).replace(/[^a-z0-9]+/g, '.').replace(/^\.|\.$/g, '')}@import.local`,
          ...(phone ? { phone } : {}),
        });
        byName.set(norm(created.teacher?.name ?? name), created.teacher ?? { name });
      }
      t.created++;
    } catch (e) { t.failed++; CONFLICTS.push(`teacher "${name}": ${e.message}`); }
  }
  record('teachers', t, `${rows.length} in workbook`);
}

/**
 * Workbook filière name → the name it ALREADY has in the tenant.
 *
 * Both of these looked "missing" on an exact-name match and were reported as
 * conflicts, but each is really an existing live programme under a slightly
 * different spelling — creating them would have produced a DUPLICATE of a
 * programme that already has students, fees and a curriculum:
 *
 *   the workbook swaps the two halves of the parcours and writes "et" for "&";
 *   and writes "Master … parcour" where the tenant has "Mastère … parcours".
 *
 * (A third row, an exact-name twin of the first, exists but is soft-deleted —
 * an older duplicate. It stays deleted; the live row below is the real one.)
 */
const PROGRAM_ALIASES = new Map([
  ["diplôme national d'ingénieur en informatique parcours big data et business intelligence",
   "Diplôme National d'Ingénieur en Informatique Parcours Business Intelligence & Big Data"],
  ['master professionnel en informatique parcour big data',
   'Mastère Professionnel en Informatique parcours Big Data'],
]);

/**
 * "=30%Note CC+70%Note Examen" → CC_30_EX_70, the shape gradeFormula enforces.
 * Anything that is not that exact two-weight mixte shape returns null and is
 * kept verbatim in ccGradeFormula instead — see the plugin migration comment.
 */
function parseMixteFormula(s) {
  const m = /(\d{1,3})\s*%\s*Note\s*CC\s*\+\s*(\d{1,3})\s*%\s*Note\s*Examen/i.exec(String(s ?? ''));
  if (!m) return null;
  const cc = Number(m[1]); const ex = Number(m[2]);
  return cc + ex === 100 ? `CC_${cc}_EX_${ex}` : null;
}

/**
 * Programmes — enrich the 25 already-imported filières with the workbook's
 * regime, per-regime grading formulas and pricing.
 *
 * The workbook is one row per (filière, niveau) — 37 rows over 19 filières —
 * but a programme row is per FILIÈRE, so the level-invariant facts (regime,
 * formulas, duration, price) are taken from the filière's first row and the
 * level-varying money goes to fee templates instead (see importFees).
 */
async function importPrograms() {
  const t = tally();
  const rows = read('ListeFiliereiTeam+Formule.xlsx').filter((r) => clean(r['Filiere']));
  const byFiliere = new Map();
  for (const r of rows) if (!byFiliere.has(norm(r['Filiere']))) byFiliere.set(norm(r['Filiere']), r);

  const existing = (await api('GET', '/programs?limit=500')).programs ?? [];
  const byName = new Map(existing.map((p) => [norm(p.name), p]));

  for (const [key, r] of byFiliere) {
    const name = clean(r['Filiere']);
    const hit = byName.get(key) ?? byName.get(norm(PROGRAM_ALIASES.get(key)));
    if (!hit) {
      // A filière in the workbook with no programme row. Reported, not
      // auto-created: the existing 25 were curated during the Audexy import
      // (codes, academic year, cohort links), and a bare row invented here
      // would look identical in the UI while being wired to nothing.
      CONFLICTS.push(`programme "${name}" is in the workbook but not in the tenant — left alone (needs a curated code + academic year)`);
      t.skipped++;
      continue;
    }
    const patch = {};
    const regime = clean(r['Régime']);
    const mixte = parseMixteFormula(r['Formule Régime Mixe']);
    const ccFormula = clean(r['Formule Régime CC']);
    const priceTnd = num(r['Prix TND']);
    const priceEur = num(r['Prix Euro']);
    const years = /(\d+)\s*ans?/i.exec(String(r['Durée'] ?? ''))?.[1];

    if (regime && hit.regime !== regime) patch.regime = regime;
    if (mixte && hit.gradeFormula !== mixte) patch.gradeFormula = mixte;
    if (ccFormula && hit.ccGradeFormula !== ccFormula) patch.ccGradeFormula = ccFormula;
    if (priceTnd != null && Number(hit.tuition) !== priceTnd) patch.tuition = priceTnd;
    if (priceEur != null && Number(hit.priceEur) !== priceEur) patch.priceEur = priceEur;
    if (years && hit.durationYears !== Number(years)) patch.durationYears = Number(years);

    if (!Object.keys(patch).length) { t.skipped++; continue; }
    try {
      if (APPLY) await write('PATCH', `/programs/${hit.id}`, patch);
      t.updated++;
    } catch (e) { t.failed++; CONFLICTS.push(`programme "${name}": ${e.message}`); }
  }
  record('programs', t, `${byFiliere.size} filières over ${rows.length} rows`);
}

/**
 * Fee templates — the price list, from "Frais de paiement.xlsx" (inscription +
 * scolarité per filière×niveau), with the euro price from the Filière workbook.
 *
 * TWO rows per (filière, niveau): registration and tuition are separately
 * payable and separately outstanding — the receipt template prints "Reste à
 * payer" for each — so collapsing them into one total would lose the
 * distinction the school's own paperwork depends on.
 */
async function importFees() {
  const t = tally();
  const fees = read('Frais de paiement.xlsx').filter((r) => clean(r['Filiere']));
  const prices = read('ListeFiliereiTeam+Formule.xlsx').filter((r) => clean(r['Filiere']));
  const eurBy = new Map(prices.map((r) => [`${norm(r['Filiere'])}|${norm(r['Niveau'])}`, num(r['Prix Euro'])]));

  const programs = (await api('GET', '/programs?limit=500')).programs ?? [];
  const byName = new Map(programs.map((p) => [norm(p.name), p]));
  const year = (await api('GET', '/academic-years')).years?.find((y) => y.isActive) ?? null;
  const existing = (await api('GET', '/payments/fee-templates')).templates ?? [];
  const keyOf = (programId, level, feeType) => `${programId}|${norm(level)}|${feeType}`;
  const byKey = new Map(existing.map((x) => [keyOf(x.programId, x.level, x.feeType), x]));

  for (const r of fees) {
    const filiere = clean(r['Filiere']);
    const level = clean(r['Niveau']);
    const prog = byName.get(norm(filiere)) ?? byName.get(norm(PROGRAM_ALIASES.get(norm(filiere))));
    if (!prog) {
      CONFLICTS.push(`fees for "${filiere}" (${level}): no such programme in the tenant — skipped`);
      t.skipped++;
      continue;
    }
    const eur = eurBy.get(`${norm(filiere)}|${norm(level)}`) ?? null;
    const entries = [
      { feeType: 'registration', amount: num(r["Frais d'inscription"]), label: "Frais d'inscription" },
      { feeType: 'tuition', amount: num(r['Frais de scolarité']), label: 'Frais de scolarité' },
    ];
    for (const e of entries) {
      if (e.amount == null || e.amount <= 0) { t.skipped++; continue; }
      const hit = byKey.get(keyOf(prog.id, level, e.feeType));
      const body = {
        name: `${e.label} — ${filiere} (${level})`,
        feeType: e.feeType,
        amount: e.amount,
        programId: String(prog.id),
        level,
        // Only the tuition row carries the euro price: the workbook quotes ONE
        // euro figure per filière×niveau and it is the total, so attaching it to
        // both rows would double the amount an international student is quoted.
        ...(e.feeType === 'tuition' && eur != null ? { amountEur: eur } : {}),
        ...(year ? { academicYearId: String(year.id) } : {}),
      };
      try {
        if (hit) {
          if (Number(hit.amount) === e.amount && (body.amountEur == null || Number(hit.amountEur) === body.amountEur)) {
            t.skipped++; continue;
          }
          if (APPLY) await write('PATCH', `/payments/fee-templates/${hit.id}`, { amount: e.amount, ...(body.amountEur != null ? { amountEur: body.amountEur } : {}) });
          t.updated++;
        } else {
          if (APPLY) await write('POST', '/payments/fee-templates', body);
          t.created++;
        }
      } catch (err) { t.failed++; CONFLICTS.push(`fee ${e.feeType} "${filiere}" (${level}): ${err.message}`); }
    }
  }
  record('fees', t, `${fees.length} filière×niveau rows → up to ${fees.length * 2} templates`);
}

/** Courses — the "Table Matiere" subject catalogue, keyed by name. */
async function importCourses() {
  const t = tally();
  const rows = read('Table Matiere.xls').filter((r) => clean(r['Matière']));
  const existing = (await api('GET', '/courses?limit=2000')).courses ?? [];
  const byName = new Map(existing.map((c) => [norm(c.name), c]));
  const seen = new Set();
  for (const r of rows) {
    const name = clean(r['Matière']);
    if (seen.has(norm(name))) { t.skipped++; continue; }
    seen.add(norm(name));
    if (byName.has(norm(name))) { t.skipped++; continue; }
    try {
      if (APPLY) {
        // The catalogue is a bare list of subject names — no code, programme or
        // module. A generated code keeps `code` unique without pretending to
        // know a real one.
        await write('POST', '/courses', {
          name,
          code: `MAT-${norm(name).replace(/[^a-z0-9]+/g, '-').slice(0, 28).replace(/^-|-$/g, '')}-${String(Math.abs([...name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 7)) % 10000).padStart(4, '0')}`,
          // The plugin requires credits. The catalogue carries none, and the
          // study-plan workbooks assign ECTS per MODULE rather than per subject,
          // so 0 is the honest value — "not stated here" — rather than a guess
          // that would show up as real ECTS on a transcript.
          credits: 0,
        });
      }
      t.created++;
    } catch (e) { t.failed++; CONFLICTS.push(`course "${name}": ${e.message}`); }
  }
  record('courses', t, `${rows.length} rows, ${seen.size} distinct`);
}

/**
 * Students — only the genuinely new ones. 1035 of the 1039 in "Inscription
 * 2025-2026" and all 829 in "Liste Etudiants24" already exist, so this is a
 * gap-filler, not a bulk load. Keyed on CIN/passport first (the school's own
 * identifier, present on nearly every row) and email second.
 */
async function importStudents() {
  const t = tally();
  const rows = read('Inscription 2025 - 2026.xls').filter((r) => clean(r['Nom & Prénom']));
  // /students/export, NOT /students. The list endpoint returns 5 of 44 columns
  // and carries NEITHER cin NOR passport, so a dedup built on it matches only
  // by email and reports ~400 already-enrolled students as new — which would
  // have created 400 duplicates of people already in the tenant. The export
  // returns the full row, in snake_case.
  const existing = (await api('GET', '/students/export')).students ?? [];
  const ids = new Set();
  for (const s of existing) {
    for (const v of [s.cin, s.passport, s.email, s.email_pro]) if (clean(v)) ids.add(norm(v));
  }
  const programs = (await api('GET', '/programs?limit=500')).programs ?? [];
  const progByName = new Map(programs.map((p) => [norm(p.name), p]));

  for (const r of rows) {
    const cin = clean(r['CIN / Passeport']);
    const emailPro = clean(r['Email Pro'])?.toLowerCase() ?? null;
    const emailPerso = clean(r['EmailPerso'])?.toLowerCase() ?? null;
    if ([cin, emailPro, emailPerso].some((v) => v && ids.has(norm(v)))) { t.skipped++; continue; }

    const name = clean(r['Nom & Prénom']);
    const prog = progByName.get(norm(r['Filiere'])) ?? progByName.get(norm(PROGRAM_ALIASES.get(norm(r['Filiere']))));
    // A student with no address at all cannot be created (the plugin requires
    // one) and must not be silently dropped either — report and move on.
    const email = emailPro ?? emailPerso;
    if (!email) { t.failed++; CONFLICTS.push(`student "${name}" (${cin ?? 'no id'}): no email in the workbook — not created`); continue; }
    const body = {
      name,
      email,
      ...(prog ? { programId: String(prog.id) } : {}),
      ...(cin ? (/^\d+$/.test(cin) ? { cin } : { passport: cin }) : {}),
      ...(clean(r['Nationalite']) ? { nationality: clean(r['Nationalite']) } : {}),
      ...(clean(r['Lieu de naissance']) ? { placeOfBirth: clean(r['Lieu de naissance']) } : {}),
      ...(clean(r['Tel2']) ? { phone1: clean(r['Tel2']) } : {}),
      ...(clean(r['Année Bac']) ? { bacYear: clean(r['Année Bac']) } : {}),
      ...(clean(r['Type Bac']) ? { bacType: clean(r['Type Bac']) } : {}),
      ...(emailPro ? { emailPro } : {}),
      genderUnknown: true, // this workbook has no column for it: never guessed
    };
    try {
      if (APPLY) await write('POST', '/students', body);
      t.created++;
      for (const v of [cin, emailPro, emailPerso]) if (v) ids.add(norm(v));
    } catch (e) { t.failed++; CONFLICTS.push(`student "${name}": ${e.message}`); }
  }
  record('students', t, `${rows.length} in workbook`);
}

// --- main --------------------------------------------------------------------

const STEPS = [
  ['rooms', importRooms],
  ['teachers', importTeachers],
  ['programs', importPrograms],
  ['fees', importFees],
  ['courses', importCourses],
  ['students', importStudents],
];

(async () => {
  say(`\n  iTeam data import — tenant ${TENANT} @ ${GATEWAY}`);
  say(`  mode: ${APPLY ? 'APPLY (writing)' : 'DRY RUN (no writes)'}${ONLY.length ? `  steps: ${ONLY.join(', ')}` : ''}\n`);

  if (!fs.existsSync(DATA)) { console.error(`no data/ directory at ${DATA}`); process.exit(1); }

  if (ADMIN_PASSWORD) {
    const login = await api('POST', '/auth/login', { username: ADMIN_EMAIL, password: ADMIN_PASSWORD, tenantCode: TENANT });
    TOKEN = login.token ?? login.accessToken;
    if (!TOKEN) { console.error('login returned no token'); process.exit(1); }
  } else {
    // Same escape hatch as scripts/load-next-feedback.sh: mint a short-lived
    // Admin token from the running stack's own secret, so an operator can run
    // this without knowing (or pasting) a live human password.
    const jwt = require('jsonwebtoken');
    TOKEN = jwt.sign(
      { userId: 'iteam-import-cli', email: ADMIN_EMAIL, tenantId: TENANT, role: 'Admin' },
      process.env.AUTH_SECRET,
      { algorithm: 'HS256', expiresIn: 1800 },
    );
  }

  for (const [name, fn] of STEPS) {
    if (!wants(name)) continue;
    process.stdout.write(`  ${name.padEnd(10)} … `);
    try { await fn(); const t = REPORT[name]; say(`created ${t.created}  updated ${t.updated}  skipped ${t.skipped}  failed ${t.failed}   (${t.note})`); }
    catch (e) { say(`ERROR: ${e.message}`); REPORT[name] = { ...tally(), failed: 1, note: e.message }; }
  }

  say('\n  ── summary ──');
  let created = 0, updated = 0, failed = 0;
  for (const [k, v] of Object.entries(REPORT)) {
    created += v.created; updated += v.updated; failed += v.failed;
    say(`  ${k.padEnd(10)} +${v.created} created  ~${v.updated} updated  =${v.skipped} unchanged  !${v.failed} failed`);
  }
  say(`  TOTAL      +${created} created  ~${updated} updated  !${failed} failed`);

  if (CONFLICTS.length) {
    say(`\n  ── ${CONFLICTS.length} conflict(s) / skipped row(s) ──`);
    for (const c of CONFLICTS.slice(0, 40)) say(`  • ${c}`);
    if (CONFLICTS.length > 40) say(`  … and ${CONFLICTS.length - 40} more`);
  }
  if (!APPLY) say('\n  DRY RUN — nothing was written. Re-run with --apply to commit.\n');
  else say('');
})().catch((e) => { console.error('\nFATAL:', e.message); process.exit(1); });
