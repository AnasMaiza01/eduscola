#!/usr/bin/env node
/**
 * migrate-timetable-to-seances.mjs — copy an existing weekly timetable
 * (`scheduling__timetable_slot`, the drag-and-drop grid) into the Planning
 * module's séances (`planning__seance`).
 *
 *   node scripts/migrate-timetable-to-seances.mjs --tenant iteam_university
 *   node scripts/migrate-timetable-to-seances.mjs --tenant iteam_university --apply
 *   node scripts/migrate-timetable-to-seances.mjs --tenant iteam_university --apply --year 3
 *
 * Env: GATEWAY_URL (default http://localhost:4020 — the PROD stack).
 *      Auth is EITHER ADMIN_EMAIL + ADMIN_PASSWORD (a real sign-in) OR
 *      AUTH_SECRET to mint a short-lived Admin token, exactly like
 *      scripts/import-iteam-data.mjs. Neither has a default — a literal
 *      credential here would be a working login for a live account.
 *
 * WHY THIS EXISTS
 *
 * The Planning module shipped with an EMPTY table beside a populated one: a
 * school that already had 48 timetable slots opened the new "Séances" tab and
 * saw a blank week (feedback #412, "this page is not useful"). Re-entering a
 * whole timetable by hand is not a migration path.
 *
 * WHY IT DRIVES THE HTTP API, NOT SQL
 *
 * Same reasoning as import-iteam-data.mjs: plugin validation, the séance
 * CONFLICT CHECK and tenant scoping all apply. A conflicting row is what makes
 * a timetable wrong, and an `INSERT` would bypass the one check that catches it.
 *
 * WHAT IT DELIBERATELY DOES NOT DO
 *
 *  - It does NOT delete or modify the source slots. The old grid keeps working;
 *    this is a copy, so a bad run is undone by deleting the séances.
 *  - It does NOT force conflicts. A slot that would clash is REPORTED and
 *    skipped, because a knowingly double-booked schedule imported in silence is
 *    worse than one the operator is told about. `--force` opts in explicitly.
 *  - It skips one-off slots (`specificDate`). A séance is a RECURRING weekly
 *    template; a single dated session is a different thing and inventing a
 *    weekly repeat from one would fabricate sessions that never happen.
 *
 * DAY NUMBERING — the trap this script exists to not fall into twice.
 *
 * The PLATFORM contract is `dayOfWeek` 0 = Monday … 6 = Sunday for timetable
 * slots (TIMETABLE_DAYS in contracts), and 1 = Monday … 7 = Sunday for séances,
 * so the naive conversion is +1. But real imported data does not always honour
 * the contract: iteam_university's 48 slots run 1..5 with `day_label` reading
 * Lundi..Vendredi — i.e. 1 = Monday, already the séance convention. Adding 1
 * there silently moves every lesson a day later, and because 1..5 is a valid
 * range under BOTH readings nothing complains.
 *
 * So the base is never guessed. When the data contains no day 0 the reading is
 * genuinely ambiguous and the script REFUSES to run without an explicit
 * `--day-base 0|1`, printing the distribution so the operator can tell which it
 * is. Only unambiguous data (a day 0 exists ⇒ 0 = Monday) runs unattended.
 */
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

const GATEWAY = process.env.GATEWAY_URL ?? 'http://localhost:4020';
const ADMIN_EMAIL = process.env.ADMIN_EMAIL ?? 'migration-cli@local';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;

const args = process.argv.slice(2);
const argOf = (f) => { const i = args.indexOf(f); return i === -1 ? null : args[i + 1]; };
const APPLY = args.includes('--apply');
const FORCE = args.includes('--force');
const TENANT = (argOf('--tenant') ?? process.env.TENANT ?? '').replace(/-/g, '_'); // hyphen form accepted (iteam-university)
const YEAR_ARG = argOf('--year');
const DAY_BASE_ARG = argOf('--day-base');

if (!TENANT) {
  console.error('--tenant <code> is required (no default: this writes to a live school)');
  process.exit(1);
}
if (!ADMIN_PASSWORD && !process.env.AUTH_SECRET) {
  console.error('set ADMIN_PASSWORD (to sign in) or AUTH_SECRET (to mint an Admin token) — neither has a default');
  process.exit(1);
}

let TOKEN = null;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (s) => console.log(s);

