#!/usr/bin/env node
/**
 * import-iteam-study-plans.mjs — import the 5 "Plan d'Étude / Programmes"
 * workbooks (367 module rows, 197 UE instances) into `iteam_university`.
 *
 *   node scripts/import-iteam-study-plans.mjs            # DRY RUN
 *   node scripts/import-iteam-study-plans.mjs --apply
 *
 * Env: as import-iteam-data.mjs (GATEWAY_URL, TENANT, ADMIN_PASSWORD | AUTH_SECRET).
 *
 * THE UE ("unit") MAPPING — why not modules__module_group
 *
 * The brief says "map UEs as module groups". `modules__module_group` exists but
 * is SUPERSEDED: migration modules/0004_module_unit added a free-text `unit`
 * column, BACKFILLED it from module_group.name, and `getCurriculum` — the only
 * thing that renders a study plan (Academics page) — groups by `row.unit`.
 * Nothing reads `module_group_id` any more; the sole remaining reference is
 * that backfill. Writing UEs to that table would therefore create a second,
 * invisible source of truth that drifts from what the app displays. So a UE is
 * imported as the `unit` label on each of its modules, which IS the grouping
 * the product uses — UNIT CODE + COEFFICIENTS/ECTS at UE level have no column
 * and are dropped (reported below, not silently).
 *
 * CODES MUST BE NAMESPACED. `modules__module.code` is UNIQUE PER TENANT (a
 * partial unique index, modules/0005), but the workbooks reuse codes across
 * filières — `U4.1.1` appears in all four engineering specialities, `UEF110` in
 * both licences — 56 collisions in all. Each code is therefore prefixed with a
 * per-programme token (`ING-BIBD-U4.1.1`), which is also what makes a re-run
 * idempotent: the prefixed code is the natural key.
 *
 * THE FILIÈRE COLUMN IS AMBIGUOUS ON ITS OWN. "Génie Logiciel et Systèmes
 * d'Informations" appears in BOTH the Cycle Ingénieur workbook (→ the
 * engineering diploma) and the Licence en Informatique workbook (→ the
 * licence) — two different programmes, 81 rows between them. The mapping is
 * therefore keyed on (FILE, filière), never on the filière alone.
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
const APPLY = process.argv.includes('--apply');

if (TENANT !== 'iteam_university') {
  console.error(`refusing to run against tenant "${TENANT}" — these study plans are iteam_university's own`);
  process.exit(1);
}
if (!ADMIN_PASSWORD && !process.env.AUTH_SECRET) {
  console.error('set ADMIN_PASSWORD or AUTH_SECRET — neither has a default');
  process.exit(1);
}

const ING = "Plan d'Etude 2025-2026 Cycle Ingénieur.xlsx";
const LBI = "Plan d'Etude 2025-2026 Licence en BI.xlsx";
const LIN = "Plan d'Etude 2025-2026 Licence en Informatique.xlsx";
const LGE = 'Programmes Licence en Gestion.xlsx';
const MGE = 'Programmes Master en Gestion.xlsx';

/**
 * (file, filière) → the programme's EXACT name in the tenant, plus the code
 * prefix. Names, not ids: ids are tenant-local and would silently target the
 * wrong programme if this ever ran elsewhere; a name that no longer resolves
 * fails loudly instead.
 */
const MAP = [
  [ING, 'Tronc commun', "Diplôme National d'Ingénieur en Informatique : Tronc Commun", 'ING-TC'],
  // The 3 "Ingénieur" rows are the shared 3rd-year Stage/PFE unit (U.6.1), not a
  // speciality of their own — they belong to the engineering trunk.
  [ING, 'Ingénieur', "Diplôme National d'Ingénieur en Informatique : Tronc Commun", 'ING-TC'],
  [ING, 'Big Data & Business Intelligence', "Diplôme National d'Ingénieur en Informatique Parcours Business Intelligence & Big Data", 'ING-BIBD'],
  [ING, 'Cloud Computing et Virtualisation', "Diplôme National d'Ingénieur en Informatique parcours Cloud Computing et Virtualisation", 'ING-CCV'],
  [ING, "Génie Logiciel et Systèmes d'Informations", "Diplôme National d'Ingénieur en Informatique parcours Génie Logiciel et Systèmes d'Informations", 'ING-GLSI'],
  [ING, 'Sécurité des Systèmes Informatiques et Réseaux', "Diplôme National d'Ingénieur en Informatique parcours Sécurité des Systèmes Informatiques et Réseaux", 'ING-SSIR'],
  [LBI, 'Licence en Business Intelligence', "Licence en science de l'Informatique parcours Business Intelligence", 'LIC-BI'],
  // Same filière label as the ING row above — different workbook, different programme.
  [LIN, "Génie Logiciel et Systèmes d'Informations", "Licence en Science de l'Informatique parcours Génie Logiciel et Systèmes d'Informations", 'LIC-GLSI'],
  [LGE, 'Licence en Sciences de Gestion : Tronc Commun', 'Licence en Sciences de Gestion : Tronc Commun', 'LIC-GES-TC'],
  [LGE, 'Licence en Sciences de Gestion parcours Finance', 'Licence en Sciences de Gestion parcours Finance', 'LIC-GES-FIN'],
  [LGE, 'Licence en Sciences de Gestion parcours Gestion des Ressources Humaines', 'Licence en Sciences de Gestion parcours Gestion des Ressources Humaines', 'LIC-GES-GRH'],
  [LGE, 'Licence en Sciences de Gestion parcours Marketing', 'Licence en science de Gestion spécialité Marketing', 'LIC-GES-MKT'],
  [MGE, 'Mastère Professionnel en Sciences de Gestion parcours Gestion de Projets', 'Mastère Professionnel en Sciences de Gestion parcours Gestion de Projets', 'MP-GP'],
];

