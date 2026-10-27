#!/usr/bin/env node
/* eslint-disable no-console */
/**
 * backfill-class-programs.mjs — assign a programme (filière) + year level to
 * classes that carry neither, since there is no clean source to derive them
 * from.
 *
 *   node scripts/backfill-class-programs.mjs            # DRY RUN
 *   node scripts/backfill-class-programs.mjs --apply
 *
 * Env: GATEWAY_URL (default http://localhost:4010 — the DEV stack; point at
 * 4020 for prod), TENANT (default acme), AUTH_SECRET (mints a short-lived
 * Admin token like the iTeam importers — no default).
 *
 * WHY: `classes__class.program_id`/`level` are new columns (see the
 * classes plugin's 0007_class_program_level migration) — a class is a course
 * SECTION, and its programme/level are facts about the class itself, never
 * derived from whichever course it happens to teach (that assumption is what
 * an earlier version of the class page got wrong). Existing classes have
 * neither set and there is no real curriculum link to derive one from, so
 * each is given a RANDOM programme from this tenant's own catalogue + a
 * random year level — a placeholder better than a blank "—" until an admin
 * picks the real one from the class's edit form. A migration has no bus
 * access to the programs plugin, so this is a script, same convention as
 * backfill-payment-academic-year.mjs / backfill-timetable-academic-year.mjs.
 *
 * Drives the HTTP API (PATCH /classes/:id { programId, level }), never SQL,
 * so plugin validation and tenant scoping apply. Idempotent: a second run
 * finds nothing to do (only classes with neither field set are touched).
 */
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const jwt = require('jsonwebtoken');

const GATEWAY = (process.env.GATEWAY_URL ?? 'http://localhost:4010').replace(/\/$/, '');
const TENANT = (process.env.TENANT ?? 'acme').replace(/-/g, '_'); // people type the hyphen form (iteam-university)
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

// Year levels — the class's OWN "level" (year within a programme, e.g.
// "2ème année"), distinct from a programme's own `level` (Licence/Master/
// Ingénieur — a degree type). Mirrors CLASS_LEVELS in ClassesPage.tsx.
const LEVELS = ['1ère année', '2ème année', '3ème année', '4ème année', '5ème année'];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function api(method, path, body) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const r = await fetch(`${GATEWAY}${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, 'X-Tenant-Code': TENANT, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (r.status === 429) { await sleep(3000); continue; } // RATE_LIMIT — back off, don't raise it
    const text = await r.text();
    return { ok: r.ok, status: r.status, body: text ? JSON.parse(text) : null };
  }
  return { ok: false, status: 429, body: null };
}

const classes = (await api('GET', '/classes')).body?.classes ?? [];
const programs = (await api('GET', '/programs')).body?.programs ?? [];

const unset = classes.filter((c) => !c.program_id && !c.level);
console.log(`${TENANT} @ ${GATEWAY}`);
console.log(`  ${classes.length} classes, ${unset.length} with no program/level set${APPLY ? '' : '   (DRY RUN — pass --apply to write)'}`);

if (!programs.length) {
  console.log('  no programs in this tenant — nothing to assign, leaving classes untouched');
  process.exit(0);
}

let ok = 0, failed = 0;
for (const c of unset) {
  const program = programs[Math.floor(Math.random() * programs.length)];
  const level = LEVELS[Math.floor(Math.random() * LEVELS.length)];
  console.log(`  #${c.id} ${c.name} -> ${program.code} — ${program.name}, ${level}${APPLY ? '' : ' (would set)'}`);
  if (!APPLY) continue;
  const r = await api('PATCH', `/classes/${c.id}`, { programId: String(program.id), level });
  if (r.ok) ok++;
  else { failed++; console.log(`    ✗ class ${c.id} -> ${r.status} ${JSON.stringify(r.body)?.slice(0, 120)}`); }
  await sleep(120);
}
if (APPLY) console.log(`  assigned ${ok}/${unset.length}${failed ? `, ${failed} failed` : ''}`);
