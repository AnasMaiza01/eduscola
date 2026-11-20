#!/usr/bin/env node
/**
 * capture-screenshots.mjs — produce the ERP screenshots the marketing site's
 * Modules page needs (cahier des charges §7: each module requires «un visuel ou
 * une capture d'écran»).
 *
 *   node scripts/capture-screenshots.mjs                 # seed + capture
 *   node scripts/capture-screenshots.mjs --no-seed       # capture only
 *   node scripts/capture-screenshots.mjs --drop          # remove the tenant
 *
 * WHY A THROWAWAY TENANT, AND NOT A MOCKUP
 * ----------------------------------------
 * These images end up on a public sales page, so they have to be the REAL
 * product. Drawing an idealised UI in Figma and calling it a screenshot is the
 * same category of fault as the invented testimonials that were removed in
 * Phase 0 — it shows prospects something that does not exist.
 *
 * So this drives the actual SPA in a real browser, signed in as a real
 * administrator, against a real gateway. Only the DATA is fictional, and it is
 * seeded through the HTTP API rather than SQL so every plugin rule, cross-module
 * resolution and event fires exactly as it does for a customer.
 *
 * WHY NOT AN EXISTING TENANT
 * --------------------------
 * Two reasons, and the second is the important one:
 *   1. `acme` (the dev demo) is almost empty — 0 students — so every capture
 *      would be an empty state.
 *   2. `iteam_university` holds 2 041 REAL students. Screenshotting it would
 *      publish named minors' academic records on a marketing page. This script
 *      refuses to run against any tenant but its own throwaway one; see
 *      TENANT below and the guard in main().
 *
 * Requires the dev stack: `npm run dev:server` (4010) + the web dev server
 * (5180). Override with GATEWAY_URL / WEB_URL.
 */
import { execFile, execSync } from 'child_process';
import { promisify } from 'util';
import { createServer } from 'http';
import { mkdirSync, rmSync, existsSync, readdirSync, statSync, readFileSync } from 'fs';
import { join, extname } from 'path';

const execFileAsync = promisify(execFile);

const GATEWAY = process.env.GATEWAY_URL ?? 'http://localhost:4010';
/**
 * The SPA is BUILT and served by this script rather than reusing the pm2 dev
 * server on 5180. That server is configured with
 * VITE_GATEWAY_URL=http://144.91.111.53:4010 — the box's own PUBLIC address,
 * which UFW only opens to the operator's home IP. A browser running ON the
 * server therefore cannot reach it, and every capture came out as a perfectly
 * rendered page reading "Failed to fetch" over an empty table.
 *
 * Building a variant pinned to localhost removes the dependency on whatever the
 * dev server happens to be configured with. Same approach as the frontend e2e
 * suites (apps/server/src/frontend-sso.e2e.ts).
 */
const SPA_PORT = Number(process.env.SHOTS_SPA_PORT ?? 4160);
const WEB = `http://localhost:${SPA_PORT}`;
/**
 * The SPA is pointed at `${WEB}/api`, which this script PROXIES to the gateway,
 * so the browser only ever talks to one origin.
 *
 * The alternative was fighting CORS: .env sets PUBLIC_DOMAIN, so the dev gateway
 * only accepts origins under *.iteam.courses and refused localhost outright —
 * again yielding beautifully rendered "Failed to fetch" screenshots. Proxying is
 * better than the other obvious fix (`--disable-web-security`): a screenshot
 * tool should not need the browser's protections switched off, and a flag like
 * that has a way of being copied somewhere it matters.
 */
const API_PREFIX = '/api';
const CHROMIUM = process.env.E2E_CHROMIUM ?? 'chromium-browser';
const OUT_DIR = join(process.cwd(), 'apps/web/public/screenshots');

/**
 * The one tenant this script may ever touch. Hardcoded, not an argument: a
 * --tenant flag on a script whose job is to publish screenshots is one typo away
 * from putting real students on the internet.
 */
const TENANT = 'showcase';
const ADMIN_EMAIL = 'demo.admin@showcase.eduscola.test';
/**
 * No default, per the repo's hygiene rule: a literal here is a working
 * credential for an account on a running system.
 */
const ADMIN_PASSWORD = process.env.SHOWCASE_PASSWORD;

