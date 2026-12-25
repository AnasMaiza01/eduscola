#!/usr/bin/env node
/**
 * Generate a complete reference document for ONE tenant's database schema.
 *
 *   node scripts/tenant-db-report.mjs [tenantId] [--db eduscola2_prod] [--out <dir>]
 *
 * Reads the LIVE schema (information_schema + pg_catalog + row counts), so the
 * document describes what is actually deployed rather than what the Prisma
 * template says — the two can differ for a tenant the runtime provisioner
 * stood up (see CLAUDE.md "Prisma tenant template ⇄ runtime alignment").
 *
 * Emits HTML, then converts it to .docx with LibreOffice (already a dependency
 * of the document-template renderer — see TemplateRenderer). LibreOffice locks
 * its user profile, so the conversion uses a per-process profile directory
 * under the repo, exactly like TemplateRenderer does: snap/sandbox rules make
 * /tmp unusable for it.
 *
 * Connects via `psql` as the OS postgres role (peer auth), so no credential is
 * read, passed or logged.
 */
import { execFileSync } from 'node:child_process';
import { writeFileSync, mkdirSync, existsSync, rmSync } from 'node:fs';
import path from 'node:path';
import { psqlVariableArgs, quoteIdentifier, tenantSchemaFor } from './lib/sql-safety.mjs';

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const positional = args.filter((a, i) => !a.startsWith('--') && !['--db', '--out'].includes(args[i - 1]));
const TENANT = (positional[0] || 'iteam_university').replace(/-/g, '_'); // hyphen form accepted
const DB = flag('db', 'eduscola2_prod');
const PORT = flag('port', process.env.EDUSCOLA_PG_PORT ?? '5432'); // 5433 once isolated (deploy/postgres)
const OUT_DIR = flag('out', path.resolve('test-output'));
const SCHEMA = tenantSchemaFor(TENANT);
const SCHEMA_SQL = quoteIdentifier(SCHEMA);

