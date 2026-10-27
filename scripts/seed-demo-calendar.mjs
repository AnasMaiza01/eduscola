#!/usr/bin/env node
/* eslint-disable no-console */
/**
 * seed-demo-calendar.mjs — give a DEV tenant an academic calendar for the
 * CURRENT school year, so the "Upcoming (next 90 days)" card has content.
 *
 *   node scripts/seed-demo-calendar.mjs                 # DRY RUN
 *   node scripts/seed-demo-calendar.mjs --apply
 *   node scripts/seed-demo-calendar.mjs --remove --apply # undo
 *
 * Env: GATEWAY_URL (default http://localhost:4010 — DEV), TENANT (default
 * iteam_university), AUTH_SECRET (no default).
 *
 * WHY the card was empty (feedback #367): iteam_university's academic years
 * are 2024/2025 and 2025/2026, and the ACTIVE one ended 2026-07-31 — already
 * in the past. Every calendar event it holds is from 2024-09 .. 2025-05. So
 * "Nothing upcoming" was CORRECT, not a bug, and nothing can be upcoming until
 * the tenant is rolled forward. That roll-forward is what this script does:
 * it creates the next academic year and a calendar for it.
 *
 * The new year is deliberately NOT made active. Activating it would repoint the
 * header selector at a year that has no students, classes, timetable or grades,
 * so every year-scoped page would go blank — the app would look MORE broken,
 * not less.
 *
 * SEED DATA, and only ever for a dev/demo tenant — REFUSES to run against
 * PROD_TENANTS. The dates are a plausible Tunisian university calendar; the one
 * public holiday used (Fête de l'Évacuation, 15 October) is real rather than
 * invented. Fully reversible with --remove, which deletes exactly the titles
 * below and the year it created (only if that year is still empty of anything
 * else). Idempotent: a second --apply creates nothing.
 */
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const jwt = require('jsonwebtoken');

const GATEWAY = (process.env.GATEWAY_URL ?? 'http://localhost:4010').replace(/\/$/, '');
const TENANT = (process.env.TENANT ?? 'iteam_university').replace(/-/g, '_'); // people type the hyphen form (iteam-university)
const APPLY = process.argv.includes('--apply');
const REMOVE = process.argv.includes('--remove');
const SECRET = process.env.AUTH_SECRET;
if (!SECRET) { console.error('set AUTH_SECRET — no default'); process.exit(2); }

// Guard: this writes invented rows, so it must never reach the live stack.
if (/:4020(\/|$)/.test(GATEWAY) || process.env.NODE_ENV === 'production') {
  console.error(`refusing to seed demo data against ${GATEWAY} — dev stack only`);
  process.exit(2);
}

const token = jwt.sign(
  { userId: 'seed-cli', email: `seed@${TENANT}.local`, tenantId: TENANT, role: 'Admin' },
  SECRET, { algorithm: 'HS256', expiresIn: 900 },
);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function api(method, path, body) {
  for (let i = 0; i < 4; i++) {
    const r = await fetch(`${GATEWAY}${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (r.status === 429) { await sleep(3000); continue; }
    const t = await r.text();
    return { ok: r.ok, status: r.status, body: t ? JSON.parse(t) : null };
  }
  return { ok: false, status: 429, body: null };
}

const YEAR = { name: '2026/2027', startDate: '2026-09-01', endDate: '2027-07-31' };
const EVENTS = [
  { date: '2026-09-14', type: 'event',   title: 'Rentrée universitaire' },
  { date: '2026-09-21', type: 'event',   title: 'Réunion pédagogique de rentrée' },
  { date: '2026-10-05', type: 'event',   title: 'Journée portes ouvertes' },
  { date: '2026-10-15', type: 'holiday', title: "Fête de l'Évacuation" },
  { date: '2026-10-26', type: 'break',   title: 'Vacances de mi-semestre' },
  { date: '2026-11-09', type: 'exam',    title: 'Début des examens partiels' },
  { date: '2026-11-20', type: 'exam',    title: 'Soutenances de stage' },
  { date: '2026-12-01', type: 'event',   title: 'Conseil de classe — semestre 1' },
];
const TITLES = new Set(EVENTS.map((e) => e.title));

const years = (await api('GET', '/academic-years')).body?.years ?? [];
const existingYear = years.find((y) => y.name === YEAR.name);
const allEvents = (await api('GET', '/calendar/events?limit=500')).body?.events ?? [];
const mine = allEvents.filter((e) => TITLES.has(e.title));

console.log(`${TENANT} @ ${GATEWAY}${APPLY ? '' : '   (DRY RUN — pass --apply)'}`);

if (REMOVE) {
  console.log(`  ${mine.length} seeded event(s) to delete${existingYear ? `, plus the ${YEAR.name} year` : ''}`);
  if (!APPLY) process.exit(0);
  let n = 0;
  for (const e of mine) { if ((await api('DELETE', `/calendar/events/${e.id}`)).ok) n++; await sleep(100); }
  console.log(`  deleted ${n} event(s)`);
  if (existingYear) {
    const r = await api('DELETE', `/academic-years/${existingYear.id}`);
    console.log(`  ${YEAR.name}: ${r.ok ? 'removed' : `kept (${r.status}) — it is referenced by other rows`}`);
  }
  process.exit(0);
}

console.log(`  academic year ${YEAR.name}: ${existingYear ? 'already exists' : 'will be created (NOT set active)'}`);
console.log(`  calendar events: ${EVENTS.length - mine.length} to create, ${mine.length} already present`);
if (!APPLY) { for (const e of EVENTS) console.log(`    ${e.date}  ${e.type.padEnd(8)} ${e.title}`); process.exit(0); }

let yearId = existingYear?.id;
if (!yearId) {
  const r = await api('POST', '/academic-years', { ...YEAR, isActive: false });
  if (!r.ok) { console.error(`  ✗ could not create the year: ${r.status} ${JSON.stringify(r.body)}`); process.exit(1); }
  yearId = r.body.year.id;
  console.log(`  created academic year ${YEAR.name} (id ${yearId}, not active)`);
}

let created = 0;
for (const e of EVENTS) {
  if (mine.some((m) => m.title === e.title)) continue;
  const r = await api('POST', '/calendar/events', { ...e, academicYearId: String(yearId) });
  if (r.ok) created++;
  else console.log(`    ✗ ${e.title} -> ${r.status} ${JSON.stringify(r.body)?.slice(0, 120)}`);
  await sleep(120);
}
console.log(`  created ${created} event(s)`);