const args = process.argv.slice(2);
const NO_SEED = args.includes('--no-seed');
const DROP = args.includes('--drop');

const log = (...a) => console.log(...a);

// ── HTTP helpers ────────────────────────────────────────────────────────────
let token = null;
const headers = () => ({
  'Content-Type': 'application/json',
  'X-Tenant-Code': TENANT,
  ...(token ? { Authorization: `Bearer ${token}` } : {}),
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * One API call, with backoff on 429.
 *
 * Seeding an institution is a few hundred writes in a few seconds, which is well
 * over the gateway's authenticated budget (RATE_LIMIT_AUTH, 100/min) whenever
 * RATE_LIMIT is on — as it is in .env. The first version of this script did not
 * check the status and reported "grades: 0" with no explanation, having been
 * throttled after the first ~100 calls. Honour Retry-After and try again rather
 * than silently producing screenshots of empty tables.
 */
async function api(method, path, body, attempt = 0) {
  const res = await fetch(`${GATEWAY}${path}`, {
    method,
    headers: headers(),
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  if (res.status === 429 && attempt < 6) {
    const wait = Number(res.headers.get('retry-after') ?? 0) * 1000 || 5000;
    if (attempt === 0) log(`   … rate limited, waiting ${Math.round(wait / 1000)}s`);
    await sleep(wait + 500);
    return api(method, path, body, attempt + 1);
  }
  const parsed = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, body: parsed };
}

/** A write whose failure is worth seeing. 409 = already there, which is fine. */
async function create(path, body, label) {
  const r = await api('POST', path, body);
  if (!r.ok && r.status !== 409) log(`   ! ${label ?? path}: ${r.status} ${r.body?.message ?? ''}`);
  return r.body;
}

/** Count successes and surface the FIRST failure — a silent 0 is a bug report. */
function counter(label) {
  let ok = 0;
  let firstError = null;
  return {
    add(r) {
      if (r.ok) ok++;
      else if (!firstError) firstError = `${r.status} ${r.body?.message ?? ''}`;
    },
    report() {
      log(`   ${label}: ${ok}${firstError ? `  (first failure: ${firstError})` : ''}`);
    },
  };
}

// ── the fictional institution ───────────────────────────────────────────────
// Names are plainly invented and obviously not real people. They are also
// deliberately varied (Tunisian, French, international) because the product is
// sold in Tunisia and the screenshots should look like the customer's own roll.
const TEACHERS = [
  ['Amel Ben Salah', 'a.bensalah@showcase.test', 'Mathematics'],
  ['Karim Haddad', 'k.haddad@showcase.test', 'Computer Science'],
  ['Sonia Mansour', 's.mansour@showcase.test', 'Management'],
  ['Julien Moreau', 'j.moreau@showcase.test', 'Physics'],
  ['Ines Trabelsi', 'i.trabelsi@showcase.test', 'Languages'],
  ['Mehdi Gharbi', 'm.gharbi@showcase.test', 'Networks'],
];
const COURSES = [
  ['Algorithmique et structures de données', 'INFO201', 4],
  ['Bases de données relationnelles', 'INFO202', 4],
  ['Réseaux et sécurité', 'INFO303', 3],
  ['Analyse mathématique', 'MATH101', 5],
  ['Gestion de projet', 'MGT210', 3],
  ['Anglais professionnel', 'LANG110', 2],
  ['Physique appliquée', 'PHYS120', 3],
  ['Comptabilité générale', 'FIN130', 3],
];
const FIRST = ['Yassine', 'Nour', 'Rania', 'Omar', 'Salma', 'Anis', 'Emna', 'Bilel', 'Maha', 'Hatem',
  'Chaima', 'Firas', 'Ines', 'Walid', 'Dorra', 'Skander', 'Asma', 'Nizar', 'Sarra', 'Aymen',
  'Leila', 'Ramzi', 'Hiba', 'Marwen', 'Ferdaous', 'Zied', 'Amira', 'Oussama', 'Nadia', 'Sami'];
const LAST = ['Bouazizi', 'Chaabane', 'Dridi', 'Ferchichi', 'Gharbi', 'Hamdi', 'Jlassi', 'Khelifi',
  'Louati', 'Mejri', 'Nasri', 'Ouali', 'Rekik', 'Sassi', 'Tounsi', 'Zouari'];

const ROOMS = [['Amphi A', 120], ['Salle B12', 35], ['Labo Réseaux', 24], ['Salle C03', 40]];
const SCHEDULES = ['Lun. 08:30–10:30', 'Mar. 10:45–12:45', 'Mer. 14:00–16:00', 'Jeu. 08:30–11:30'];

/** Deterministic pseudo-random so a re-run produces the same institution. */
let seed = 42;
const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
const pick = (arr) => arr[Math.floor(rnd() * arr.length)];
const between = (lo, hi) => lo + Math.floor(rnd() * (hi - lo + 1));

async function ensureTenant() {
  // Register creates the org + its first Admin in one call. A 409 means the
  // showcase tenant already exists, which is the normal re-run path.
  const res = await fetch(`${GATEWAY}/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: ADMIN_EMAIL,
      password: ADMIN_PASSWORD,
      tenantName: 'Institut Supérieur Showcase',
      tenantCode: TENANT,
    }),
  });
  if (res.ok) log('   tenant created');
  else if (res.status === 409) log('   tenant already exists — reusing');
  else log(`   ! register: ${res.status} ${(await res.text()).slice(0, 200)}`);
}

async function login() {
  const res = await fetch(`${GATEWAY}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Tenant-Code': TENANT },
    body: JSON.stringify({ username: ADMIN_EMAIL, password: ADMIN_PASSWORD }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`admin login failed: ${res.status} ${body?.message ?? ''}`);
  token = body.token;
  return body.user;
}

async function seedData() {
  log('▶ Seeding the showcase institution');

  // Rooms first: a class carries a room name, and the timetable builder needs
  // real rooms to place sessions in.
  for (const [name, capacity] of ROOMS) await api('POST', '/rooms', { name, capacity });
  log(`   rooms: ${ROOMS.length}`);

  const teachers = [];
  for (const [name, email, subject] of TEACHERS) {
    const t = await create('/teachers', { name, email, subject }, 'teacher');
    if (t?.teacher) teachers.push(t.teacher);
  }
  log(`   teachers: ${teachers.length}`);

  const courses = [];
  for (const [name, code, credits] of COURSES) {
    const c = await create('/courses', { name, code, credits }, 'course');
    if (c?.course) courses.push(c.course);
  }
  log(`   courses: ${courses.length}`);

  const classes = [];
  for (let i = 0; i < courses.length && i < 6; i++) {
    const c = await create(
      '/classes',
      {
        courseId: courses[i].id,
        teacherId: teachers[i % teachers.length].id,
        name: `${courses[i].code} — Groupe ${String.fromCharCode(65 + (i % 3))}`,
        startDate: '2026-09-14',
        endDate: '2027-01-30',
        room: ROOMS[i % ROOMS.length][0],
        capacity: 40,
        schedule: SCHEDULES[i % SCHEDULES.length],
        hoursPerWeek: [3, 4, 2][i % 3],
      },
      'class',
    );
    if (c?.class) classes.push(c.class);
  }
  log(`   classes: ${classes.length}`);

  const students = [];
  for (let i = 0; i < 48; i++) {
    const name = `${pick(FIRST)} ${pick(LAST)}`;
    const s = await create(
      '/students',
      { name, email: `etudiant${i + 1}@showcase.test`, phone: `+216 ${between(20, 99)} ${between(100, 999)} ${between(100, 999)}` },
      'student',
    );
    if (s?.student) students.push(s.student);
  }
  log(`   students: ${students.length}`);

  // Enrol students across the classes, then give them marks and attendance so
  // the grade, transcript and attendance screens have something real to render.
  const enrol = counter('enrolments');
  for (const [i, s] of students.entries()) {
    const klass = classes[i % classes.length];
    if (!klass) break;
    enrol.add(await api('POST', `/classes/${klass.id}/students`, { studentId: s.id }));
  }
  enrol.report();

  const marks = counter('grades');
  for (const [i, s] of students.entries()) {
    const klass = classes[i % classes.length];
    if (!klass) break;
    // Two marks each: continuous assessment and exam — the two categories the
    // deliberation engine actually weights.
    for (const category of ['cc', 'exam']) {
      marks.add(await api('POST', '/grades', { classId: klass.id, studentId: s.id, value: between(8, 19), category }));
    }
  }
  marks.report();

  const att = counter('attendance sessions');
  for (const klass of classes) {
    for (let d = 0; d < 4; d++) {
      const date = new Date(Date.UTC(2026, 9, 5 + d * 7)).toISOString().slice(0, 10);
      att.add(await api('POST', '/attendance/sessions', { classId: klass.id, date, time: '08:30' }));
    }
  }
  att.report();

  const pay = counter('payments');
  for (const [i, s] of students.entries()) {
    pay.add(await api('POST', '/payments', {
      studentId: s.id,
      amount: [2400, 3200, 1800][i % 3],
      dueDate: '2026-10-15',
      description: 'Frais de scolarité — 1er versement',
      status: i % 4 === 0 ? 'unpaid' : i % 7 === 0 ? 'partial' : 'paid',
    }));
  }
  pay.report();

}

// ── serving the SPA ─────────────────────────────────────────────────────────
const MIME = {
  '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.woff2': 'font/woff2', '.txt': 'text/plain', '.xml': 'text/xml', '.map': 'application/json',
};

function buildSpa() {
  const outDir = join(process.cwd(), 'apps/web/dist-e2e/shots');
  rmSync(outDir, { recursive: true, force: true });
  log('▶ Building the SPA (pinned at the local gateway)');
  execSync(`npm run build --workspace @eduscola/web -- --outDir ${JSON.stringify(outDir)} --emptyOutDir`, {
    stdio: 'inherit',
    env: { ...process.env, VITE_GATEWAY_URL: `${WEB}${API_PREFIX}`, VITE_PUBLIC_DOMAIN: '', VITE_TENANT_SUBDOMAINS: 'false' },
  });
  return outDir;
}

/** Relay one browser request to the gateway, so the SPA stays same-origin. */
async function proxyToGateway(req, res, url) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const body = chunks.length ? Buffer.concat(chunks) : undefined;
  const headers = { ...req.headers };
  delete headers.host;
  delete headers['content-length'];
  delete headers.origin;
  delete headers.referer;
  try {
    const upstream = await fetch(`${GATEWAY}${url.pathname.slice(API_PREFIX.length)}${url.search}`, {
      method: req.method,
      headers,
      ...(body && body.length ? { body } : {}),
    });
    const buf = Buffer.from(await upstream.arrayBuffer());
    res.writeHead(upstream.status, { 'Content-Type': upstream.headers.get('content-type') ?? 'application/json' });
    res.end(buf);
  } catch (e) {
    res.writeHead(502, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ message: `proxy failed: ${e.message}` }));
  }
}

/** Static server with SPA history fallback, plus the one-off priming page. */
function serveSpa(distDir) {
  const indexHtml = readFileSync(join(distDir, 'index.html'), 'utf8');
  return createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (url.pathname === '/__prime') {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end(`<!doctype html><meta charset="utf-8"><body>priming<script>
        localStorage.setItem('eduscola.cookie-consent','accepted');
        localStorage.setItem('eduscola.lang','en');
        sessionStorage.setItem('eduscola.mfaDismiss','1');
        localStorage.setItem('eduscola.mfaNeverShow','1');
      </script></body>`);
      return;
    }
    if (url.pathname.startsWith(`${API_PREFIX}/`)) return proxyToGateway(req, res, url);
    const filePath = join(distDir, decodeURIComponent(url.pathname));
    if (url.pathname !== '/' && existsSync(filePath) && filePath.startsWith(distDir) && statSync(filePath).isFile()) {
      res.writeHead(200, { 'Content-Type': MIME[extname(filePath)] ?? 'application/octet-stream' });
      res.end(readFileSync(filePath));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end(indexHtml);
  });
}