// Column POSITIONS, not header names: "COEFFICIENTS" and "ECTS Credits" each
// appear TWICE per sheet (once for the UE, once for the module), so a
// header-keyed read silently collapses the pair and would file the UE's
// coefficient as the module's.
const C = { filiere: 0, niveau: 1, semestre: 2, unitCode: 3, unit: 4, ueCoef: 5, ueEcts: 6, code: 7, name: 8, coef: 9, ects: 10, regime: 11 };

const norm = (s) => String(s ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
const clean = (s) => { const v = String(s ?? '').trim().replace(/\s+/g, ' '); return v === '' ? null : v; };
const num = (s) => { if (s == null || s === '') return null; const n = Number(String(s).replace(',', '.')); return Number.isFinite(n) ? n : null; };

let TOKEN = null;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function api(method, url, body, attempt = 0) {
  const res = await fetch(`${GATEWAY}${url}`, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Tenant-Code': TENANT, ...(TOKEN ? { Authorization: `Bearer ${TOKEN}` } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await res.text();
  let parsed = null;
  try { parsed = text ? JSON.parse(text) : null; } catch { /* non-JSON */ }
  if (res.status === 429 && attempt < 6) {
    const wait = Number(res.headers.get('retry-after')) * 1000 || 5000 * 2 ** attempt;
    process.stdout.write(`[429 ${Math.round(wait / 1000)}s] `);
    await sleep(wait);
    return api(method, url, body, attempt + 1);
  }
  if (!res.ok) {
    const m = parsed?.message ?? text.slice(0, 200);
    throw new Error(`${method} ${url} → ${res.status}: ${Array.isArray(m) ? m.join('; ') : m}`);
  }
  return parsed;
}
const WRITE_DELAY_MS = Number(process.env.IMPORT_WRITE_DELAY_MS ?? 120);
async function write(method, url, body) { const o = await api(method, url, body); if (WRITE_DELAY_MS) await sleep(WRITE_DELAY_MS); return o; }

(async () => {
  console.log(`\n  iTeam study plans — tenant ${TENANT} @ ${GATEWAY}`);
  console.log(`  mode: ${APPLY ? 'APPLY (writing)' : 'DRY RUN (no writes)'}\n`);

  if (ADMIN_PASSWORD) {
    const login = await api('POST', '/auth/login', { username: ADMIN_EMAIL, password: ADMIN_PASSWORD, tenantCode: TENANT });
    TOKEN = login.token ?? login.accessToken;
  } else {
    const jwt = require('jsonwebtoken');
    TOKEN = jwt.sign({ userId: 'iteam-import-cli', email: ADMIN_EMAIL, tenantId: TENANT, role: 'Admin' }, process.env.AUTH_SECRET, { algorithm: 'HS256', expiresIn: 3600 });
  }

  const programs = (await api('GET', '/programs?limit=500')).programs ?? [];
  const progByName = new Map(programs.map((p) => [norm(p.name), p]));
  const years = (await api('GET', '/academic-years')).years ?? [];
  const activeYear = years.find((y) => y.isActive) ?? null;

  // Resolve the mapping up front so a bad programme name fails before any write.
  const resolved = new Map();
  const unresolved = [];
  for (const [file, filiere, progName, prefix] of MAP) {
    const p = progByName.get(norm(progName));
    if (!p) { unresolved.push(`${file} / "${filiere}" → no programme named "${progName}"`); continue; }
    resolved.set(`${file}|${norm(filiere)}`, { program: p, prefix });
  }
  if (unresolved.length) {
    console.error('  cannot resolve these programme names — aborting before any write:');
    for (const u of unresolved) console.error(`   • ${u}`);
    process.exit(1);
  }

  const existing = (await api('GET', '/modules?limit=1000')).modules ?? [];
  const byCode = new Map(existing.map((m) => [norm(m.code), m]));

  let created = 0, updated = 0, skipped = 0, failed = 0;
  const problems = [];
  const seenCodes = new Set();
  const unitsByProgram = new Map();
  let rowsSeen = 0;

  for (const [file, filiere, , ] of MAP) {
    const abs = path.join(DATA, file);
    if (!fs.existsSync(abs)) { problems.push(`${file}: not found on disk`); continue; }
    const wb = XLSX.readFile(abs);
    const rows = XLSX.utils.sheet_to_json(wb.Sheets['Feuil1'], { header: 1, defval: null, raw: false });
    const hit = resolved.get(`${file}|${norm(filiere)}`);

    for (const r of rows.slice(1)) {
      if (clean(r[C.filiere]) !== filiere) continue;
      const name = clean(r[C.name]);
      if (!name) continue; // UE-header rows carry no MODULE
      rowsSeen++;

      const rawCode = clean(r[C.code]);
      const code = `${hit.prefix}-${rawCode ?? norm(name).replace(/[^a-z0-9]+/g, '-').slice(0, 24)}`;
      const unit = clean(r[C.unit]);
      const semester = Number(clean(r[C.semestre]));
      if (!Number.isInteger(semester) || semester < 1) { failed++; problems.push(`${code}: semester "${r[C.semestre]}" is not a positive integer`); continue; }

      if (seenCodes.has(norm(code))) { skipped++; continue; } // duplicate row within the workbooks
      seenCodes.add(norm(code));

      if (unit) {
        const k = hit.program.id;
        if (!unitsByProgram.has(k)) unitsByProgram.set(k, new Set());
        unitsByProgram.get(k).add(`${semester}|${norm(unit)}`);
      }

      // A module's position is (année d'études, semestre 1|2) — modules 0006,
      // feedback #381. The workbook carries a cumulative semester (1…6) plus
      // the Niveau; the year comes from the Niveau when it parses, else from
      // the cumulative number.
      const niveau = Number(String(clean(r[C.niveau]) ?? '').match(/^(\d)/)?.[1]);
      const studyYear = Number.isInteger(niveau) && niveau > 0 ? niveau : Math.floor((semester - 1) / 2) + 1;
      const semInYear = ((semester - 1) % 2) + 1;
      const body = {
        programId: String(hit.program.id),
        name,
        code,
        studyYear,
        semester: semInYear,
        credits: num(r[C.ects]) ?? 0,
        ...(unit ? { unit } : {}),
        ...(num(r[C.coef]) != null ? { coefficient: num(r[C.coef]) } : {}),
        ...(clean(r[C.regime]) ? { regime: clean(r[C.regime]) } : {}),
        // null = PERMANENT (every academic year until changed) — feedback #394.
        academicYearId: null,
      };

      const prev = byCode.get(norm(code));
      try {
        if (!prev) {
          if (APPLY) await write('POST', '/modules', body);
          created++;
        } else {
          // Only patch when the workbook actually disagrees — keeps a re-run at
          // zero writes instead of churning updated_at across 367 rows.
          const differs = prev.name !== name || prev.semester !== semInYear || (prev.studyYear ?? 1) !== studyYear || (prev.unit ?? null) !== (unit ?? null)
            || Number(prev.credits ?? 0) !== Number(body.credits)
            || (body.coefficient !== undefined && Number(prev.coefficient ?? 0) !== Number(body.coefficient));
          if (!differs) { skipped++; continue; }
          if (APPLY) {
            await write('PATCH', `/modules/${prev.id}`, {
              name, studyYear, semester: semInYear, credits: body.credits, unit: unit ?? null,
              ...(body.coefficient !== undefined ? { coefficient: body.coefficient } : {}),
              ...(body.regime ? { regime: body.regime } : {}),
            });
          }
          updated++;
        }
      } catch (e) { failed++; problems.push(`${code} "${name}": ${e.message}`); }
    }
  }

  const totalUnits = [...unitsByProgram.values()].reduce((n, s) => n + s.size, 0);
  console.log(`  module rows read : ${rowsSeen}`);
  console.log(`  UE instances     : ${totalUnits}  (set as the \`unit\` label on their modules)`);
  console.log(`  academic year    : modules are written PERMANENT (every year until changed)${activeYear ? `; header year now ${activeYear.name}` : ''}\n`);
  console.log(`  created ${created}   updated ${updated}   unchanged ${skipped}   failed ${failed}`);

  if (problems.length) {
    console.log(`\n  ── ${problems.length} problem(s) ──`);
    for (const p of problems.slice(0, 30)) console.log(`  • ${p}`);
    if (problems.length > 30) console.log(`  … and ${problems.length - 30} more`);
  }
  console.log('\n  NOTE: UE-level UNIT CODE / COEFFICIENTS / ECTS are not stored — a UE is a');
  console.log('  free-text label on its modules, and there is no live UE table to hold them.');
  if (!APPLY) console.log('\n  DRY RUN — nothing written. Re-run with --apply.\n'); else console.log('');
})().catch((e) => { console.error('\nFATAL:', e.message); process.exit(1); });
