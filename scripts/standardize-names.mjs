#!/usr/bin/env node
/**
 * standardize-names.mjs — write existing students' and teachers' names the way new ones are saved
 * (feedback #771): surname in capitals, first name capitalised. Dry run by default.
 *
 *   node scripts/standardize-names.mjs <tenant> [--env=dev|prod] [--csv=file] [--only=students|teachers] [--limit=n] [--apply]
 *
 * Goes through the HTTP API, one academic year at a time for students. Before writing, the old
 * values are saved under files_to_import/analysis/ (gitignored). Idempotent.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import jwt from 'jsonwebtoken';
import { resolveEnv } from './lib/feedback-env.mjs';
import { formatFirstName, formatFullName, formatLastName, namePartsSwapped } from '../packages/contracts/src/person-name.ts';

const args = process.argv.slice(2);
const APPLY = args.includes('--apply');
const tenant = args.find((a) => !a.startsWith('--'))?.replace(/-/g, '_');
const env = resolveEnv(args.find((a) => a.startsWith('--env='))?.slice(6) ?? 'dev');
if (!tenant || !env.authSecret) throw new Error('usage: standardize-names.mjs <tenant> [--env=dev|prod] [--apply]');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const token = () => jwt.sign({ userId: 'names-cli', email: `names@${tenant}.local`, tenantId: tenant, role: 'Admin' }, env.authSecret, { algorithm: 'HS256', expiresIn: 300 });

async function call(method, path, yearId, body) {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const res = await fetch(`${env.gatewayUrl}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token()}`, 'X-Tenant-Code': tenant, ...(yearId ? { 'X-Academic-Year': String(yearId) } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (res.status === 429) { await sleep(Math.min(Number(res.headers.get('retry-after')) || 10, 65) * 1000); continue; }
    if (!res.ok) throw new Error(`${method} ${path} -> ${res.status} ${(await res.text()).slice(0, 200)}`);
    if (method !== 'GET') await sleep(650); // under the gateway's 100 requests a minute
    return res.json();
  }
  throw new Error(`${method} ${path} -> still rate limited`);
}

/** The fields to send for one row, or null when it is already written correctly. */
function changes(row) {
  const first = row.first_name?.trim() ?? '';
  const last = row.last_name?.trim() ?? '';
  const next = {};
  if (first && formatFirstName(first) !== row.first_name) next.first_name = formatFirstName(first);
  if (last && formatLastName(last) !== row.last_name) next.last_name = formatLastName(last);
  const name = formatFullName(row.name ?? '', first, last);
  if (name && name !== row.name) next.name = name;
  if (!Object.keys(next).length) return null;
  // Always send the full name with a part, so the server never re-composes (and re-orders) it.
  return { ...next, name: name || row.name };
}

const work = [];
let unclear = 0;
const swapped = [];
const collect = (kind, rows, yearId) => {
  for (const row of rows) {
    if (namePartsSwapped(row.name ?? '', row.first_name, row.last_name)) { swapped.push(`${kind} ${row.id}: ${row.name}`); continue; }
    const next = changes(row);
    if (next) work.push({ kind, id: row.id, yearId, before: { name: row.name, first_name: row.first_name, last_name: row.last_name }, after: next });
    else if (!(row.first_name && row.last_name) && row.name === row.name?.toUpperCase()) unclear += 1;
  }
};

const seen = new Set();
for (const year of (await call('GET', '/academic-years')).years) {
  const { students } = await call('GET', `/students/export?academicYearId=${year.id}`, year.id);
  collect('students', students.filter((s) => !seen.has(String(s.id)) && seen.add(String(s.id))), year.id);
}
collect('teachers', (await call('GET', '/teachers/export')).teachers);

for (const kind of ['students', 'teachers']) {
  const mine = work.filter((w) => w.kind === kind);
  console.log(`${kind}: ${mine.length} to rewrite`);
  for (const w of mine.slice(0, 8)) console.log(`   ${w.before.name}  ->  ${w.after.name}`);
}
if (swapped.length) console.log(`${swapped.length} row(s) left alone, first name and surname look swapped:\n   ${swapped.join('\n   ')}`);
console.log(`${unclear} all-capitals name(s) left as typed: no separate first and last name on file.`);

const csvPath = args.find((a) => a.startsWith('--csv='))?.slice(6);
if (csvPath) {
  const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = work.map((w) => [w.kind, w.id, w.before.name, w.before.first_name, w.before.last_name, w.after.name].map(q).join(','));
  writeFileSync(csvPath, ['kind,id,name_now,first_name_now,last_name_now,name_after', ...lines].join('\n') + '\n', { mode: 0o600 });
  console.log(`proposed changes written to ${csvPath}`);
}

const only = args.find((a) => a.startsWith('--only='))?.slice(7);
if (only && only !== 'students' && only !== 'teachers') throw new Error('--only is students or teachers');
const limit = Number(args.find((a) => a.startsWith('--limit='))?.slice(8) ?? Infinity);
const selected = work.filter((w) => !only || w.kind === only).slice(0, limit);

if (!APPLY) {
  console.log('\nDry run — nothing written. Re-run with --apply.');
} else {
  mkdirSync('files_to_import/analysis', { recursive: true });
  const backup = `files_to_import/analysis/names-before-${env.name}-${tenant}-${Date.now()}.json`;
  writeFileSync(backup, JSON.stringify(selected, null, 1), { mode: 0o600 });
  console.log(`old values saved to ${backup}`);
  let done = 0;
  for (const w of selected) {
    await call('PATCH', `/${w.kind}/${w.id}`, w.yearId, w.after);
    if (++done % 200 === 0) console.log(`  ${done}/${selected.length}`);
  }
  console.log(`${done} row(s) rewritten.`);
}