/**
 * A new school starts with the seven core modules; every other one is opt-in from
 * Administration → Marketplace. Install and activate them the way an administrator
 * does (same endpoint), so the captures show the whole product and not the starter
 * set. Several passes, because a module with dependencies cannot go first.
 */
async function installModules() {
  for (let pass = 0; pass < 4; pass++) {
    const list = (await api('GET', '/administration/marketplace')).body?.plugins ?? [];
    const todo = list.filter((p) => p.installationStatus !== 'enabled' && p.entitled && p.compatible);
    if (todo.length === 0) return;
    if (pass === 0) log(`▶ Installing ${todo.length} module(s) from the marketplace`);
    for (const p of todo) {
      if (!p.dependenciesSatisfied) continue;
      if (p.installationStatus === 'available') await api('POST', `/administration/marketplace/${p.id}/install`);
      await api('POST', `/administration/marketplace/${p.id}/activate`);
    }
  }
  const left = ((await api('GET', '/administration/marketplace')).body?.plugins ?? []).filter((p) => p.installationStatus !== 'enabled');
  if (left.length) log(`   ! not enabled: ${left.map((p) => `${p.id} (${p.installationStatus})`).join(', ')}`);
}

// ── capture ─────────────────────────────────────────────────────────────────
/**
 * The routes worth showing, keyed by the module they illustrate on the Modules
 * page. Keys MUST match `screenshot` in apps/web/src/marketing/modules.ts.
 */
