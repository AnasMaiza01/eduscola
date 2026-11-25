#!/usr/bin/env node
/**
 * stages-data-report.mjs — READ-ONLY report for the QA report « Parcours Stages » (2026-11-25).
 * It changes nothing, anywhere: every call is a GET.
 *
 *   TENANT=iteam_university AUTH_SECRET=… GATEWAY_URL=http://localhost:4020 node scripts/stages-data-report.mjs [--json]
 *
 * Env (no credential has a default): AUTH_SECRET (mints a 5-minute Admin token for TENANT, like the
 * other data scripts — on prod, the secret of the pm2 process), TENANT (required, no default),
 * GATEWAY_URL (default the DEV gateway http://localhost:4010).
 *
 * SECTIONS
 *   L1  Student ACCOUNTS (Student role in this school) whose e-mail matches no student RECORD — the
 *       duplicate accounts that saw an empty internship list and a 403 on « Déclarer ». For each, the
 *       student records with the same name (accents, case and word order ignored) are listed as
 *       merge candidates. Nothing is merged: the school decides from this list (decision Q6).
 *   L6  Internship files without a type (legacy, created before a type became mandatory), with
 *       their status. Left untouched on purpose (decision Q8); this is the count.
 *   L12 Company supervisors who read files through the unverified fallback (latest 200 reads).
 *
 * Output: plain text, or JSON with --json. Paced well under the gateway's rate limits.
 */
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(ROOT, 'package.json'));
const jwt = require('jsonwebtoken');

const AUTH_SECRET = process.env.AUTH_SECRET;
const TENANT = process.env.TENANT;
const GATEWAY = (process.env.GATEWAY_URL || 'http://localhost:4010').replace(/\/$/, '');
const JSON_OUT = process.argv.includes('--json');
if (!AUTH_SECRET) { console.error('AUTH_SECRET is required (no default).'); process.exit(2); }
if (!TENANT) { console.error('TENANT is required (no default), e.g. TENANT=iteam_university.'); process.exit(2); }

const token = jwt.sign(
  { userId: 'stages-data-report', email: `stages-data-report@${TENANT}.local`, tenantId: TENANT, role: 'Admin', emailVerified: true },
  AUTH_SECRET,
  { algorithm: 'HS256', expiresIn: 300 },
);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function get(url, attempt = 0) {
  const res = await fetch(`${GATEWAY}${url}`, { headers: { Authorization: `Bearer ${token}`, 'X-Tenant-Code': TENANT } });
  if (res.status === 429 && attempt < 5) {
    await sleep(Number(res.headers.get('retry-after')) * 1000 || 5000 * 2 ** attempt);
    return get(url, attempt + 1);
  }
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`GET ${url} → ${res.status}: ${body?.message ?? ''}`);
  await sleep(300);
  return body;
}

/** Name key: accents, case, punctuation and word order ignored (« ABADA Mouhammed » = « mouhammed abada »). */
const nameKey = (s) => String(s ?? '')
  .normalize('NFD').replace(/[̀-ͯ]/g, '')
  .toLowerCase().replace(/[^a-z0-9 ]+/g, ' ')
  .split(/\s+/).filter(Boolean).sort().join(' ');

const [{ users = [] }, { students = [] }, { internships = [] }, fallback] = [
  await get('/users'),
  await get('/students/export'),
  await get('/internships'),
  await get('/internships/company-fallback-accesses?limit=200').catch((e) => ({ error: e.message, accesses: [] })),
];

// --- L1 ---------------------------------------------------------------------------------------
const recordEmails = new Set(students.map((s) => String(s.email ?? '').trim().toLowerCase()).filter(Boolean));
const byName = new Map();
for (const s of students) {
  for (const n of [s.name, [s.first_name, s.last_name].filter(Boolean).join(' ')]) {
    const k = nameKey(n);
    if (!k) continue;
    if (!byName.has(k)) byName.set(k, new Map());
    byName.get(k).set(String(s.id), { id: String(s.id), name: s.name, email: s.email ?? null });
  }
}
const orphanAccounts = users
  .filter((u) => u.role === 'Student' && !recordEmails.has(String(u.email ?? '').trim().toLowerCase()))
  .map((u) => ({
    userId: u.id, email: u.email, fullName: u.fullName ?? null, createdAt: u.createdAt ?? null,
    candidates: [...(byName.get(nameKey(u.fullName))?.values() ?? [])],
  }));

// --- L6 ---------------------------------------------------------------------------------------
const typeless = internships.filter((i) => !i.typeId);
const typelessByStatus = typeless.reduce((acc, i) => ({ ...acc, [i.status]: (acc[i.status] ?? 0) + 1 }), {});

const report = {
  tenant: TENANT, gateway: GATEWAY, at: new Date().toISOString(),
  l1: { studentAccounts: users.filter((u) => u.role === 'Student').length, studentRecords: students.length, accountsWithoutRecord: orphanAccounts },
  l6: { internships: internships.length, typeless: typeless.length, typelessByStatus, files: typeless.map((i) => ({ id: i.id, student: i.studentName, status: i.status, startDate: i.startDate, endDate: i.endDate })) },
  l12: fallback.error ? { error: fallback.error } : { accesses: fallback.accesses ?? [] },
};

if (JSON_OUT) {
  console.log(JSON.stringify(report, null, 2));
} else {
  console.log(`\n  Stages data report — ${TENANT} @ ${GATEWAY} — read-only\n`);
  console.log(`  L1  ${report.l1.studentAccounts} Student accounts, ${report.l1.studentRecords} student records, ${orphanAccounts.length} account(s) with no record:`);
  for (const a of orphanAccounts) {
    const c = a.candidates.length ? a.candidates.map((x) => `#${x.id} ${x.name} <${x.email ?? '—'}>`).join('; ') : 'no record with the same name';
    console.log(`      ${a.email}  (${a.fullName ?? 'no name'})  →  ${c}`);
  }
  console.log(`\n  L6  ${typeless.length} of ${internships.length} internship file(s) have no type: ${JSON.stringify(typelessByStatus)}`);
  for (const f of report.l6.files) console.log(`      #${f.id}  ${f.student ?? '—'}  ${f.status}  ${f.startDate} → ${f.endDate}`);
  if (report.l12.error) console.log(`\n  L12 not available: ${report.l12.error}`);
  else {
    const per = new Map();
    for (const a of report.l12.accesses) per.set(a.email, (per.get(a.email) ?? new Set()).add(a.internshipId));
    console.log(`\n  L12 ${report.l12.accesses.length} recent read(s) through the unverified fallback, by ${per.size} supervisor(s):`);
    for (const [email, ids] of per) console.log(`      ${email}  →  file(s) ${[...ids].map((x) => `#${x}`).join(', ')}`);
  }
  console.log('\n  Nothing was changed.\n');
}
