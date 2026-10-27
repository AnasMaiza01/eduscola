#!/usr/bin/env node
/**
 * import-iteam-intranet-programme.mjs — import the Cycle Ingénieur study plans
 * published on https://iteam-intranet.tn/programme/ ("Version 2.0 — Mai 2026")
 * into `iteam_university`: the 12 STUDY PLAN tables become modules, and the
 * per-ECUE "Fiche Module" pages become the courses (fiches matières) attached
 * to them.
 *
 *   node scripts/import-iteam-intranet-programme.mjs                 # DRY RUN
 *   node scripts/import-iteam-intranet-programme.mjs --apply
 *   node scripts/import-iteam-intranet-programme.mjs --only modules  # or courses
 *   node scripts/import-iteam-intranet-programme.mjs --apply --retire-stale
 *
 * Env: GATEWAY_URL (default http://localhost:4020), TENANT (iteam_university
 * only), ADMIN_PASSWORD | AUTH_SECRET. When neither is set and the gateway is
 * local, AUTH_SECRET is read from the matching pm2 process, exactly as
 * list-feedback.mjs does — a lookup on this box, not a default.
 *
 * WHAT IS A MODULE AND WHAT IS A COURSE HERE
 *
 * The site has two layers and so does the tenant. A STUDY PLAN row (unit,
 * code, hours, coefficient, ECTS, régime) is a `modules__module`, keyed by
 * the same namespaced code the workbook import used (`ING-TC-U1.1.1`), so
 * the v2.0 plan UPDATES the 2025-2026 rows in place instead of sitting beside
 * them. The FICHE (prérequis, acquis d'apprentissage, contenu, méthodes,
 * évaluation, bibliographie, enseignants) is a `courses__course` linked to
 * that module — the course row is the only thing in the product with those
 * columns (Pédagogiques → Fiche matière, `course-sheet` PDF), and until now
 * every one of the tenant's 842 courses hung off no programme and no module.
 * The course code is the module code: one fiche per ECUE, idempotent.
 *
 * WHERE EACH SEMESTER LANDS — follows the programmes the tenant already has:
 *   S1, S2      → "… : 1ère année Tronc Commun"  (ING-TC, same keys as before)
 *   S3          → "… : 2ème année Tronc Commun"  (ING-TC2 — that programme
 *                                                 held zero modules)
 *   S4, S5      → the option's programme (IA-DS → the "Business Intelligence &
 *                 Big Data" programme, which this plan RENAMED to "IA et Data
 *                 Science"; GLSI, CCV, Cyber → their own)
 *   S6 (stages) → EVERY option programme, because a 3rd-year student is
 *                 enrolled in an option and their transcript needs the PFE in
 *                 that programme's plan; there is no 3rd-year trunk programme.
 *
 * HOURS: the table splits Lecture / Workshop / Project / Self-Study. A module
 * stores CM/TD/TP, so Lecture → heuresCours and Workshop → heuresTp; Project
 * and Self-Study only exist on the course row (heuresProjet /
 * heuresTravailPersonnel) and go there. UE-level coefficient/ECTS have no
 * column (see import-iteam-study-plans.mjs) and are dropped, reported.
 *
 * STALE ROWS ARE NEVER DELETED SILENTLY. A module carrying one of these
 * prefixes whose code is not in v2.0 (the old option units, the old PFA
 * position) is REPORTED; `--retire-stale` soft-deletes them. Leaving both
 * means a study plan showing two S4 option units and 40 ECTS, so the flag
 * exists — but retiring a school's modules is the school's call.
 *
 * Nothing in the fiche maps to `objectives` (there is no "Objectifs" section;
 * the AA list is `learningOutcomes`), so that column is left alone rather
 * than filled with something else under the wrong label.
 */
import { execSync } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

const SITE = 'https://iteam-intranet.tn/programme/';
const GATEWAY = process.env.GATEWAY_URL ?? 'http://localhost:4020';
const TENANT = (process.env.TENANT ?? 'iteam_university').replace(/-/g, '_'); // people type the hyphen form (iteam-university)
const ADMIN_EMAIL = process.env.ADMIN_EMAIL ?? 'anas.maiza@iteam-univ.tn';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;
const args = process.argv.slice(2);
const APPLY = args.includes('--apply');
const RETIRE_STALE = args.includes('--retire-stale');
const onlyArg = args[args.indexOf('--only') + 1];
const ONLY = args.includes('--only') ? onlyArg : null;
const DO_MODULES = !ONLY || ONLY === 'modules';
const DO_COURSES = !ONLY || ONLY === 'courses';