const SHOTS = [
  ['dashboard', '/dashboard'],
  ['analytics', '/dashboard/analytics'],
  ['student-records', '/dashboard/students'],
  ['courses-programs', '/dashboard/courses'],
  ['planning', '/dashboard/timetable'],
  ['assessment', '/dashboard/grades'],
  ['finance', '/dashboard/payments'],
  ['documents', '/dashboard/documents'],
  ['competency', '/dashboard/competencies'],
  ['quality', '/dashboard/iso'],
  ['internships', '/dashboard/internships'],
  ['administration', '/dashboard/users'],
  ['attendance', '/dashboard/attendance'],
  ['exams', '/dashboard/exams'],
];

/**
 * The same application at a phone's viewport (390×844 CSS px at 2×, i.e. a
 * 780×1688 image), for the home page's "on a phone" section. Real captures for
 * the same reason as the others: the claim there is that the web application is
 * responsive, and the only honest illustration of that is the application.
 */
const MOBILE_SHOTS = [
  ['mobile-dashboard', '/dashboard'],
  ['mobile-students', '/dashboard/students'],
];

/**
 * Wait until the gateway will actually serve us again.
 *
 * Seeding spends the whole authenticated rate-limit budget, and the browser
 * inherits the same per-IP bucket — so capturing immediately afterwards produced
 * pages reading "Failed to fetch" over an empty table. Silently shipping THOSE
 * as product screenshots is precisely the failure this script exists to avoid.
 */
