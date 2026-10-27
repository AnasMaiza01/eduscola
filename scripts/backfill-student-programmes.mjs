#!/usr/bin/env node
/**
 * backfill-student-programmes.mjs — make every student's filière the one of the
 * class they are in (feedback #488).
 *
 *   TENANT=iteam_university node scripts/backfill-student-programmes.mjs          # dry run
 *   TENANT=iteam_university node scripts/backfill-student-programmes.mjs --apply  # write
 *
 * Going forward the classes plugin stamps the class's filière on a student when
 * they are assigned (applyMembership); this fixes the rows assigned BEFORE that,
 * whose `program_id` is whatever the import or an old edit left — e.g. a student
 * in "ING TC 1ère année G1" carrying a Mastère. Only students whose class has a
 * filière are touched; a class without one never clears anything.
 *
 * Drives the HTTP API (PATCH /students/:id {programId}), not SQL, so plugin
 * validation, events and tenant scoping apply. Dry-run by default; paced to stay
 * under the rate limit. Env: GATEWAY_URL (default http://localhost:4010 — the DEV
 * stack; point at 4020 deliberately), TENANT (required), AUTH_SECRET (required;
 * mints a short-lived Admin token like load-next-feedback.sh).
 */
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const jwt = require('jsonwebtoken');

const GATEWAY = process.env.GATEWAY_URL ?? 'http://localhost:4010';
const TENANT = process.env.TENANT?.replace(/-/g, '_'); // people type the hyphen form (iteam-university)
const SECRET = process.env.AUTH_SECRET;
const APPLY = process.argv.includes('--apply');
const DELAY = Number(process.env.WRITE_DELAY_MS ?? 120);
if (!TENANT || !SECRET) { console.error('TENANT and AUTH_SECRET are required (no defaults).'); process.exit(1); }

const token = jwt.sign({ userId: 'backfill-cli', email: `backfill@${TENANT}.local`, tenantId: TENANT, role: 'Admin' }, SECRET, { algorithm: 'HS256', expiresIn: 1800 });
const headers = { authorization: `Bearer ${token}`, 'x-tenant-code': TENANT, 'content-type': 'application/json' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function call(method, path, body) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const res = await fetch(`${GATEWAY}${path}`, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) });
    if (res.status === 429) { await sleep(Number(res.headers.get('retry-after') ?? 5) * 1000); continue; }
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`${method} ${path} → ${res.status} ${json.message ?? ''}`);
    return json;
  }
  throw new Error(`${method} ${path} kept answering 429`);
}

// /students/export carries the full row (the list is deliberately narrow).
const students = (await call('GET', '/students/export')).students ?? [];
// /classes answers with real classes or, on a cohort tenant, the cohorts.
const classes = (await call('GET', '/classes')).classes ?? [];
const classById = new Map(classes.map((c) => [String(c.id), c]));

const todo = [];
for (const s of students) {
  if (!s.class_id) continue;
  const c = classById.get(String(s.class_id));
  if (!c?.program_id) continue;
  if (String(s.program_id ?? '') !== String(c.program_id)) todo.push({ id: s.id, name: s.name, from: s.program_id ?? null, to: String(c.program_id), cls: c.name });
}

console.log(`${students.length} students, ${classes.length} classes; ${todo.length} student(s) whose filière differs from their class's.`);
for (const t of todo.slice(0, 40)) console.log(`  #${t.id} ${t.name} (${t.cls}): ${t.from ?? '—'} → ${t.to}`);
if (todo.length > 40) console.log(`  … and ${todo.length - 40} more`);
if (!APPLY) { console.log('\nDry run — nothing written. Re-run with --apply.'); process.exit(0); }

let ok = 0; let failed = 0;
for (const t of todo) {
  try { await call('PATCH', `/students/${t.id}`, { programId: t.to }); ok++; } catch (e) { failed++; console.error(`  ✗ #${t.id}: ${e.message}`); }
  await sleep(DELAY);
}
console.log(`\nUpdated ${ok}, failed ${failed}.`);
process.exit(failed ? 1 : 0);
