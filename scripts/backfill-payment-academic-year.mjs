#!/usr/bin/env node
/* eslint-disable no-console */
/**
 * backfill-payment-academic-year.mjs — tag charges that carry NO academic year
 * with their student's year, so they show up on the year-scoped Paiements tab.
 *
 *   node scripts/backfill-payment-academic-year.mjs            # DRY RUN
 *   node scripts/backfill-payment-academic-year.mjs --apply
 *
 * Env: GATEWAY_URL (default http://localhost:4020), TENANT (default
 * iteam_university), AUTH_SECRET (mints a short-lived Admin token, like the
 * iTeam importers — no default).
 *
 * WHY: the academic-year selector (Phase 36) scopes every list by
 * `academic_year_id = <selected>`. Charges created before it existed have a
 * NULL year and therefore appear under NO header year — an admin cannot reach
 * their Receipt button at all. Their student's own year is the right home:
 * that is exactly what `create` defaults to for new charges.
 *
 * Drives the HTTP API (PATCH /payments/:id { academicYearId }), never SQL, so
 * plugin validation and tenant scoping apply. Idempotent: a second run finds
 * nothing to do. Charges whose student has no year are REPORTED, not guessed.
 */
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const jwt = require('jsonwebtoken');

const GATEWAY = (process.env.GATEWAY_URL ?? 'http://localhost:4020').replace(/\/$/, '');
const TENANT = (process.env.TENANT ?? 'iteam_university').replace(/-/g, '_'); // people type the hyphen form (iteam-university)
const APPLY = process.argv.includes('--apply');
const SECRET = process.env.AUTH_SECRET;
if (!SECRET) {
  console.error('set AUTH_SECRET — no default');
  process.exit(2);
}
const token = jwt.sign({ userId: 'backfill-cli', email: `backfill@${TENANT}.local`, tenantId: TENANT, role: 'Admin' }, SECRET, { algorithm: 'HS256', expiresIn: 600 });

async function api(method, path, body) {
  const r = await fetch(`${GATEWAY}${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, 'X-Tenant-Code': TENANT, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const json = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${method} ${path} → ${r.status} ${json.message ?? ''}`);
  return json;
}

const payments = (await api('GET', '/payments')).payments ?? [];
const untagged = payments.filter((p) => !p.academicYearId);
console.log(`${TENANT}: ${payments.length} charges, ${untagged.length} without an academic year${APPLY ? '' : '  (DRY RUN — pass --apply to write)'}`);

const yearOf = new Map();
let tagged = 0;
let skipped = 0;
for (const p of untagged) {
  const sid = String(p.studentId);
  if (!yearOf.has(sid)) {
    const s = (await api('GET', `/students/${sid}`)).student ?? null;
    yearOf.set(sid, s?.academic_year_id ?? s?.academicYearId ?? null);
  }
  const year = yearOf.get(sid);
  if (!year) {
    skipped += 1;
    console.log(`  #${p.id} ${p.invoiceNumber ?? ''} student ${sid}: student has no academic year — left untouched`);
    continue;
  }
  console.log(`  #${p.id} ${p.invoiceNumber ?? ''} student ${sid} → academic year ${year}${APPLY ? '' : ' (would set)'}`);
  if (APPLY) {
    await api('PATCH', `/payments/${p.id}`, { academicYearId: String(year) });
    tagged += 1;
  }
}
console.log(`${APPLY ? 'tagged' : 'would tag'} ${APPLY ? tagged : untagged.length - skipped}, skipped ${skipped}`);