if (TENANT !== 'iteam_university') {
  console.error(`refusing to run against tenant "${TENANT}" — this study plan is iteam_university's own`);
  process.exit(1);
}
if (ONLY && !['modules', 'courses'].includes(ONLY)) {
  console.error(`--only takes "modules" or "courses", not "${ONLY}"`);
  process.exit(1);
}

const TRUNK_1 = "Diplôme National d'Ingénieur en Informatique : 1ère année Tronc Commun";
const TRUNK_2 = "Diplôme National d'Ingénieur en Informatique : 2ème année Tronc Commun";
/** option key (from the table title) → [programme name in the tenant, code prefix] */
const OPTIONS = {
  'IA-DS': ["Diplôme National d'Ingénieur en Informatique Parcours Business Intelligence & Big Data", 'ING-BIBD'],
  GLSI: ["Diplôme National d'Ingénieur en Informatique parcours Génie Logiciel et Systèmes d'Informations", 'ING-GLSI'],
  CCV: ["Diplôme National d'Ingénieur en Informatique parcours Cloud Computing et Virtualisation", 'ING-CCV'],
  Cyber: ["Diplôme National d'Ingénieur en Informatique parcours Sécurité des Systèmes Informatiques et Réseaux", 'ING-SSIR'],
};
const LEVEL = 'Ingénieur';

/* ----------------------------------------------------------------------- */
/* helpers                                                                  */
/* ----------------------------------------------------------------------- */

