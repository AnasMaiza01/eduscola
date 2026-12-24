#!/usr/bin/env node
/**
 * Fill BLANK fields of one year's iteam_university students from its roster workbook, through the HTTP API.
 * Creates nobody, moves nobody, overwrites nothing. Dry run unless --apply.
 *
 *   AUTH_SECRET=… GATEWAY_URL=… node scripts/fill-iteam-students.mjs <file.xlsx> --year=2024/2025 [--apply]
 */
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const XLSX = require('xlsx');
const jwt = require('jsonwebtoken');

const TENANT = 'iteam_university';
const APPLY = process.argv.includes('--apply');
const FILE = process.argv.slice(2).find((a) => !a.startsWith('--'));
const YEAR_NAME = process.argv.find((a) => a.startsWith('--year='))?.slice(7);
const { AUTH_SECRET, GATEWAY_URL } = process.env;
if (!FILE || !YEAR_NAME || !AUTH_SECRET || !GATEWAY_URL) {
  console.error('usage: AUTH_SECRET=… GATEWAY_URL=… fill-iteam-students.mjs <file.xlsx> --year=YYYY/YYYY [--apply]');
  process.exit(1);
}

const clean = (v) => String(v ?? '').trim().replace(/\s+/g, ' ');
const norm = (v) => clean(v).toLowerCase();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let yearId = null;
async function api(method, url, body, attempt = 0) {
  const token = jwt.sign({ userId: 'iteam-import-cli', email: 'iteam-import-cli@local', tenantId: TENANT, role: 'Admin' }, AUTH_SECRET, { algorithm: 'HS256', expiresIn: 300 });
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
  return JSON.parse(text);
}

/** API field → [column of the export, column of the workbook]. */
const FIELDS = { emailPro: ['email_pro', 'Email Pro'], phone1: ['phone1', 'Tel2'], bacYear: ['bac_year', 'Année Bac'], bacType: ['bac_type', 'Type Bac'] };

(async () => {
  const year = (await api('GET', '/academic-years')).years.find((y) => y.name === YEAR_NAME);
  if (!year) throw new Error(`academic year ${YEAR_NAME} does not exist`);
  yearId = String(year.id);
  const students = (await api('GET', `/students/export?academicYearId=${yearId}`)).students.filter((s) => String(s.academic_year_id) === yearId);
  const wb = XLSX.readFile(FILE);
  const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: '', raw: true }).filter((r) => clean(r['Nom']));
  const filled = {};
  let patched = 0;
  let unmatched = 0;
  for (const r of rows) {
    const id = norm(r['CIN / Passeport']);
    const emails = [norm(r['Email Pro']), norm(r['EmailPerso'])].filter(Boolean);
    const hits = students.filter((s) => (id && (norm(s.cin) === id || norm(s.passport) === id)) || emails.includes(norm(s.email)));
    // Two records of one person (same id and name) are both filled; two different people are left alone.
    if (!hits.length || new Set(hits.map((h) => `${norm(h.cin || h.passport)}|${norm(h.name)}`)).size > 1) { unmatched++; continue; }
    for (const hit of hits) {
      const patch = {};
      for (const [field, [column, header]] of Object.entries(FIELDS)) {
        const value = field === 'emailPro' ? norm(r[header]) : clean(r[header]);
        if (value && !clean(hit[column])) { patch[field] = value; filled[field] = (filled[field] ?? 0) + 1; }
      }
      if (!Object.keys(patch).length) continue;
      patched++;
      if (APPLY) { await api('PATCH', `/students/${hit.id}`, patch); await sleep(120); }
    }
  }
  console.log(`${APPLY ? 'APPLIED' : 'DRY RUN'} ${YEAR_NAME}: ${rows.length} rows, ${patched} student records to fill, ${unmatched} rows unmatched or ambiguous`, filled);
})().catch((e) => { console.error(e.message); process.exit(1); });