/** Back off on 429 rather than raising the limiter: it protects a live server. */
async function api(method, url, body, attempt = 0) {
  const res = await fetch(`${GATEWAY}${url}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      'X-Tenant-Code': TENANT,
      ...(TOKEN ? { Authorization: `Bearer ${TOKEN}` } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await res.text();
  let parsed = null;
  try { parsed = text ? JSON.parse(text) : null; } catch { /* non-JSON error body */ }
  if (res.status === 429 && attempt < 6) {
    const wait = Number(res.headers.get('retry-after')) * 1000 || 5000 * 2 ** attempt;
    process.stdout.write(`[429, waiting ${Math.round(wait / 1000)}s] `);
    await sleep(wait);
    return api(method, url, body, attempt + 1);
  }
  if (!res.ok) {
    const msg = parsed?.message ?? text.slice(0, 200);
    const err = new Error(`${method} ${url} → ${res.status}: ${Array.isArray(msg) ? msg.join('; ') : msg}`);
    err.status = res.status;
    err.body = parsed;
    throw err;
  }
  return parsed;
}

const WRITE_DELAY_MS = Number(process.env.IMPORT_WRITE_DELAY_MS ?? 120);

/** 'HH:MM:SS' or 'HH:MM' → 'HH:MM' (the shape séances validate against). */
const hhmm = (t) => String(t ?? '').slice(0, 5);

/**
 * Identity of a séance for idempotency: the same lesson, for the same group,
 * with the same teacher, in the same slot of the same year. Re-running must
 * report "unchanged", never create a duplicate.
 */
const keyOf = (s) =>
  [s.classeId ?? s.classId, s.professeurId ?? s.teacherId, s.matiereId ?? s.courseId,
   s.dayOfWeek, hhmm(s.startTime), hhmm(s.endTime), s.academicYearId].map(String).join('|');

async function main() {
  say(`\n  Timetable → séances — tenant ${TENANT} @ ${GATEWAY}`);
  say(`  mode: ${APPLY ? 'APPLY (writing)' : 'DRY RUN (no writes)'}${FORCE ? '  --force (conflicts will be saved anyway)' : ''}\n`);

  if (ADMIN_PASSWORD) {
    const login = await api('POST', '/auth/login', { username: ADMIN_EMAIL, password: ADMIN_PASSWORD, tenantCode: TENANT });
    TOKEN = login.token ?? login.accessToken;
    if (!TOKEN) { console.error('login returned no token'); process.exit(1); }
  } else {
    const jwt = require('jsonwebtoken');
    TOKEN = jwt.sign(
      { userId: 'timetable-migration-cli', email: ADMIN_EMAIL, tenantId: TENANT, role: 'Admin' },
      process.env.AUTH_SECRET,
      { algorithm: 'HS256', expiresIn: 1800 },
    );
  }

  // --- the academic year every séance is scoped to --------------------------
  // Timetable slots may carry no academic_year_id at all (they predate the
  // year-scoping), but a séance REQUIRES one, so it has to be chosen. Default
  // to the tenant's active year and say so loudly rather than guessing quietly.
  const years = (await api('GET', '/academic-years'))?.years ?? [];
  if (!years.length) { console.error('this tenant has no academic year — create one first'); process.exit(1); }
  const target = YEAR_ARG
    ? years.find((y) => String(y.id) === String(YEAR_ARG))
    : years.find((y) => y.isActive) ?? years[0];
  if (!target) { console.error(`--year ${YEAR_ARG} matches no academic year`); process.exit(1); }
  say(`  Academic year for every migrated séance: ${target.name} (id ${target.id})${target.isActive ? ' [active]' : ''}`);
  if (years.length > 1 && !YEAR_ARG) say(`  (${years.length} years exist — pass --year <id> to choose another)`);

  // --- source + destination -------------------------------------------------
  const slots = (await api('GET', '/timetable'))?.slots ?? [];

  // --- which day numbering does THIS data actually use? ---------------------
  const days = slots.filter((s) => !s.specificDate).map((s) => Number(s.dayOfWeek)).filter(Number.isFinite);
  const minDay = days.length ? Math.min(...days) : 0;
  const maxDay = days.length ? Math.max(...days) : 0;
  let dayBase;
  if (DAY_BASE_ARG !== null) {
    dayBase = Number(DAY_BASE_ARG);
    if (dayBase !== 0 && dayBase !== 1) { console.error('--day-base must be 0 or 1'); process.exit(1); }
  } else if (minDay === 0) {
    dayBase = 0; // a day 0 exists, so 0 must be Monday — unambiguous
  } else if (days.length) {
    const dist = {};
    for (const d of days) dist[d] = (dist[d] ?? 0) + 1;
    console.error('\n  Cannot tell which day numbering this timetable uses.');
    console.error(`  Days present: ${Object.entries(dist).map(([d, n]) => `${d}×${n}`).join('  ')} (no day 0)`);
    console.error('  If day 1 is MONDAY  → --day-base 1   (no shift)');
    console.error('  If day 0 is MONDAY  → --day-base 0   (shift +1, so day 1 becomes Tuesday)');
    console.error('  Check scheduling__timetable_slot.day_label if the import wrote one.\n');
    process.exit(1);
  } else {
    dayBase = 0;
  }
  const toSeanceDay = (d) => Number(d) + (dayBase === 0 ? 1 : 0);
  say(`  Day numbering: base ${dayBase} (${dayBase === 0 ? 'day 0 = Monday, shifting +1' : 'day 1 = Monday, no shift'}), source days ${minDay}..${maxDay}`);
  const existing = (await api('GET', `/planning/seances?academicYearId=${target.id}`))?.seances ?? [];
  const preExisting = new Set(existing.map(keyOf));
  const seen = new Set(preExisting);
  say(`\n  ${slots.length} timetable slot(s), ${existing.length} séance(s) already present\n`);

  // `unchanged` and `duplicates` are counted apart on purpose: the first means
  // "a previous run already migrated this", the second "the SOURCE timetable
  // holds the same lesson twice". Reporting both as "unchanged" hid a real
  // finding — iteam_university's grid carries 7 exact duplicate rows, four of
  // them the same Monday 08:00 lesson. Collapsing is right (a séance in an
  // occupied slot is a conflict by definition), but the operator should be told.
  const stats = { created: 0, unchanged: 0, duplicates: 0, skippedOneOff: 0, incomplete: 0, conflicts: 0, failed: 0 };
  const problems = [];

  for (const slot of slots) {
    // A one-off dated session is not a weekly template — see the header.
    if (slot.specificDate) {
      stats.skippedOneOff += 1;
      problems.push(`one-off ${slot.specificDate} ${slot.className ?? slot.classId} — not a recurring séance, skipped`);
      continue;
    }
    // A séance needs matière + professeur; a slot may inherit both from its
    // class instead of carrying them. The gateway resolves names, not ids, so
    // an unset id here cannot be invented — report it rather than guess.
    if (!slot.courseId || !slot.teacherId) {
      stats.incomplete += 1;
      problems.push(
        `${slot.className ?? slot.classId} ${hhmm(slot.startTime)}-${hhmm(slot.endTime)} — ` +
        `missing ${!slot.courseId ? 'matière' : ''}${!slot.courseId && !slot.teacherId ? ' and ' : ''}${!slot.teacherId ? 'professeur' : ''} on the slot`,
      );
      continue;
    }

    const payload = {
      matiereId: String(slot.courseId),
      professeurId: String(slot.teacherId),
      classeId: String(slot.classId),
      academicYearId: String(target.id),
      ...(slot.roomId ? { salleId: String(slot.roomId) } : {}),
      dayOfWeek: toSeanceDay(slot.dayOfWeek),
      startTime: hhmm(slot.startTime),
      endTime: hhmm(slot.endTime),
      weekParity: slot.weekParity ?? 'all',
      ...(slot.validFrom ? { validFrom: slot.validFrom } : {}),
      ...(slot.validTo ? { validTo: slot.validTo } : {}),
      ...(FORCE ? { force: true } : {}),
    };

    const key = keyOf(payload);
    if (seen.has(key)) {
      if (preExisting.has(key)) stats.unchanged += 1;
      else {
        stats.duplicates += 1;
        problems.push(`${slot.className ?? slot.classId} ${hhmm(slot.startTime)}-${hhmm(slot.endTime)} — duplicate of another slot in the source timetable, collapsed`);
      }
      continue;
    }

    if (!APPLY) { stats.created += 1; seen.add(keyOf(payload)); continue; }

    try {
      await api('POST', '/planning/seances', payload);
      stats.created += 1;
      seen.add(keyOf(payload));
      if (WRITE_DELAY_MS) await sleep(WRITE_DELAY_MS);
    } catch (err) {
      if (err.status === 409) {
        stats.conflicts += 1;
        const clash = (err.body?.conflicts ?? [])
          .map((c) => `${c.kind}: ${c.seance.matiereName ?? c.seance.matiereId} ${c.seance.startTime}-${c.seance.endTime}`)
          .join('; ');
        problems.push(`${slot.className ?? slot.classId} ${hhmm(slot.startTime)}-${hhmm(slot.endTime)} — conflict [${clash}]`);
      } else {
        stats.failed += 1;
        problems.push(`${slot.className ?? slot.classId} — ${err.message}`);
      }
    }
  }

  say(`  ${APPLY ? 'created' : 'would create'}   ${stats.created}`);
  say(`  unchanged        ${stats.unchanged}  (already migrated by an earlier run)`);
  say(`  duplicates       ${stats.duplicates}  (same lesson twice in the SOURCE timetable)`);
  say(`  conflicts        ${stats.conflicts}${stats.conflicts && !FORCE ? '  (skipped — re-run with --force to save them anyway)' : ''}`);
  say(`  incomplete       ${stats.incomplete}`);
  say(`  one-off skipped  ${stats.skippedOneOff}`);
  say(`  failed           ${stats.failed}`);
  if (problems.length) {
    say('\n  Details:');
    for (const p of problems) say(`    - ${p}`);
  }
  if (!APPLY) say('\n  DRY RUN — nothing was written. Re-run with --apply.');
  say('');
  process.exit(stats.failed ? 1 : 0);
}

main().catch((err) => { console.error(err); process.exit(1); });