const norm = (s) => String(s ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
const fold = (s) => norm(s).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[’‘`]/g, "'");
const num = (s) => {
  const v = String(s ?? '').trim().replace(/\s/g, '').replace(',', '.');
  if (v === '' || v === '-') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** `--show <code>` dumps the exact module + course bodies for one row (verification aid). */
const SHOW = args.includes('--show') ? norm(args[args.indexOf('--show') + 1]) : null;

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: '’', lsquo: '‘', eacute: 'é', egrave: 'è', agrave: 'à', ccedil: 'ç', ecirc: 'ê', ocirc: 'ô', ucirc: 'û', icirc: 'î', acirc: 'â', hellip: '…', laquo: '«', raquo: '»', ndash: '–', mdash: '—' };
function unescape(s) {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&([a-z]+);/gi, (m, e) => ENTITIES[e.toLowerCase()] ?? m);
}
/** Inline text of an HTML fragment: tags dropped, whitespace collapsed. */
const inline = (h) => unescape(h.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
/** Block text of an HTML fragment: one line per p/li/br, list items bulleted. */
function block(h) {
  const t = h
    .replace(/<\s*li[^>]*>/gi, '\n• ')
    .replace(/<\s*(p|div|h\d|tr|ul|ol)[^>]*>/gi, '\n')
    .replace(/<\s*br\s*\/?>/gi, '\n')
    .replace(/<\s*\/\s*(p|div|li|h\d|tr|ul|ol)\s*>/gi, '\n')
    .replace(/<[^>]+>/g, '');
  return unescape(t)
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
}
const normCode = (s) => String(s ?? '').replace(/\s+/g, '').replace(/^U\./, 'U');

async function fetchText(url) {
  const res = await fetch(url, { headers: { 'User-Agent': 'eduscola-import/1.0' } });
  if (!res.ok) throw new Error(`${url} → ${res.status}`);
  return res.text();
}

/* ----------------------------------------------------------------------- */
/* the study-plan tables (index page)                                        */
/* ----------------------------------------------------------------------- */

/**
 * Lay one <table> out on its PHYSICAL grid (rowspan + colspan honoured, the
 * standard HTML algorithm). Word→HTML export gave each table a different
 * physical width — 14, 15 or 25 columns, with "Lecture" spanning two of them
 * in S2 and every cell doubled in S5-CCV — so logical columns are read from
 * where the HEADER cells start, not by counting <td>s: the second header row
 * places the 4 identity columns, the third places the 10 figure columns.
 */
function tableGrid(tableHtml) {
  const grid = [];
  const rows = tableHtml.match(/<tr[\s\S]*?<\/tr>/g) ?? [];
  rows.forEach((tr, r) => {
    grid[r] ??= [];
    let c = 0;
    for (const m of tr.matchAll(/<t([dh])([^>]*)>([\s\S]*?)<\/t\1>/g)) {
      while (grid[r][c]) c++;
      const cell = {
        html: m[3], th: m[1] === 'h', start: c,
        rowspan: Number(/rowspan="(\d+)"/.exec(m[2])?.[1] ?? 1),
        colspan: Number(/colspan="(\d+)"/.exec(m[2])?.[1] ?? 1),
      };
      for (let dr = 0; dr < cell.rowspan; dr++) {
        grid[r + dr] ??= [];
        for (let dc = 0; dc < cell.colspan; dc++) grid[r + dr][c + dc] = cell;
      }
      c += cell.colspan;
    }
  });
  const isHeader = (row) => row.some((cell) => cell && (cell.th || /<strong>/.test(cell.html)));
  // A data row is its DISTINCT cells in physical order: a rowspan-carried
  // cell shows up in place, and a cell spanning two physical columns (S2's
  // "Lecture", S5-Cyber's "Total Hours") counts once — the 14 logical columns
  // come out in order whatever the physical width. Only a trailing filler cell
  // (S5-CCV) has to be dropped, hence `slice(0, 14)`.
  return grid.filter((row) => !isHeader(row)).map((row) => {
    const cells = [];
    for (const cell of row) if (cell && !cells.includes(cell)) cells.push(cell);
    const html = cells.slice(0, 14).map((c) => c.html);
    while (html.length < 14) html.push('');
    return html;
  });
}

function parseIndex(html) {
  const plans = [];
  for (const table of html.match(/<table[\s\S]*?<\/table>/g) ?? []) {
    const title = inline(/<th[^>]*>([\s\S]*?)<\/th>/.exec(table)?.[1] ?? '');
    const semester = Number(/SEMESTER\s*(\d)/i.exec(title)?.[1]);
    if (!semester) { console.warn(`  ! table "${title}" carries no semester — skipped`); continue; }
    const option = /IA et Data Science/i.test(title) ? 'IA-DS'
      : /G[eé]nie Logiciel/i.test(title) ? 'GLSI'
        : /Cloud Computing/i.test(title) ? 'CCV'
          : /Cybers/i.test(title) ? 'Cyber'
            : null;
    const modules = [];
    for (const r of tableGrid(table)) {
      const [unitCode, unit, codeHtml, nameHtml, total, lecture, workshop, project, self, unitCoef, coef, unitEcts, ects, regime] = r;
      const code = normCode(inline(codeHtml));
      const name = inline(nameHtml);
      if (!code || !name || /^total$/i.test(inline(unitCode)) || /^total$/i.test(code)) continue;
      const anchor = /href="[^"#]*\/([^"#\/]+\.html)#([^"]+)"/.exec(codeHtml);
      modules.push({
        semester, option, unitCode: normCode(inline(unitCode)), unit: inline(unit), code, name,
        total: num(inline(total)), lecture: num(inline(lecture)), workshop: num(inline(workshop)),
        project: num(inline(project)), self: num(inline(self)),
        unitCoef: num(inline(unitCoef)), coef: num(inline(coef)), unitEcts: num(inline(unitEcts)), ects: num(inline(ects)),
        regime: inline(regime) || null,
        page: anchor?.[1] ?? null, anchor: anchor?.[2] ?? null,
      });
    }
    plans.push({ title, semester, option, modules });
  }
  return plans;
}

/* ----------------------------------------------------------------------- */
/* the fiche pages                                                           */
/* ----------------------------------------------------------------------- */

const CIVILITY = /^(m\.|mme\.?|mlle\.?|mr\.?|mrs\.?|dr\.?|pr\.?|prof\.?|monsieur|madame)\s+/i;

function parseFichePage(html) {
  const fiches = new Map(); // anchor id → fiche
  const parts = html.split(/<div class="section" id="/).slice(1);
  for (const part of parts) {
    const id = part.slice(0, part.indexOf('"'));
    let body = part.slice(part.indexOf('>') + 1);
    // A "UE U4.6 — Option …" banner sits BETWEEN fiches, outside any section
    // div, so the split above leaves it at the tail of the previous fiche —
    // where it landed inside the bibliography. Cut there.
    const banner = body.indexOf('<div class="ue-header"');
    if (banner >= 0) body = body.slice(0, banner);
    const ecue = normCode(/ecue-badge">\s*ECUE\s*([^<]+)</.exec(body)?.[1] ?? '');
    const info = {};
    for (const m of body.matchAll(/<span class="info-label">([\s\S]*?)<\/span>\s*<span class="info-value">([\s\S]*?)<\/span>/g)) {
      info[inline(m[1])] = inline(m[2]);
    }
    const sections = [];
    const chunks = body.split(/<h3[^>]*>/).slice(1);
    for (const c of chunks) {
      const end = c.indexOf('</h3>');
      sections.push({ heading: inline(c.slice(0, end)), text: block(c.slice(end + 5)) });
    }
    fiches.set(id, { id, ecue, info, sections });
  }
  return fiches;
}

/** Route a fiche's sections into the course columns. */
function ficheToCourse(f) {
  const pick = (re) => f.sections.filter((s) => re.test(fold(s.heading)));
  const join = (list) => list.map((s) => (list.length > 1 ? `${s.heading}\n${s.text}` : s.text)).join('\n\n').trim();
  const learning = join(pick(/acquis d'apprentissage/));
  const content = join(pick(/^contenu/));
  const prereq = join(pick(/prerequis/));
  const teaching = join(pick(/methodes d'enseignement|techniques d'enseignement/));
  const biblio = join(pick(/references bibliographiques/));
  const evaluation = join(pick(/evaluation|critere d'attribution/));
  const teacherText = [
    ...pick(/^enseignant/).map((s) => s.text),
    ...Object.entries(f.info).filter(([k]) => /enseignant|intervenant|responsable/i.test(k)).map(([, v]) => v),
  ].join('\n');
  // Two names on one line are separated by the second one's civility
  // ("Mme Noussaiba Jaafer Mme Nessrine Ben Yahia"), so split there too; the
  // page also leaks the odd stray ">" from hand-edited markup.
  const teacherNames = [...new Set(
    teacherText
      .replace(/[<>]/g, ' ')
      .split(/\n|,|;|\/|&| et |•|\s+(?=(?:M\.|Mme|Mlle|Mr\.?|Dr\.?|Pr\.?)\s)/)
      .map((s) => s.replace(/\(.*?\)/g, '').trim().replace(CIVILITY, '').replace(/^M\s+/, '').trim())
      .filter((s) => s && s !== '-' && /[a-z]/i.test(s) && !/^à compléter$/i.test(s) && !/^(m|mme|mlle|mr|dr|pr)\.?$/i.test(s)),
  )];
  const responsable = Object.entries(f.info).find(([k]) => /^responsable/i.test(k))?.[1];
  const description = [
    responsable && responsable !== '-' ? `Responsable : ${responsable}` : null,
    prereq ? `Prérequis\n${prereq}` : null,
    content ? `Contenu détaillé\n${content}` : null,
    evaluation ? `Évaluation\n${evaluation}` : null,
  ].filter(Boolean).join('\n\n');
  return { description, learningOutcomes: learning, teachingMethods: teaching, bibliography: biblio, teacherNames };
}

/* ----------------------------------------------------------------------- */
/* gateway                                                                  */
/* ----------------------------------------------------------------------- */

let TOKEN = null;
async function api(method, url, body, attempt = 0) {
  const res = await fetch(`${GATEWAY}${url}`, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Tenant-Code': TENANT, ...(TOKEN ? { Authorization: `Bearer ${TOKEN}` } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await res.text();
  let parsed = null;
  try { parsed = text ? JSON.parse(text) : null; } catch { /* non-JSON */ }
  if (res.status === 429 && attempt < 6) {
    const wait = Number(res.headers.get('retry-after')) * 1000 || 5000 * 2 ** attempt;
    process.stdout.write(`[429 ${Math.round(wait / 1000)}s] `);
    await sleep(wait);
    return api(method, url, body, attempt + 1);
  }
  if (!res.ok) {
    const m = parsed?.message ?? text.slice(0, 200);
    throw new Error(`${method} ${url} → ${res.status}: ${Array.isArray(m) ? m.join('; ') : m}`);
  }
  return parsed;
}
const WRITE_DELAY_MS = Number(process.env.IMPORT_WRITE_DELAY_MS ?? 120);
async function write(method, url, body) { const o = await api(method, url, body); if (WRITE_DELAY_MS) await sleep(WRITE_DELAY_MS); return o; }

async function listAll(path, key) {
  const seen = new Map();
  for (let offset = 0; ; offset += 500) {
    const page = (await api('GET', `${path}${path.includes('?') ? '&' : '?'}limit=500&offset=${offset}`))[key] ?? [];
    let fresh = 0;
    for (const row of page) if (!seen.has(row.id)) { seen.set(row.id, row); fresh++; }
    if (page.length < 500 || fresh === 0) break; // short page, or a gateway that ignores offset
  }
  return [...seen.values()];
}

function pm2AuthSecret() {
  const port = (GATEWAY.match(/:(\d+)/) || [])[1];
  const name = port === '4020' ? 'eduscola2-prod' : port === '4010' ? 'eduscola2-backend' : null;
  if (!name || !/localhost|127\.0\.0\.1/.test(GATEWAY)) return null;
  try {
    const list = JSON.parse(execSync('pm2 jlist', { stdio: ['ignore', 'pipe', 'ignore'] }).toString());
    const proc = list.find((p) => p.name === name);
    if (!proc) return null;
    const env = execSync(`pm2 env ${proc.pm_id}`, { stdio: ['ignore', 'pipe', 'ignore'] }).toString().replace(/\x1b\[[0-9;]*m/g, '');
    return env.match(/^AUTH_SECRET:\s*(.+)$/m)?.[1].trim() ?? null;
  } catch { return null; }
}

async function authenticate() {
  if (ADMIN_PASSWORD) {
    const login = await api('POST', '/auth/login', { username: ADMIN_EMAIL, password: ADMIN_PASSWORD, tenantCode: TENANT });
    TOKEN = login.token ?? login.accessToken;
    return;
  }
  const secret = process.env.AUTH_SECRET ?? pm2AuthSecret();
  if (!secret) {
    console.error('set ADMIN_PASSWORD or AUTH_SECRET — neither has a default (and no local pm2 process to read it from)');
    process.exit(1);
  }
  const jwt = require('jsonwebtoken');
  TOKEN = jwt.sign({ userId: 'iteam-import-cli', email: ADMIN_EMAIL, tenantId: TENANT, role: 'Admin' }, secret, { algorithm: 'HS256', expiresIn: 3600 });
}

/* ----------------------------------------------------------------------- */
/* main                                                                     */
/* ----------------------------------------------------------------------- */

(async () => {
  console.log(`\n  iTeam intranet programme → tenant ${TENANT} @ ${GATEWAY}`);
  console.log(`  mode: ${APPLY ? 'APPLY (writing)' : 'DRY RUN (no writes)'}${RETIRE_STALE ? ' + retire stale modules' : ''}${ONLY ? ` — only ${ONLY}` : ''}\n`);

  // ---- 1. read the site --------------------------------------------------
  const index = await fetchText(SITE);
  const version = inline(/Version\s+[^<]+/.exec(index)?.[0] ?? '');
  const plans = parseIndex(index);
  const pages = [...new Set(plans.flatMap((p) => p.modules.map((m) => m.page)).filter(Boolean))];
  const fichesByPage = new Map();
  for (const page of pages) fichesByPage.set(page, parseFichePage(await fetchText(SITE + page)));
  const fichesByEcue = new Map();
  for (const fiches of fichesByPage.values()) for (const f of fiches.values()) if (f.ecue) fichesByEcue.set(f.ecue, f);

  const ficheCount = [...fichesByPage.values()].reduce((n, m) => n + m.size, 0);
  console.log(`  site: ${version || 'version unknown'} — ${plans.length} study-plan tables, ${pages.length} fiche pages, ${ficheCount} fiches`);
  // Two checksums guard the rowspan grid: the hour parts must add up to the
  // row's total, and a semester is 30 ECTS. A shifted column fails both.
  for (const p of plans) {
    const ects = p.modules.reduce((n, m) => n + (m.ects ?? 0), 0);
    const bad = p.modules.filter((m) => m.total != null && Math.abs((m.lecture ?? 0) + (m.workshop ?? 0) + (m.project ?? 0) + (m.self ?? 0) - m.total) > 0.01);
    console.log(`    S${p.semester} ${p.option ?? 'tronc commun'}: ${p.modules.length} modules, ${ects} ECTS${bad.length ? `, ${bad.length} row(s) whose hours do not add up: ${bad.map((m) => m.code).join(' ')}` : ''} — ${p.title}`);
  }

  // ---- 2. resolve programmes ---------------------------------------------
  await authenticate();
  const programs = (await api('GET', '/programs?limit=500')).programs ?? [];
  const progByName = new Map(programs.map((p) => [norm(p.name), p]));
  const need = [[TRUNK_1, 'ING-TC'], [TRUNK_2, 'ING-TC2'], ...Object.values(OPTIONS)];
  const targets = new Map(); // prefix → programme
  const unresolved = [];
  for (const [name, prefix] of need) {
    const p = progByName.get(norm(name));
    if (!p) unresolved.push(`no programme named "${name}"`); else targets.set(prefix, p);
  }
  if (unresolved.length) {
    console.error('\n  cannot resolve these programme names — aborting before any write:');
    for (const u of unresolved) console.error(`   • ${u}`);
    process.exit(1);
  }
  const years = (await api('GET', '/academic-years')).years ?? [];
  const activeYear = years.find((y) => y.isActive) ?? null;

  // ---- 3. lay the site's rows onto (programme, prefixed code) ------------
  /** @type {Array<{prefix:string, program:any, row:any}>} */
  const wanted = [];
  for (const plan of plans) {
    const prefixes = plan.option ? [OPTIONS[plan.option][1]]
      : plan.semester <= 2 ? ['ING-TC']
        : plan.semester === 3 ? ['ING-TC2']
          : Object.values(OPTIONS).map(([, prefix]) => prefix); // S6 → every option
    for (const prefix of prefixes) for (const row of plan.modules) wanted.push({ prefix, program: targets.get(prefix), row });
  }
  const codeOf = (w) => `${w.prefix}-${w.row.code}`;

  const existingModules = await listAll('/modules', 'modules');
  const moduleByCode = new Map(existingModules.map((m) => [norm(m.code), m]));
  const teachers = await listAll('/teachers', 'teachers');
  const words = (name) => fold(name).replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(Boolean);
  const teacherByKey = new Map();
  for (const t of teachers) teacherByKey.set(words(t.name).sort().join(' '), t);
  /**
   * Exact (order-insensitive, accent-insensitive) match first — the tenant
   * stores many names as "LASTNAME FIRSTNAME". Otherwise a UNIQUE teacher whose
   * surname agrees on its first four letters and who shares at least one
   * other name on its first three: the site spells the same people several
   * ways (Haïfa/Haifa, Nessrine/Nesrine, Jaafer/Jaafar, Chaabane/Chaabene,
   * Rachid/Rached, Mohmed/Mohamed, Draoui/Draouil) and sometimes adds a first
   * name the tenant lacks. Ambiguous → no match, reported, never a guess.
   */
  function findTeacher(name) {
    const w = words(name);
    if (w.length === 0) return null;
    const exact = teacherByKey.get([...w].sort().join(' '));
    if (exact) return exact;
    const last = w[w.length - 1].slice(0, 4);
    const rest = w.slice(0, -1).map((x) => x.slice(0, 3));
    const cands = teachers.filter((t) => {
      const tw = words(t.name);
      const i = tw.findIndex((x) => x.slice(0, 4) === last);
      if (i < 0) return false;
      const trest = tw.filter((_, j) => j !== i).map((x) => x.slice(0, 3));
      return rest.length === 0 || rest.some((r) => trest.includes(r));
    });
    return cands.length === 1 ? cands[0] : null;
  }

  const problems = [];
  const renames = [];
  const stats = { modules: { created: 0, updated: 0, unchanged: 0, failed: 0 }, courses: { created: 0, updated: 0, unchanged: 0, failed: 0 } };

  // ---- 4. modules --------------------------------------------------------
  if (DO_MODULES) {
    for (const w of wanted) {
      const { row } = w;
      const code = codeOf(w);
      // The site numbers semesters across the programme (S1…S6); the tenant
      // stores (année d'études, semestre 1|2) — modules 0006, feedback #381.
      const studyYear = Math.floor((row.semester - 1) / 2) + 1;
      const semInYear = ((row.semester - 1) % 2) + 1;
      const body = {
        programId: String(w.program.id), name: row.name, code, studyYear, semester: semInYear,
        credits: row.ects ?? 0,
        ...(row.unit ? { unit: row.unit } : {}),
        ...(row.coef != null ? { coefficient: row.coef } : {}),
        ...(row.regime ? { regime: row.regime } : {}),
        ...(row.lecture != null ? { heuresCours: row.lecture } : {}),
        ...(row.workshop != null ? { heuresTp: row.workshop } : {}),
        // null = PERMANENT: the plan holds for every academic year until the
        // school changes it (feedback #394); it is not re-entered each year.
        academicYearId: null,
      };
      const prev = moduleByCode.get(norm(code));
      if (SHOW === norm(code)) console.log(`\n  --show module ${code}\n${JSON.stringify(body, null, 2)}\n  existing: ${prev ? `#${prev.id}` : 'none'}`);
      try {
        if (!prev) {
          if (APPLY) { const r = await write('POST', '/modules', body); moduleByCode.set(norm(code), r.module ?? r); }
          stats.modules.created++;
          continue;
        }
        const patch = {};
        if (prev.name !== body.name) { patch.name = body.name; renames.push(`${code}: "${prev.name}" → "${body.name}"`); }
        if (prev.semester !== body.semester) patch.semester = body.semester;
        if ((prev.studyYear ?? 1) !== body.studyYear) patch.studyYear = body.studyYear;
        if (Number(prev.credits ?? 0) !== Number(body.credits)) patch.credits = body.credits;
        if ((prev.unit ?? null) !== (body.unit ?? null)) patch.unit = body.unit ?? null;
        for (const k of ['coefficient', 'heuresCours', 'heuresTp']) {
          if (body[k] !== undefined && Number(prev[k] ?? NaN) !== Number(body[k])) patch[k] = body[k];
        }
        if (body.regime && prev.regime !== body.regime) patch.regime = body.regime;
        if (String(prev.programId) !== body.programId) patch.programId = body.programId;
        // Rows created by earlier runs were pinned to the then-active year; the
        // plan is permanent, so a re-run lifts that pin (null = every year).
        if (prev.academicYearId != null) patch.academicYearId = null;
        if (Object.keys(patch).length === 0) { stats.modules.unchanged++; continue; }
        if (APPLY) await write('PATCH', `/modules/${prev.id}`, patch);
        stats.modules.updated++;
      } catch (e) { stats.modules.failed++; problems.push(`module ${code} "${row.name}": ${e.message}`); }
    }
  }

  // ---- 5. courses (fiches) ------------------------------------------------
  const unmatchedTeachers = new Map(); // name → count
  const matchedTeachers = new Map(); // site spelling → tenant name
  const noFiche = [];
  if (DO_COURSES) {
    const existingCourses = await listAll('/courses', 'courses');
    const courseByCode = new Map(existingCourses.map((c) => [norm(c.code), c]));
    for (const w of wanted) {
      const { row } = w;
      const code = codeOf(w);
      const mod = moduleByCode.get(norm(code));
      const fiche = (row.page && fichesByPage.get(row.page)?.get(row.anchor)) ?? fichesByEcue.get(row.code) ?? null;
      if (!fiche) { noFiche.push(code); }
      const f = fiche ? ficheToCourse(fiche) : { description: '', learningOutcomes: '', teachingMethods: '', bibliography: '', teacherNames: [] };
      const teacherIds = [];
      for (const name of f.teacherNames) {
        const t = findTeacher(name);
        if (t) { teacherIds.push(String(t.id)); matchedTeachers.set(name, t.name); }
        else unmatchedTeachers.set(name, (unmatchedTeachers.get(name) ?? 0) + 1);
      }
      const source = fiche ? `Source : ${SITE}${row.page}#${fiche.id} (${version})` : `Source : ${SITE} (${version})`;
      const body = {
        name: row.name, code, credits: row.ects ?? 0,
        programId: String(w.program.id),
        ...(mod ? { moduleId: String(mod.id) } : {}),
        semester: `S${((row.semester - 1) % 2) + 1}`, level: LEVEL,
        ...(row.lecture != null ? { heuresCours: row.lecture } : {}),
        ...(row.workshop != null ? { heuresTp: row.workshop } : {}),
        ...(row.project != null ? { heuresProjet: row.project } : {}),
        ...(row.self != null ? { heuresTravailPersonnel: row.self } : {}),
        ...(row.regime ? { regime: row.regime } : {}),
        ...(row.coef != null ? { coefficient: row.coef } : {}),
        teacherIds,
        description: [f.description, source].filter(Boolean).join('\n\n'),
        ...(f.learningOutcomes ? { learningOutcomes: f.learningOutcomes } : {}),
        ...(f.teachingMethods ? { teachingMethods: f.teachingMethods } : {}),
        ...(f.bibliography ? { bibliography: f.bibliography } : {}),
        // null = PERMANENT: the plan holds for every academic year until the
        // school changes it (feedback #394); it is not re-entered each year.
        academicYearId: null,
      };
      const prev = courseByCode.get(norm(code));
      if (SHOW === norm(code)) console.log(`\n  --show course ${code}\n${JSON.stringify({ ...body, teacherNames: f.teacherNames }, null, 2)}\n  existing: ${prev ? `#${prev.id}` : 'none'}`);
      try {
        if (!prev) {
          if (APPLY) await write('POST', '/courses', body);
          stats.courses.created++;
          continue;
        }
        const patch = {};
        const str = (v) => (v == null ? '' : String(v).trim());
        for (const [k, pk] of [['name', 'name'], ['semester', 'semester'], ['level', 'level'], ['regime', 'regime'], ['description', 'description'],
          ['learningOutcomes', 'learning_outcomes'], ['teachingMethods', 'teaching_methods'], ['bibliography', 'bibliography']]) {
          if (body[k] !== undefined && str(prev[pk]) !== str(body[k])) patch[k] = body[k];
        }
        for (const [k, pk] of [['credits', 'credits'], ['coefficient', 'coefficient'], ['heuresCours', 'heures_cours'], ['heuresTp', 'heures_tp'],
          ['heuresProjet', 'heures_projet'], ['heuresTravailPersonnel', 'heures_travail_personnel']]) {
          if (body[k] !== undefined && Number(prev[pk] ?? NaN) !== Number(body[k])) patch[k] = body[k];
        }
        if (str(prev.program_id) !== body.programId) patch.programId = body.programId;
        if (body.moduleId && str(prev.module_id) !== body.moduleId) patch.moduleId = body.moduleId;
        const prevTeachers = (prev.teachers ?? []).map((t) => String(t.id)).sort().join(',');
        if (prevTeachers !== [...teacherIds].sort().join(',')) patch.teacherIds = teacherIds;
        if (Object.keys(patch).length === 0) { stats.courses.unchanged++; continue; }
        if (APPLY) await write('PATCH', `/courses/${prev.id}`, patch);
        stats.courses.updated++;
      } catch (e) { stats.courses.failed++; problems.push(`course ${code} "${row.name}": ${e.message}`); }
    }
  }

  // ---- 6. stale modules (in the tenant under these prefixes, not on the site)
  const wantedCodes = new Set(wanted.map((w) => norm(codeOf(w))));
  const prefixes = [...targets.keys()];
  const stale = existingModules.filter((m) => prefixes.some((p) => norm(m.code).startsWith(`${norm(p)}-`)) && !wantedCodes.has(norm(m.code)));
  let retired = 0;
  if (RETIRE_STALE && DO_MODULES) {
    for (const m of stale) {
      try { if (APPLY) await write('DELETE', `/modules/${m.id}`); retired++; } catch (e) { problems.push(`retire ${m.code}: ${e.message}`); }
    }
  }

  // ---- 7. report ---------------------------------------------------------
  const droppedUnit = wanted.filter((w) => w.row.unitCoef != null || w.row.unitEcts != null).length;
  console.log(`\n  programmes       : ${[...targets.entries()].map(([p, pr]) => `${p} → #${pr.id}`).join(', ')}`);
  console.log(`  academic year    : rows are written PERMANENT (every year until changed)${activeYear ? `; header year now ${activeYear.name}` : ''}`);
  console.log(`  site rows        : ${wanted.length} (S6's ${plans.find((p) => p.semester === 6)?.modules.length ?? 0} stage rows × ${Object.keys(OPTIONS).length} options included)\n`);
  if (DO_MODULES) console.log(`  modules  created ${stats.modules.created}   updated ${stats.modules.updated}   unchanged ${stats.modules.unchanged}   failed ${stats.modules.failed}`);
  if (DO_COURSES) console.log(`  courses  created ${stats.courses.created}   updated ${stats.courses.updated}   unchanged ${stats.courses.unchanged}   failed ${stats.courses.failed}`);
  console.log(`  stale modules    : ${stale.length}${RETIRE_STALE ? ` (${APPLY ? 'retired' : 'would retire'} ${RETIRE_STALE ? stale.length : 0})` : ' (kept — pass --retire-stale to soft-delete)'}`);
  for (const m of stale.slice(0, 40)) console.log(`    • ${m.code}  S${m.semester}  ${m.name}`);
  if (retired && APPLY) console.log(`  retired          : ${retired}`);
  if (renames.length) {
    console.log(`\n  module renames (${renames.length}) — v2.0 replaced these titles:`);
    for (const r of renames.slice(0, 60)) console.log(`    • ${r}`);
    if (renames.length > 60) console.log(`    … and ${renames.length - 60} more`);
  }
  if (matchedTeachers.size) {
    const fuzzy = [...matchedTeachers.entries()].filter(([a, b]) => fold(a) !== fold(b));
    console.log(`\n  teachers matched: ${matchedTeachers.size} distinct names${fuzzy.length ? ` (${fuzzy.length} by spelling tolerance: ${fuzzy.map(([a, b]) => `${a} → ${b}`).join('; ')})` : ''}`);
  }
  if (noFiche.length) { console.log(`\n  rows with no fiche on the site (${noFiche.length}): ${noFiche.slice(0, 20).join(', ')}${noFiche.length > 20 ? ', …' : ''}`); }
  if (unmatchedTeachers.size) {
    console.log(`\n  teacher names on the site with no teacher record in the tenant (${unmatchedTeachers.size}) — courses saved without them:`);
    for (const [n, c] of [...unmatchedTeachers.entries()].sort((a, b) => b[1] - a[1]).slice(0, 40)) console.log(`    • ${n} (${c})`);
  }
  if (problems.length) {
    console.log(`\n  ── ${problems.length} problem(s) ──`);
    for (const p of problems.slice(0, 30)) console.log(`  • ${p}`);
    if (problems.length > 30) console.log(`  … and ${problems.length - 30} more`);
  }
  console.log(`\n  NOTE: UE-level coefficient/ECTS (${droppedUnit} rows carry one) are not stored — a UE is a label on its modules.`);
  console.log('  NOTE: Project / Self-Study hours live on the COURSE row only (a module stores CM/TD/TP).');
  if (!APPLY) console.log('\n  DRY RUN — nothing written. Re-run with --apply.\n'); else console.log('');
})().catch((e) => { console.error('\nFATAL:', e.message); process.exit(1); });
