#!/usr/bin/env node
/**
 * import-health-supervisors.mjs — the departments (services) of ONE hospital and
 * their supervisors (encadrants), from a hospital allocation sheet transcribed to JSON.
 *
 *   TENANT=… AUTH_SECRET=… GATEWAY_URL=… node scripts/import-health-supervisors.mjs <file.json>           # dry run
 *   TENANT=… AUTH_SECRET=… GATEWAY_URL=… node scripts/import-health-supervisors.mjs <file.json> --apply   # write
 *
 * Env, none with a default (each decides WHERE the data lands): TENANT (the school's
 * code), AUTH_SECRET (of that stack: mints a short-lived Admin token, like the other
 * data scripts), GATEWAY_URL (dev http://localhost:4010, prod http://localhost:4020).
 *
 * File (kept under gitignored data/ — it names people and their phone numbers):
 *   { "hospital": "Charles Nicolle",
 *     "departments": [ { "name": "Cardiologie", "supervisors": [
 *       { "name": "…", "phones": ["…"], "classLabel": "…", "startDate": "YYYY-MM-DD",
 *         "endDate": "YYYY-MM-DD", "schedule": "…", "note": "…" } ] } ] }
 *
 * WHAT IT DOES (HTTP API only, idempotent — a second run changes nothing)
 *   - finds the hospital whose French name CONTAINS `hospital` (accents and case
 *     ignored); it never creates a hospital and stops if none or several match;
 *   - a department is matched by name ("Service de Pédiatrie" = "Pédiatrie"); a
 *     missing one is created with a quota of 0 — the sheets carry no quota, and
 *     raising one is the school's decision (it is also capped by the DRS region);
 *   - a supervisor is matched inside its department by name + class + start date;
 *     a missing one is created, one whose other fields differ is updated.
 *   It never deletes anything and never touches students or placements.
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(ROOT, 'package.json'));
const jwt = require('jsonwebtoken');

const args = process.argv.slice(2);
const APPLY = args.includes('--apply');
const FILE = args.find((arg) => !arg.startsWith('--'));
const { TENANT, AUTH_SECRET, GATEWAY_URL } = process.env;

const fail = (message) => {
  console.error(message);
  process.exit(1);
};
if (!FILE) fail('usage: node scripts/import-health-supervisors.mjs <file.json> [--apply]');
if (!TENANT) fail('set TENANT (no default) — the code of the school to write to');
if (!AUTH_SECRET) fail('set AUTH_SECRET (no default)');
if (!GATEWAY_URL) fail('set GATEWAY_URL (no default) — http://localhost:4010 is dev, http://localhost:4020 is prod');

const sheet = JSON.parse(readFileSync(FILE, 'utf8'));
if (typeof sheet.hospital !== 'string' || !Array.isArray(sheet.departments)) fail(`${FILE}: "hospital" and "departments" are required`);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const token = jwt.sign(
  { userId: 'import-health-supervisors', email: `import-health@${TENANT}.local`, tenantId: TENANT, role: 'Admin', emailVerified: true },
  AUTH_SECRET,
  { algorithm: 'HS256', expiresIn: 900 },
);

async function call(method, url, body, attempt = 0) {
  const res = await fetch(`${GATEWAY_URL}/health-plugin${url}`, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Tenant-Code': TENANT, Authorization: `Bearer ${token}` },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (res.status === 429 && attempt < 6) {
    await sleep(Number(res.headers.get('retry-after')) * 1000 || 5000 * 2 ** attempt);
    return call(method, url, body, attempt + 1);
  }
  const text = await res.text();
  let parsed = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    /* non-JSON */
  }
  if (!res.ok) {
    const message = parsed?.message ?? text.slice(0, 200);
    throw new Error(`${method} ${url} → ${res.status}: ${Array.isArray(message) ? message.join('; ') : message}`);
  }
  if (method !== 'GET') await sleep(700); // stays under the gateway's ~100 requests/min
  return parsed;
}

const norm = (value) =>
  String(value ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const departmentKey = (name) => norm(name).replace(/^service (de la |de l |des |du |de |d )/, '');
const supervisorKey = (s) => [norm(s.name), norm(s.classLabel), s.startDate ?? ''].join('|');
const wanted = (s) => ({
  name: s.name,
  phones: s.phones ?? [],
  classLabel: s.classLabel ?? null,
  startDate: s.startDate ?? null,
  endDate: s.endDate ?? null,
  schedule: s.schedule ?? null,
  note: s.note ?? null,
});
const same = (a, b) => JSON.stringify(wanted(a)) === JSON.stringify(wanted(b));

async function main() {
  console.log(`${APPLY ? 'APPLY' : 'DRY RUN'} — tenant ${TENANT} at ${GATEWAY_URL}`);
  const { hospitals } = await call('GET', '/hospitals');
  const matches = hospitals.filter((hospital) => norm(hospital.nameFr).includes(norm(sheet.hospital)));
  if (matches.length !== 1) {
    fail(`${matches.length} hospitals match "${sheet.hospital}" in ${TENANT} (${hospitals.length} listed) — expected exactly one. Nothing written.`);
  }
  const hospital = matches[0];
  if (hospital.departments.some((department) => department.supervisors === undefined)) {
    fail('this gateway does not return department supervisors yet — deploy the supervisors change first. Nothing written.');
  }
  console.log(`hospital: ${hospital.nameFr} (#${hospital.id}), ${hospital.departments.length} department(s) already there`);

  const counts = { departmentsCreated: 0, supervisorsCreated: 0, supervisorsUpdated: 0, unchanged: 0 };
  const existing = new Map(hospital.departments.map((department) => [departmentKey(department.name), department]));
  for (const entry of sheet.departments) {
    let department = existing.get(departmentKey(entry.name));
    if (!department) {
      counts.departmentsCreated += 1;
      console.log(`+ department ${entry.name}`);
      if (APPLY) department = (await call('POST', `/hospitals/${hospital.id}/departments`, { name: entry.name, maxQuota: 0 })).department;
    } else if (department.name !== entry.name) {
      console.log(`= department ${entry.name} → existing "${department.name}"`);
    }
    const known = new Map((department?.supervisors ?? []).map((supervisor) => [supervisorKey(supervisor), supervisor]));
    for (const supervisor of entry.supervisors ?? []) {
      const found = known.get(supervisorKey(supervisor));
      const base = `/hospitals/${hospital.id}/departments/${department?.id}/supervisors`;
      if (!found) {
        counts.supervisorsCreated += 1;
        console.log(`   + ${supervisor.name} (${supervisor.classLabel ?? 'no class'})`);
        if (APPLY) await call('POST', base, wanted(supervisor));
      } else if (!same(found, supervisor)) {
        counts.supervisorsUpdated += 1;
        console.log(`   ~ ${supervisor.name} (${supervisor.classLabel ?? 'no class'})`);
        if (APPLY) await call('PATCH', `${base}/${found.id}`, wanted(supervisor));
      } else {
        counts.unchanged += 1;
      }
    }
  }
  console.log(`\n${APPLY ? 'done' : 'would do'}: ${counts.departmentsCreated} department(s) created, ${counts.supervisorsCreated} supervisor(s) created, `
    + `${counts.supervisorsUpdated} updated, ${counts.unchanged} unchanged`);
  if (!APPLY) console.log('dry run — nothing was written; add --apply to write');
}

main().catch((error) => fail(error.message));