async function waitForBudget() {
  for (let i = 0; i < 40; i++) {
    // A refused or dropped connection is a wait too, not a crash: the dev gateway
    // has been seen to close sockets right after the SPA build above.
    const r = await fetch(`${GATEWAY}/students`, { headers: headers() }).catch(() => null);
    if (r && r.status !== 429) return;
    if (i === 0) log('   … waiting for the gateway to serve us again');
    await sleep(5000);
  }
  log('   ! still rate limited after 200s — screenshots may be incomplete');
}

/**
 * Put the browser profile into the state a settled user would be in, by
 * rendering a throwaway page from the SPA's OWN origin (vite serves
 * apps/web/public verbatim, and localStorage is per-origin so nothing else can
 * write it):
 *
 *   - cookie consent ACCEPTED, or the banner sits across the bottom of all 15
 *     screenshots;
 *   - the "enable two-factor authentication" nag DISMISSED. It is genuine
 *     product chrome, but it is an account-setup prompt for the demo admin, not
 *     part of the module being illustrated, and it pushed every page down.
 *   - language EN. The sidebar's French comes from the hand-written catalogue in
 *     i18n.tsx, but page bodies are machine-translated at runtime — and §12 is
 *     explicit that raw machine translation must not be published without
 *     validation. A screenshot IS published. So these are captured in the app's
 *     authored language; validated French screenshots depend on real FR message
 *     catalogues (gap G15), not on this script.
 */
async function primeProfile(profile) {
  await execFileAsync(
    CHROMIUM,
    ['--headless', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage',
     `--user-data-dir=${profile}`, '--virtual-time-budget=5000', '--dump-dom', `${WEB}/__prime`],
    { encoding: 'utf8', timeout: 60_000 },
  );
}