/** Run SQL as the postgres OS role and return rows split on a unit separator. */
function q(sql, variables = {}) {
  const out = execFileSync(
    'sudo',
    ['-u', 'postgres', 'psql', '-p', PORT, '-d', DB, '-tAF', '', ...psqlVariableArgs(variables), '-v', 'ON_ERROR_STOP=1', '-f', '-'],
    { input: sql, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
  );
  return out.split('\n').filter(Boolean).map((l) => l.split(''));
}

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// ---------------------------------------------------------------------------
// 1. Collect
// ---------------------------------------------------------------------------
console.log(`Reading ${SCHEMA} from ${DB}…`);

// NULL limits mean "unlimited" (the enterprise tier), not "unknown".
const tenantMeta = q(`
  SELECT id, name, schema_name, status, subscription_tier,
         COALESCE(max_students::text,'unlimited'), COALESCE(max_teachers::text,'unlimited'),
         COALESCE(max_classes::text,'unlimited'), created_at::date, timezone
  FROM control_plane.tenants WHERE id = :'tenant_id'`, { tenant_id: TENANT })[0] ?? [];

const tables = q(`
  SELECT table_name FROM information_schema.tables
  WHERE table_schema = :'tenant_schema' AND table_type='BASE TABLE' ORDER BY table_name`,
{ tenant_schema: SCHEMA }).map((r) => r[0]);

const columns = q(`
  SELECT table_name, ordinal_position, column_name, data_type,
         COALESCE(character_maximum_length::text,''), is_nullable,
         COALESCE(column_default,'')
  FROM information_schema.columns WHERE table_schema = :'tenant_schema'
  ORDER BY table_name, ordinal_position`, { tenant_schema: SCHEMA });

const indexes = q(`
  SELECT tablename, indexname, indexdef FROM pg_indexes
  WHERE schemaname = :'tenant_schema' ORDER BY tablename, indexname`, { tenant_schema: SCHEMA });

const constraints = q(`
  SELECT r.relname, c.conname, c.contype, pg_get_constraintdef(c.oid)
  FROM pg_constraint c
  JOIN pg_class r ON r.oid=c.conrelid
  JOIN pg_namespace n ON n.oid=r.relnamespace
  WHERE n.nspname = :'tenant_schema' AND c.contype IN ('f','u','p')
  ORDER BY r.relname, c.contype DESC, c.conname`, { tenant_schema: SCHEMA });

// Exact row counts; table names are catalog data and are identifier-quoted.
const counts = Object.fromEntries(tables.map((t) => [
  t,
  Number(q(`SELECT count(*) FROM ${SCHEMA_SQL}.${quoteIdentifier(t)}`)[0]?.[0] ?? 0),
]));
const sizes = Object.fromEntries(
  q(`SELECT relname, pg_size_pretty(pg_total_relation_size(c.oid))
     FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
     WHERE n.nspname = :'tenant_schema' AND c.relkind='r'`, { tenant_schema: SCHEMA }).map((r) => [r[0], r[1]]),
);

// How many rows actually carry each column — the "is this field used?" answer.
const populated = {};
for (const t of tables) {
  if (!counts[t]) continue; // empty table: nothing to measure
  const cols = columns.filter((c) => c[0] === t).map((c) => c[2]);
  const sel = cols.map((c) => `count(${quoteIdentifier(c)})`).join(', ');
  const row = q(`SELECT ${sel} FROM ${SCHEMA_SQL}.${quoteIdentifier(t)}`)[0] ?? [];
  populated[t] = Object.fromEntries(cols.map((c, i) => [c, Number(row[i] ?? 0)]));
}

// ---------------------------------------------------------------------------
// 2. Group by plugin (the namespace before "__")
// ---------------------------------------------------------------------------
const PLUGIN_TITLES = {
  admissions: 'Admissions', attendance: 'Attendance', audit: 'Audit trail', blog: 'Blog',
  cash: 'Cash / treasury', classes: 'Classes & cohorts', competency: 'Competencies',
  complaints: 'Complaints', contact: 'Contact inbox', courses: 'Courses (matières)',
  deliberation: 'Deliberation (jury)', documents: 'Documents', exams: 'Exams',
  feedback: 'Feedback (AI Fixer)', grades: 'Grades', internships: 'Internships (stages)',
  iso: 'ISO 21001 quality', materials: 'Course materials', messages: 'Internal messaging',
  modules: 'Modules (UE)', notifications: 'Notifications', parents: 'Parents',
  payments: 'Student payments', planning: 'Planning (séances)', programs: 'Programmes (filières)',
  scheduling: 'Scheduling & academic years', search: 'Search', stages: 'Stages',
  students: 'Students', teachers: 'Teachers', 'teacher-payments': 'Teacher payroll',
  teacher_payments: 'Teacher payroll', teacher_sessions: 'Teacher sessions',
  transcripts: 'Transcripts', test_ping: 'Platform self-test',
};
const groups = new Map();
for (const t of tables) {
  const ns = t.includes('__') ? t.split('__')[0] : '(other)';
  if (!groups.has(ns)) groups.set(ns, []);
  groups.get(ns).push(t);
}
const orderedGroups = [...groups.entries()].sort((a, b) => {
  const rows = (g) => g[1].reduce((n, t) => n + (counts[t] || 0), 0);
  return rows(b) - rows(a) || a[0].localeCompare(b[0]);
});

const totalRows = Object.values(counts).reduce((a, b) => a + b, 0);
const emptyTables = tables.filter((t) => !counts[t]);

// ---------------------------------------------------------------------------
// 3. Render HTML
// ---------------------------------------------------------------------------
const S = `
<style>
 body { font-family: 'Liberation Sans', Arial, sans-serif; font-size: 10pt; color:#111; }
 h1 { font-size: 22pt; margin-bottom: 2pt; }
 h2 { font-size: 15pt; margin-top: 18pt; border-bottom: 1pt solid #888; padding-bottom: 3pt; }
 h3 { font-size: 12pt; margin-top: 14pt; margin-bottom: 3pt; }
 p.sub { color:#555; margin-top:0; }
 table { border-collapse: collapse; width: 100%; margin: 4pt 0 10pt 0; }
 th, td { border: 0.5pt solid #999; padding: 3pt 5pt; text-align: left; vertical-align: top; font-size: 8.5pt; }
 th { background: #e8e8e8; font-weight: bold; }
 td.num { text-align: right; }
 code, .mono { font-family: 'Liberation Mono', monospace; font-size: 8.5pt; }
 .muted { color: #666; }
 .warn { color: #9a0000; }
 .pb { page-break-before: always; }
</style>`;

const H = [];
H.push(`<html><head><meta charset="utf-8"><title>${esc(tenantMeta[1] || TENANT)} — Database Reference</title>${S}</head><body>`);

// --- Cover ---------------------------------------------------------------
H.push(`<h1>${esc(tenantMeta[1] || TENANT)}</h1>`);
H.push(`<p class="sub">Tenant database reference — schema <span class="mono">${esc(SCHEMA)}</span>, database <span class="mono">${esc(DB)}</span></p>`);
H.push(`<p class="sub">Generated ${new Date().toISOString().slice(0, 10)} from the live schema.</p>`);

H.push(`<h2>1. Tenant identity</h2><table>
<tr><th>Property</th><th>Value</th></tr>
<tr><td>Tenant id</td><td class="mono">${esc(tenantMeta[0] || TENANT)}</td></tr>
<tr><td>Display name</td><td>${esc(tenantMeta[1] || '')}</td></tr>
<tr><td>Postgres schema</td><td class="mono">${esc(tenantMeta[2] || SCHEMA)}</td></tr>
<tr><td>Status</td><td>${esc(tenantMeta[3] || '')}</td></tr>
<tr><td>Subscription tier</td><td>${esc(tenantMeta[4] || '')}</td></tr>
<tr><td>Limits (students / teachers / classes)</td><td>${esc(tenantMeta[5])} / ${esc(tenantMeta[6])} / ${esc(tenantMeta[7])}</td></tr>
<tr><td>Created</td><td>${esc(tenantMeta[8] || '')}</td></tr>
<tr><td>Timezone</td><td>${esc(tenantMeta[9] || '')}</td></tr>
</table>`);

// --- How the schema works ------------------------------------------------
H.push(`<h2>2. How this database is organised</h2>
<p><b>Isolation is by Postgres schema.</b> Every tenant of the platform gets its own schema named
<span class="mono">t_&lt;tenantId&gt;</span>; this one is <span class="mono">${esc(SCHEMA)}</span>. There is no
<span class="mono">tenant_id</span> column anywhere in these tables — the schema boundary <i>is</i> the isolation, so a query
can never accidentally cross tenants. Platform-wide data (the tenant directory, user accounts, roles, entitlements,
the migration ledger) lives in a separate <span class="mono">control_plane</span> schema, not here.</p>

<p><b>Tables are named <span class="mono">&lt;plugin&gt;__&lt;table&gt;</span>.</b> Each business module is an independent
plugin that owns its own tables and may not read another plugin's. Where a row needs to reference something owned by a
different plugin — a course pointing at a teacher, a séance at a room — it stores a plain <span class="mono">TEXT</span>
id with <b>no foreign key</b>, and the related record is resolved at read time over the internal message bus. That is why
this schema has only ${constraints.filter((c) => c[2] === 'f').length} foreign keys across ${tables.length} tables: FKs exist
only <i>within</i> a plugin.</p>

<p><b>Deletion is almost always soft.</b> Most tables carry a <span class="mono">deleted_at</span> column and every
application read filters <span class="mono">deleted_at IS NULL</span>. A raw <span class="mono">SELECT *</span> therefore
returns rows the application considers deleted — the usual explanation for a count that disagrees with the interface.</p>

<p><b>Personal data is encrypted at rest.</b> Fields such as a user's full name and phone number are encrypted by the
application before being written, so they appear as ciphertext when read directly with SQL. Business columns — course
names, amounts, dates — are stored in clear.</p>`);

// --- Summary -------------------------------------------------------------
H.push(`<h2>3. Contents at a glance</h2><table>
<tr><th>Measure</th><th>Value</th></tr>
<tr><td>Tables</td><td class="num">${tables.length}</td></tr>
<tr><td>Columns</td><td class="num">${columns.length}</td></tr>
<tr><td>Indexes</td><td class="num">${indexes.length}</td></tr>
<tr><td>Foreign keys (all within a plugin)</td><td class="num">${constraints.filter((c) => c[2] === 'f').length}</td></tr>
<tr><td>Unique constraints</td><td class="num">${constraints.filter((c) => c[2] === 'u').length}</td></tr>
<tr><td>Total rows</td><td class="num">${totalRows.toLocaleString('en-US')}</td></tr>
<tr><td>Tables holding data</td><td class="num">${tables.length - emptyTables.length} of ${tables.length}</td></tr>
</table>`);

H.push(`<h3>By module</h3><table><tr><th>Module</th><th>Tables</th><th>Rows</th><th>Largest table</th></tr>`);
for (const [ns, ts] of orderedGroups) {
  const rows = ts.reduce((n, t) => n + (counts[t] || 0), 0);
  const biggest = [...ts].sort((a, b) => (counts[b] || 0) - (counts[a] || 0))[0];
  H.push(`<tr><td>${esc(PLUGIN_TITLES[ns] || ns)}</td><td class="num">${ts.length}</td><td class="num">${rows.toLocaleString('en-US')}</td>`
    + `<td class="mono">${counts[biggest] ? esc(biggest) + ' (' + counts[biggest].toLocaleString('en-US') + ')' : '—'}</td></tr>`);
}
H.push(`</table>`);

// --- Empty tables --------------------------------------------------------
H.push(`<h3>Tables with no data (${emptyTables.length})</h3>
<p class="muted">Empty either because the feature is unused by this institution, or because the data lives in a
sibling table. Notably <span class="mono">classes__class</span> is empty while <span class="mono">classes__cohort</span>
holds ${(counts['classes__cohort'] || 0).toLocaleString('en-US')} rows: this institution models its groups as cohorts, and the
application falls back to the cohort table when the class table is completely empty.</p>
<p class="mono">${emptyTables.map(esc).join(', ') || '—'}</p>`);

// --- Per-module detail ---------------------------------------------------
H.push(`<h2 class="pb">4. Tables in detail</h2>
<p class="muted">For each table: its size, then every column with its type, whether it may be null, and how many
existing rows actually carry a value. That last column is the practical one — it shows which fields this institution
really uses. Indexes and constraints follow where they exist.</p>`);

for (const [ns, ts] of orderedGroups) {
  H.push(`<h3 class="pb">${esc(PLUGIN_TITLES[ns] || ns)} <span class="muted mono">(${esc(ns)})</span></h3>`);
  for (const t of ts) {
    const n = counts[t] || 0;
    H.push(`<p><b class="mono">${esc(t)}</b> — ${n.toLocaleString('en-US')} row${n === 1 ? '' : 's'}`
      + `${sizes[t] ? `, ${esc(sizes[t])} on disk` : ''}</p>`);
    H.push(`<table><tr><th>#</th><th>Column</th><th>Type</th><th>Null?</th><th>Default</th><th>Rows with a value</th></tr>`);
    for (const c of columns.filter((x) => x[0] === t)) {
      const [, pos, name, type, len, nullable, def] = c;
      const filled = populated[t]?.[name];
      const pct = n && filled !== undefined ? Math.round((filled / n) * 100) : null;
      const cell = n === 0 ? '<span class="muted">—</span>'
        : filled === 0 ? `<span class="warn">0 (never used)</span>`
        : `${filled.toLocaleString('en-US')} (${pct}%)`;
      H.push(`<tr><td class="num">${esc(pos)}</td><td class="mono">${esc(name)}</td>`
        + `<td>${esc(type)}${len ? `(${esc(len)})` : ''}</td>`
        + `<td>${nullable === 'YES' ? 'yes' : '<b>no</b>'}</td>`
        + `<td class="mono muted">${esc(def.length > 40 ? def.slice(0, 40) + '…' : def)}</td>`
        + `<td class="num">${cell}</td></tr>`);
    }
    H.push(`</table>`);

    const cons = constraints.filter((c) => c[0] === t);
    const idx = indexes.filter((i) => i[0] === t);
    if (cons.length || idx.length) {
      H.push(`<table><tr><th>Kind</th><th>Name</th><th>Definition</th></tr>`);
      for (const c of cons) {
        const kind = c[2] === 'p' ? 'Primary key' : c[2] === 'f' ? 'Foreign key' : 'Unique';
        H.push(`<tr><td>${kind}</td><td class="mono">${esc(c[1])}</td><td class="mono">${esc(c[3])}</td></tr>`);
      }
      for (const i of idx) {
        if (cons.some((c) => c[1] === i[1])) continue; // already shown as a constraint
        H.push(`<tr><td>Index</td><td class="mono">${esc(i[1])}</td><td class="mono">${esc(i[2].replace(/^CREATE (UNIQUE )?INDEX \S+ ON \S+ /, ''))}</td></tr>`);
      }
      H.push(`</table>`);
    }
  }
}

H.push(`</body></html>`);
const html = H.join('\n');

// ---------------------------------------------------------------------------
// 4. HTML -> .docx via LibreOffice
// ---------------------------------------------------------------------------
mkdirSync(OUT_DIR, { recursive: true });
const base = `${TENANT}-database-reference`;
const htmlPath = path.join(OUT_DIR, `${base}.html`);
writeFileSync(htmlPath, html, 'utf8');

// LibreOffice locks its user profile, so give this process its own, under the
// repo: snap/sandbox confinement makes /tmp unusable for it.
const profile = path.resolve(`.tmp-doc-render/lo-report-${process.pid}`);
mkdirSync(profile, { recursive: true });
try {
  execFileSync('soffice', [
    '--headless', '--norestore', `-env:UserInstallation=file://${profile}`,
    '--convert-to', 'docx:MS Word 2007 XML', '--outdir', OUT_DIR, htmlPath,
  ], { encoding: 'utf8', timeout: 180000, stdio: 'pipe' });
} finally {
  if (existsSync(profile)) rmSync(profile, { recursive: true, force: true });
}

const docx = path.join(OUT_DIR, `${base}.docx`);
if (!existsSync(docx)) throw new Error('LibreOffice produced no .docx');
console.log(`\n✅ ${docx}`);
console.log(`   ${tables.length} tables, ${columns.length} columns, ${totalRows.toLocaleString('en-US')} rows described.`);
