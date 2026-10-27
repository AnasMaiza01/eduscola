#!/usr/bin/env node
/* eslint-disable no-console */
/**
 * backfill-timetable-academic-year.mjs — tag timetable slots that carry NO
 * academic year with their CLASS's year, so they appear under a header year.
 *
 *   node scripts/backfill-timetable-academic-year.mjs            # DRY RUN
 *   node scripts/backfill-timetable-academic-year.mjs --apply
 *
 * Env: GATEWAY_URL (default http://localhost:4010 — the DEV stack; point at
 * 4020 for prod), TENANT (default iteam_university), AUTH_SECRET (mints a
 * short-lived Admin token like the iTeam importers — no default).
 *
 * WHY: the academic-year selector (Phase 36) scopes every list by
 * `academic_year_id = <selected>`, a plain equality — so a NULL year matches NO
 * year and the slot is invisible in the UI under every selection. Slots
 * imported before that defaulting existed have a NULL year: in
 * iteam_university that is 48 of 53 rows, i.e. the timetable looked EMPTY
 * while the data was there all along. (This is what feedback #366, "I want
 * fake data here", actually was.)
 *
 * The class's own year is the right home, and it is a REAL source, not a
 * guess — `create` already defaults a new slot to the active year, and every
 * cohort that carries slots has an academic_year_id. Slots whose class has no
 * year are REPORTED, never guessed. Idempotent: a second run finds nothing.
 *
 * Drives the HTTP API (PATCH /timetable/:id { academicYearId }), never
 * SQL, so plugin validation and tenant scoping apply — same rule as
 * backfill-payment-academic-year.mjs.
 */
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const jwt = require('jsonwebtoken');

const GATEWAY = (process.env.GATEWAY_URL ?? 'http://localhost:4010').replace(/\/$/, '');
const TENANT = (process.env.TENANT ?? 'iteam_university').replace(/-/g, '_'); // people type the hyphen form (iteam-university)
const APPLY = process.argv.includes('--apply');
const SECRET = process.env.AUTH_SECRET;
if (!SECRET) {
  console.error('set AUTH_SECRET — no default');
  process.exit(2);
}
const token = jwt.sign(
  { userId: 'backfill-cli', email: `backfill@${TENANT}.local`, tenantId: TENANT, role: 'Admin' },
  SECRET, { algorithm: 'HS256', expiresIn: 900 },
);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function api(method, path, body) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const r = await fetch(`${GATEWAY}${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (r.status === 429) { await sleep(3000); continue; } // RATE_LIMIT — back off, don't raise it
    const text = await r.text();
    return { ok: r.ok, status: r.status, body: text ? JSON.parse(text) : null };
  }
  return { ok: false, status: 429, body: null };
}

const slots = (await api('GET', '/timetable')).body?.slots ?? [];
const classes = (await api('GET', '/classes')).body?.classes ?? [];
const yearOfClass = new Map(classes.map((c) => [String(c.id), c.academic_year_id ? String(c.academic_year_id) : null]));

const untagged = slots.filter((s) => !s.academicYearId);
const fixable = untagged.filter((s) => yearOfClass.get(String(s.classId)));
const orphan = untagged.filter((s) => !yearOfClass.get(String(s.classId)));

console.log(`${TENANT} @ ${GATEWAY}`);
console.log(`  ${slots.length} slots, ${untagged.length} without an academic year${APPLY ? '' : '   (DRY RUN — pass --apply to write)'}`);
console.log(`  ${fixable.length} can inherit their class's year, ${orphan.length} cannot (class has no year)`);

const byYear = new Map();
for (const s of fixable) {
  const y = yearOfClass.get(String(s.classId));
  byYear.set(y, (byYear.get(y) ?? 0) + 1);
}
for (const [y, n] of byYear) console.log(`    -> academicYearId=${y}: ${n} slot(s)`);
for (const s of orphan) console.log(`    !! slot ${s.id} on class ${s.classId} (${s.className ?? '?'}) — class has no year, SKIPPED`);

if (!APPLY) process.exit(0);

let ok = 0, failed = 0;
for (const s of fixable) {
  const y = yearOfClass.get(String(s.classId));
  const r = await api('PATCH', `/timetable/${s.id}`, { academicYearId: y });
  if (r.ok) ok++;
  else { failed++; console.log(`    ✗ slot ${s.id} -> ${r.status} ${JSON.stringify(r.body)?.slice(0, 120)}`); }
  await sleep(120);
}
console.log(`  tagged ${ok}/${fixable.length}${failed ? `, ${failed} failed` : ''}`);