async function capture(user) {
  mkdirSync(OUT_DIR, { recursive: true });
  const profile = join(process.cwd(), 'apps/web/dist-e2e/chromium-profile-shots');
  rmSync(profile, { recursive: true, force: true });
  mkdirSync(profile, { recursive: true });

  await waitForBudget();
  await primeProfile(profile);

  // The SPA adopts a session handed over in the URL fragment
  // (consumeSessionFromHash, used by the real post-login subdomain redirect), so
  // the browser never has to be driven through a login form.
  const session = encodeURIComponent(JSON.stringify({ token, user }));

  log('▶ Capturing');
  const all = [
    ...SHOTS.map(([key, route]) => [key, route, '1440,900', '1']),
    ...MOBILE_SHOTS.map(([key, route]) => [key, route, '390,844', '2']),
  ];
  for (const [key, route, size_, scale] of all) {
    const out = join(OUT_DIR, `${key}.png`);
    // One page is 20–40 API calls and the browser shares this script's rate-limit
    // bucket: without a pause the sixth capture onwards reads "Too many requests".
    await sleep(Number(process.env.SHOTS_PAUSE_MS ?? 40_000));
    try {
      await execFileAsync(
        CHROMIUM,
        [
          '--headless', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage',
          `--user-data-dir=${profile}`,
          `--window-size=${size_}`,
          '--hide-scrollbars',
          `--force-device-scale-factor=${scale}`,
          '--virtual-time-budget=20000',
          `--screenshot=${out}`,
          `${WEB}${route}#session=${session}`,
        ],
        { encoding: 'utf8', timeout: 120_000, maxBuffer: 32 * 1024 * 1024 },
      );
      const size = existsSync(out) ? statSync(out).size : 0;
      log(`   ${size > 0 ? '✓' : '✗'} ${key.padEnd(18)} ${route.padEnd(28)} ${(size / 1024).toFixed(0)} kB`);
    } catch (e) {
      log(`   ✗ ${key}: ${e.message.slice(0, 120)}`);
    }
  }
  log(`\n   → ${OUT_DIR}`);
  const files = existsSync(OUT_DIR) ? readdirSync(OUT_DIR).filter((f) => f.endsWith('.png')) : [];
  log(`   ${files.length} screenshot(s) written`);
}

async function main() {
  if (!ADMIN_PASSWORD) {
    console.error('SHOWCASE_PASSWORD env var is required (no default — it is a real credential).');
    process.exit(1);
  }
  // Belt and braces: this script must never be pointed at a tenant with real
  // people in it. TENANT is a constant, and this asserts it stayed one.
  if (TENANT !== 'showcase') {
    console.error('refusing to run against a tenant other than "showcase"');
    process.exit(1);
  }

  if (DROP) {
    log('▶ Dropping the showcase tenant is NOT automated — it needs a super admin.');
    log('   Use the backoffice, or: DELETE FROM control_plane.tenants WHERE id = \'showcase\';');
    log('   By SQL, all three or the next registration comes up with NO tables (the ledger says');
    log('   its migrations already ran): DROP SCHEMA t_showcase CASCADE; the DELETE above; and');
    log('   DELETE FROM control_plane.migration_ledger WHERE scope = \'showcase\';');
    process.exit(0);
  }

  if (!NO_SEED) {
    log('▶ Preparing the showcase tenant');
    await ensureTenant();
  }
  const user = await login();
  log(`   signed in as ${ADMIN_EMAIL} (tenant ${user.tenantId})`);
  // A freshly registered school is on the entry tier, where grades, attendance,
  // timetabling, documents, quality and competencies are locked: seeding them
  // answers 403 and the captures come out as upgrade walls or empty tables. The
  // tier is changed by a platform owner, never by the school itself — so stop
  // here and say so, rather than seed half an institution.
  const sub = await api('GET', '/subscription');
  const tier = sub.body?.subscription?.tier ?? sub.body?.tier;
  if (tier !== 'enterprise') {
    console.error(`The showcase tenant is on the "${tier}" tier. Raise it to "enterprise" in the backoffice, then run this again.`);
    process.exit(1);
  }
  await installModules();
  if (!NO_SEED) await seedData();

  const spa = serveSpa(buildSpa());
  await new Promise((r) => spa.listen(SPA_PORT, r));
  try {
    await capture(user);
  } finally {
    spa.close();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
