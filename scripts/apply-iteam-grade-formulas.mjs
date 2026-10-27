#!/usr/bin/env node
/* eslint-disable no-console */
/**
 * apply-iteam-grade-formulas.mjs — set every iTeam filière's grading rules to
 * the ones the school gave (feedback #554):
 *
 *   Cycle ingénieur                 Mixte 10% CC + 30% DS + 60% Examen   CC 50% CC + 50% épreuves
 *   Licence / préparatoire / Master Mixte 10% CC + 20% DS + 70% Examen   CC 20% CC + 80% épreuves
 *
 *   node scripts/apply-iteam-grade-formulas.mjs            # DRY RUN
 *   node scripts/apply-iteam-grade-formulas.mjs --apply
 *
 * Env: GATEWAY_URL (default http://localhost:4010 — the DEV stack; point at
 * 4020 for prod), AUTH_SECRET (mints a short-lived Admin token like the other
 * iTeam scripts — no default). Refuses any tenant but iteam_university.
 *
 * WHY: the import stored the Mixte rule as CC_40_EX_60 / CC_30_EX_70, lumping
 * the CC and DS marks into one "CC 40 %" — so a DS mark weighed nothing and
 * the CC note alone carried 40 % (feedback #553). The formula already has a
 * DS slot (CC_x_DS_y_EX_z, feedback #511); this only fills it in. The CC
 * rules are written text, read as "CC %, then DS %" by parseCcRegimeFormula.
 *
 * A filière is classed by its `regime` ('Ingénieur' vs 'LMD'/'Mastère'), and
 * only when that is blank by its name — a name match alone would misfile
 * "Licence … Ingénieurie des Réseaux". Anything still unclassified is reported
 * and left alone. Drives PATCH /programs/:id, never SQL; idempotent.
 */
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const jwt = require('jsonwebtoken');

const GATEWAY = (process.env.GATEWAY_URL ?? 'http://localhost:4010').replace(/\/$/, '');
const TENANT = (process.env.TENANT ?? 'iteam_university').replace(/-/g, '_'); // people type the hyphen form (iteam-university)
const APPLY = process.argv.includes('--apply');
const SECRET = process.env.AUTH_SECRET;
if (TENANT !== 'iteam_university') {
  console.error(`refusing tenant ${TENANT} — these are iteam_university's rules only`);
  process.exit(2);
}
if (!SECRET) {
  console.error('set AUTH_SECRET — no default');
  process.exit(2);
}
const token = jwt.sign(
  { userId: 'grade-formulas-cli', email: `grade-formulas@${TENANT}.local`, tenantId: TENANT, role: 'Admin' },
  SECRET, { algorithm: 'HS256', expiresIn: 900 },
);

const RULES = {
  ING: { gradeFormula: 'CC_10_DS_30_EX_60', ccGradeFormula: '=50%Note CC + 50%Notes Evaluations ecrits' },
  LMD: { gradeFormula: 'CC_10_DS_20_EX_70', ccGradeFormula: '=20%Note CC+80%Notes Evaluations ecrits' },
};

const fold = (s) => (s ?? '').trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

// Mirrors parseCcRegimeFormula (packages/contracts/src/module.ts): the percentages, in order —
// so "=50%Note1 + 50%Note2" already IS the 50/50 rule and its wording is kept.
const ccPcts = (rule) => [...(rule ?? '').matchAll(/(\d+(?:[.,]\d+)?)\s*%/g)].map((m) => Number(m[1].replace(',', '.'))).join('/');

function classify(p) {
  const regime = fold(p.regime);
  if (regime.startsWith('ingenieur')) return 'ING';
  if (regime === 'lmd' || regime.startsWith('mastere')) return 'LMD';
  if (regime) return null;
  const name = fold(p.name);
  if (fold(p.level).startsWith('ingenieur') || /^(diplome national d'|cycle )ingenieur/.test(name)) return 'ING';
  if (/^(licence|master|mastere|cycle preparatoire|bachelor)/.test(name)) return 'LMD';
  return null;
}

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

const res = await api('GET', '/programs');
if (!res.ok) {
  console.error(`GET /programs -> ${res.status} ${JSON.stringify(res.body)?.slice(0, 200)}`);
  process.exit(1);
}
const programs = res.body?.programs ?? [];
console.log(`${TENANT} @ ${GATEWAY} — ${programs.length} filières${APPLY ? '' : '   (DRY RUN — pass --apply to write)'}`);

let changed = 0, same = 0, skipped = 0, failed = 0;
for (const p of programs) {
  const kind = classify(p);
  if (!kind) {
    skipped++;
    console.log(`  ? ${p.code} — ${p.name} (regime ${p.regime ?? '—'}): not classified, left alone`);
    continue;
  }
  const want = RULES[kind];
  const patch = {};
  if (p.gradeFormula !== want.gradeFormula) patch.gradeFormula = want.gradeFormula;
  if (ccPcts(p.ccGradeFormula) !== ccPcts(want.ccGradeFormula)) patch.ccGradeFormula = want.ccGradeFormula;
  if (!Object.keys(patch).length) { same++; continue; }
  changed++;
  console.log(`  ${kind} ${p.code} — ${p.name}`);
  if (patch.gradeFormula) console.log(`      Mixte ${p.gradeFormula} -> ${patch.gradeFormula}`);
  if (patch.ccGradeFormula) console.log(`      CC    ${p.ccGradeFormula ?? '—'} -> ${patch.ccGradeFormula}`);
  if (!APPLY) continue;
  const r = await api('PATCH', `/programs/${p.id}`, patch);
  if (!r.ok) { failed++; console.log(`      ✗ ${r.status} ${JSON.stringify(r.body)?.slice(0, 160)}`); }
  await sleep(120);
}
console.log(`  ${changed} to update${APPLY ? ` (${changed - failed} written${failed ? `, ${failed} failed` : ''})` : ''}, ${same} already right, ${skipped} unclassified`);
if (failed) process.exit(1);
