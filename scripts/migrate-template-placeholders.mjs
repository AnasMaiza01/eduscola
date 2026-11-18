#!/usr/bin/env node
/**
 * migrate-template-placeholders.mjs — rewrite every STORED document template
 * from the legacy `{{token}}` placeholder syntax to the canonical `{token}`
 * (decision 2026-11-18, see docs/claude-spec.md "Document template
 * placeholders are single braces").
 *
 *   GATEWAY_URL=http://localhost:4010 AUTH_SECRET=… \
 *     node scripts/migrate-template-placeholders.mjs acme iteam_university        # DRY RUN
 *   … node scripts/migrate-template-placeholders.mjs --apply acme iteam_university
 *   … node scripts/migrate-template-placeholders.mjs --all [--apply]              # every active tenant (needs DATABASE_URL, read-only)
 *   node scripts/migrate-template-placeholders.mjs --check-file=path/to/x.docx   # offline: convert one file, write x.converted.docx
 *
 * Credentials come from the environment with NO defaults: GATEWAY_URL plus
 * either AUTH_SECRET (a short-lived Admin token is minted per tenant, like
 * import-iteam-templates.mjs) or ADMIN_EMAIL + ADMIN_PASSWORD (one tenant).
 *
 * WHAT IT TOUCHES, per tenant, through the HTTP API only:
 *   - a document type's uploaded .docx          GET/POST /documents/types/:id/template
 *   - a document type's in-app editor template  PATCH /documents/types/:id { editorTemplate }
 *   - a generated-document .docx template       GET/POST /documents/generated-templates/:kind
 * PDF templates carry AcroForm field NAMES, no braces — nothing to do.
 *
 * SAFETY
 *   - Dry run unless --apply. Idempotent: a template already in `{token}`
 *     syntax is reported "ok" and left alone, so a re-run changes nothing.
 *   - The .docx rewrite is run-aware: Word splits `{{studentName}}` across
 *     formatting runs at will, so the braces are located in the paragraph's
 *     JOINED text and exactly one `{` and one `}` are deleted from whichever
 *     runs hold them — no run is merged, so fonts/bold/spacing survive.
 *   - Every converted file is VERIFIED before upload: it must compile with
 *     docxtemplater's `{ }` delimiters and expose the SAME placeholder set as
 *     before. A legacy file with a lone `{x}` (plain text in legacy mode, a
 *     placeholder after conversion) or a stray brace fails that check and is
 *     SKIPPED with the reason — never uploaded half-right.
 *   - --apply refuses to run against a gateway still on the old code (its
 *     extractor finds no placeholder in a `{token}` file, so the template
 *     would silently stop overriding the built-in layout). Probed via
 *     GET /documents/editor-placeholders/enrollment-certificate.
 *   - Before each replacement the ORIGINAL is written under
 *     template-backups/<timestamp>/<tenant>/ (gitignored); after it, the
 *     placeholder list the gateway stored is compared with the expected one
 *     and the original is re-uploaded if they differ.
 *   - Paced (≈3 req/s) with 429 back-off: the gateway allows ~100 req/min.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(ROOT, 'package.json'));
const PizZip = require('pizzip');
const Docxtemplater = require('docxtemplater');

const args = process.argv.slice(2);
const CHECK_FILE = args.find((a) => a.startsWith('--check-file='))?.slice('--check-file='.length);
const APPLY = args.includes('--apply');
const ALL = args.includes('--all');
const tenantArgs = args.filter((a) => !a.startsWith('--'));
const GATEWAY = process.env.GATEWAY_URL;
const AUTH_SECRET = process.env.AUTH_SECRET;
const ADMIN_EMAIL = process.env.ADMIN_EMAIL;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;

if (!CHECK_FILE && !GATEWAY) fail('set GATEWAY_URL (no default)');
if (!CHECK_FILE && !AUTH_SECRET && !(ADMIN_EMAIL && ADMIN_PASSWORD)) fail('set AUTH_SECRET, or ADMIN_EMAIL + ADMIN_PASSWORD — neither has a default');
if (!CHECK_FILE && !ALL && !tenantArgs.length) fail('name the tenants to migrate, or pass --all');
if (ALL && tenantArgs.length) fail('pass either --all or tenant names, not both');
if (!AUTH_SECRET && (ALL || tenantArgs.length > 1)) fail('ADMIN_EMAIL/ADMIN_PASSWORD sign in to ONE tenant; use AUTH_SECRET for several');

function fail(msg) {
  console.error(msg);
  process.exit(1);
}

// ------------------------------------------------------------- grammar ----
// Mirrors packages/contracts/src/document-placeholders.ts (a script cannot import the TS package).
// Free-text names, like docxtemplater (`{{Nom et Prénom}}`, `{{CIN/Pass}}`): no braces, < >, line breaks.
const NAME = '[^{}<>\\r\\n]*?[^{}<>\\s]';
const LEGACY = () => new RegExp(`\\{\\{\\s*([#^/]?)\\s*(${NAME})\\s*\\}\\}`, 'g');
const ANY = () => new RegExp(`\\{\\{\\s*([#^/]?)\\s*(${NAME})\\s*\\}\\}|\\{\\s*([#^/]?)\\s*(${NAME})\\s*\\}`, 'g');
const isLegacy = (text) => LEGACY().test(text);

/** Every tag (control + name) of a text, read with the syntax the text itself uses. */
function tagsOf(text) {
  const legacy = isLegacy(text);
  const out = [];
  for (const m of text.matchAll(ANY())) {
    if (m[2] !== undefined) out.push(`${m[1]}${m[2].trim()}`);
    else if (!legacy) out.push(`${m[3]}${m[4].trim()}`);
  }
  return [...new Set(out)].sort();
}

/** Legacy text → canonical text (`{{ #a.b }}` → `{#a.b}`). */
const toSingle = (text) => text.replace(LEGACY(), (_m, control, name) => `{${control}${name.trim()}}`);

// ---------------------------------------------------------------- docx ----
const PARTS = /^word\/(?:document|header\d*|footer\d*|footnotes|endnotes)\.xml$/;
const W_T = /(<w:t(?:\s[^>]*)?>)([^<]*)(<\/w:t>)/g;

/** Visible text of every fillable part — same reading as TemplateRenderer.docxText. */
function docxText(zip) {
  return zip
    .file(PARTS)
    .map((f) => f.asText().replace(/<\/w:p>/g, '\n').replace(/<w:tab\/>/g, ' ').replace(/<[^>]+>/g, ''))
    .join('\n');
}

/**
 * Delete one `{` and one `}` around every legacy placeholder of a Word XML
 * part, wherever the runs split it. Works on the raw (escaped) <w:t> content:
 * braces, identifiers and spaces are never entity-escaped, so offsets hold.
 * Paragraph-scoped (joined text resets at every </w:p>), like docxtemplater.
 */
function convertPartXml(xml) {
  const nodes = [...xml.matchAll(W_T)].map((m) => ({ start: m.index, full: m[0], open: m[1], text: m[2], close: m[3] }));
  if (!nodes.length) return xml;
  // Group text nodes by paragraph: a </w:p> between two nodes starts a new group.
  const groups = [];
  let current = [];
  for (let i = 0; i < nodes.length; i++) {
    if (i > 0 && xml.slice(nodes[i - 1].start + nodes[i - 1].full.length, nodes[i].start).includes('</w:p>')) {
      groups.push(current);
      current = [];
    }
    current.push(nodes[i]);
  }
  groups.push(current);

  for (const group of groups) {
    const joined = group.map((n) => n.text).join('');
    const drop = new Set();
    for (const m of joined.matchAll(LEGACY())) {
      drop.add(m.index); // first '{'
      drop.add(m.index + m[0].length - 1); // last '}'
    }
    if (!drop.size) continue;
    let offset = 0;
    for (const n of group) {
      let kept = '';
      for (let i = 0; i < n.text.length; i++) if (!drop.has(offset + i)) kept += n.text[i];
      offset += n.text.length;
      n.newText = kept;
    }
  }
  let out = '';
  let last = 0;
  for (const n of nodes) {
    out += xml.slice(last, n.start);
    out += n.newText === undefined ? n.full : `${n.open}${n.newText}${n.close}`;
    last = n.start + n.full.length;
  }
  return out + xml.slice(last);
}

/** { status: 'ok' | 'convert' | 'skip', reason?, buffer?, before?, after? } for one .docx. */
function convertDocx(buf) {
  let zip;
  try {
    zip = new PizZip(buf);
  } catch (err) {
    return { status: 'skip', reason: `not a readable .docx (${err.message})` };
  }
  const beforeText = docxText(zip);
  if (!isLegacy(beforeText)) return { status: 'ok' };
  const before = tagsOf(beforeText);
  for (const f of zip.file(PARTS)) zip.file(f.name, convertPartXml(f.asText()));
  const out = zip.generate({ type: 'nodebuffer', compression: 'DEFLATE' });

  const check = new PizZip(out);
  const afterText = docxText(check);
  if (isLegacy(afterText)) return { status: 'skip', reason: 'some {{…}} could not be rewritten (split across paragraphs?)' };
  const after = tagsOf(afterText);
  if (String(before) !== String(after)) {
    return { status: 'skip', reason: `placeholders would change: [${before}] → [${after}] (a lone {x} or stray brace in the file)` };
  }
  try {
    new Docxtemplater(check, { paragraphLoop: true, linebreaks: true, delimiters: { start: '{', end: '}' }, errorLogging: false });
  } catch (err) {
    const details = (err.properties?.errors ?? []).map((x) => x.properties?.explanation ?? x.message).filter(Boolean);
    return { status: 'skip', reason: `converted file does not compile: ${details.join('; ') || err.message}` };
  }
  return { status: 'convert', buffer: out, before, after };
}

// -------------------------------------------------------- editor JSON ----
/** Same contract as convertDocx, for a v1 (blocks) / v2 (html) editor template. */
function convertEditor(template) {
  const texts = template.version === 2 ? [String(template.html ?? '')] : (template.blocks ?? []).map((b) => String(b.text ?? ''));
  const whole = texts.join('\n');
  if (!isLegacy(whole)) return { status: 'ok' };
  const before = tagsOf(whole);
  const next =
    template.version === 2
      ? { ...template, html: toSingle(String(template.html ?? '')) }
      : { ...template, blocks: (template.blocks ?? []).map((b) => ({ ...b, text: toSingle(String(b.text ?? '')) })) };
  const nextWhole = next.version === 2 ? next.html : next.blocks.map((b) => b.text).join('\n');
  const after = tagsOf(nextWhole);
  if (String(before) !== String(after)) {
    return { status: 'skip', reason: `placeholders would change: [${before}] → [${after}] (a lone {x} in the text)` };
  }
  return { status: 'convert', template: next, before, after };
}

// ---------------------------------------------------------------- http ----
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let lastCall = 0;

async function http(tenant, token, method, url, body, { raw = false } = {}, attempt = 0) {
  const wait = lastCall + 350 - Date.now();
  if (wait > 0) await sleep(wait);
  lastCall = Date.now();
  const res = await fetch(`${GATEWAY}${url}`, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Tenant-Code': tenant, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (res.status === 429 && attempt < 6) {
    const backoff = Number(res.headers.get('retry-after')) * 1000 || 5000 * 2 ** attempt;
    process.stdout.write(`[429 ${Math.round(backoff / 1000)}s] `);
    await sleep(backoff);
    return http(tenant, token, method, url, body, { raw }, attempt + 1);
  }
  if (raw && res.ok) return Buffer.from(await res.arrayBuffer());
  const text = await res.text();
  let parsed = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    /* non-JSON */
  }
  if (!res.ok) {
    const m = parsed?.message ?? text.slice(0, 200);
    const err = new Error(`${method} ${url} → ${res.status}: ${Array.isArray(m) ? m.join('; ') : m}`);
    err.status = res.status;
    throw err;
  }
  return parsed;
}

async function tokenFor(tenant) {
  if (AUTH_SECRET) {
    const jwt = require('jsonwebtoken');
    return jwt.sign({ userId: 'template-placeholder-migration', email: 'template-migration@cli.local', tenantId: tenant, role: 'Admin' }, AUTH_SECRET, {
      algorithm: 'HS256',
      expiresIn: 1800,
    });
  }
  const login = await http(tenant, null, 'POST', '/auth/login', { username: ADMIN_EMAIL, password: ADMIN_PASSWORD, tenantCode: tenant });
  return login.token ?? login.accessToken;
}

async function discoverTenants() {
  const url = process.env.DATABASE_URL;
  if (!url) fail('--all reads the active tenants from the control plane: set DATABASE_URL (read-only use)');
  const { Client } = require('pg');
  const client = new Client({ connectionString: url, connectionTimeoutMillis: 5000 });
  await client.connect();
  try {
    return (await client.query("SELECT id FROM control_plane.tenants WHERE status = 'active' ORDER BY id")).rows.map((r) => String(r.id));
  } finally {
    await client.end().catch(() => undefined);
  }
}

// ---------------------------------------------------------------- main ----
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const BACKUP_ROOT = path.join(ROOT, 'template-backups', stamp);
const safe = (s) => String(s).replace(/[^\w.\- ]+/g, '_');
const sameList = (a, b) => String([...a].sort()) === String([...b].sort());
/** What the gateway stores as `placeholders`: value tags only, section markers dropped. */
const valueNames = (tags) => tags.filter((t) => !/^[#^/]/.test(t));

function backup(tenant, name, bytes) {
  const dir = path.join(BACKUP_ROOT, safe(tenant));
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, safe(name));
  fs.writeFileSync(file, bytes);
  return path.relative(ROOT, file);
}

const totals = { converted: 0, wouldConvert: 0, alreadyOk: 0, skipped: 0, errors: 0 };

async function migrateTenant(tenant) {
  console.log(`\n  ▶ ${tenant}`);
  let token;
  try {
    token = await tokenFor(tenant);
  } catch (err) {
    console.log(`      ✗ cannot authenticate: ${err.message}`);
    totals.errors += 1;
    return;
  }
  const call = (method, url, body, opts) => http(tenant, token, method, url, body, opts);

  if (APPLY) {
    // Old gateway code would extract ZERO placeholders from a `{token}` file.
    const probe = await call('GET', '/documents/editor-placeholders/enrollment-certificate').catch((err) => err);
    if (probe instanceof Error) {
      if (probe.status === 403 || probe.status === 404) {
        console.log('      – documents module not available on this tenant, nothing to migrate');
        return;
      }
      throw probe;
    }
    if ((probe.placeholders ?? []).some((p) => String(p).startsWith('{{'))) {
      fail(`\n  ✗ ${GATEWAY} still runs the pre-{token} gateway code — restart/deploy it before --apply (nothing was changed on ${tenant})`);
    }
  }

  let types;
  try {
    types = (await call('GET', '/documents/types')).types ?? [];
  } catch (err) {
    if (err.status === 403 || err.status === 404) {
      console.log('      – documents module not available on this tenant, nothing to migrate');
      return;
    }
    throw err;
  }

  const report = (label, outcome, extra = '') => console.log(`      ${outcome} ${label}${extra ? ` — ${extra}` : ''}`);

  // 1. Document types: uploaded .docx and in-app editor templates.
  for (const type of types) {
    const label = `type #${type.id} « ${type.name} »`;
    try {
      if (type.editorTemplate) {
        const r = convertEditor(type.editorTemplate);
        if (r.status === 'ok') { totals.alreadyOk += 1; continue; }
        if (r.status === 'skip') { totals.skipped += 1; report(`${label} (editor)`, '⚠ SKIP', r.reason); continue; }
        if (!APPLY) { totals.wouldConvert += 1; report(`${label} (editor)`, '→ would convert', r.before.join(', ')); continue; }
        backup(tenant, `type-${type.id}-editor.json`, Buffer.from(JSON.stringify(type.editorTemplate, null, 2)));
        const saved = (await call('PATCH', `/documents/types/${type.id}`, { editorTemplate: r.template })).type;
        if (!sameList(saved?.placeholders ?? [], valueNames(r.after))) {
          await call('PATCH', `/documents/types/${type.id}`, { editorTemplate: type.editorTemplate });
          throw new Error(`gateway stored [${saved?.placeholders}] instead of [${valueNames(r.after)}] — original restored`);
        }
        totals.converted += 1;
        report(`${label} (editor)`, '✓ converted', r.after.join(', '));
        continue;
      }
      if (type.fileType !== 'docx') continue;
      const bytes = await call('GET', `/documents/types/${type.id}/template`, undefined, { raw: true });
      const r = convertDocx(bytes);
      if (r.status === 'ok') { totals.alreadyOk += 1; continue; }
      if (r.status === 'skip') { totals.skipped += 1; report(`${label} (${type.templateFilename})`, '⚠ SKIP', r.reason); continue; }
      if (!APPLY) { totals.wouldConvert += 1; report(`${label} (${type.templateFilename})`, '→ would convert', r.before.join(', ')); continue; }
      const kept = backup(tenant, `type-${type.id}-${type.templateFilename}`, bytes);
      const upload = (buf) =>
        call('POST', `/documents/types/${type.id}/template`, {
          originalName: type.templateFilename,
          ...(type.templateMimeType ? { mimeType: type.templateMimeType } : {}),
          dataBase64: buf.toString('base64'),
        });
      const saved = (await upload(r.buffer)).type;
      if (!sameList(saved?.placeholders ?? [], valueNames(r.after))) {
        await upload(bytes);
        throw new Error(`gateway stored [${saved?.placeholders}] instead of [${valueNames(r.after)}] — original restored`);
      }
      totals.converted += 1;
      report(`${label} (${type.templateFilename})`, '✓ converted', `backup ${kept}`);
    } catch (err) {
      totals.errors += 1;
      report(label, '✗ ERROR', err.message);
    }
  }

  // 2. Tenant-wide generated-document templates (Admin/Manager catalogue).
  let catalogue = [];
  try {
    catalogue = (await call('GET', '/documents/generated-templates')).templates ?? [];
  } catch (err) {
    totals.errors += 1;
    report('generated-document templates', '✗ ERROR', err.message);
  }
  for (const entry of catalogue) {
    const tpl = entry.template;
    if (!tpl || tpl.fileType !== 'docx') continue;
    const label = `generated « ${entry.kind} » (${tpl.filename})`;
    try {
      const bytes = await call('GET', `/documents/generated-templates/${entry.kind}/file`, undefined, { raw: true });
      const r = convertDocx(bytes);
      if (r.status === 'ok') { totals.alreadyOk += 1; continue; }
      if (r.status === 'skip') { totals.skipped += 1; report(label, '⚠ SKIP', r.reason); continue; }
      if (!APPLY) { totals.wouldConvert += 1; report(label, '→ would convert', r.before.join(', ')); continue; }
      const kept = backup(tenant, `generated-${entry.kind}-${tpl.filename}`, bytes);
      const upload = (buf) =>
        call('POST', `/documents/generated-templates/${entry.kind}`, {
          originalName: tpl.filename,
          ...(tpl.mimeType ? { mimeType: tpl.mimeType } : {}),
          dataBase64: buf.toString('base64'),
        });
      await upload(r.buffer);
      // The upload answers { kind, uploaded } only — read back what was stored.
      const refreshed = ((await call('GET', '/documents/generated-templates')).templates ?? []).find((x) => x.kind === entry.kind);
      const stored = refreshed?.template?.placeholders ?? [];
      if (!sameList(stored, valueNames(r.after))) {
        await upload(bytes);
        throw new Error(`gateway stored [${stored}] instead of [${valueNames(r.after)}] — original restored`);
      }
      totals.converted += 1;
      report(label, '✓ converted', `backup ${kept}`);
    } catch (err) {
      totals.errors += 1;
      report(label, '✗ ERROR', err.message);
    }
  }
}

if (CHECK_FILE) {
  // Offline: convert one local .docx and write the result beside it — touches no stack.
  const r = convertDocx(fs.readFileSync(CHECK_FILE));
  if (r.status === 'convert') {
    const out = CHECK_FILE.replace(/\.docx$/i, '') + '.converted.docx';
    fs.writeFileSync(out, r.buffer);
    console.log(`convert: [${r.before}] → [${r.after}]\nwrote ${out}`);
  } else {
    console.log(r.status === 'ok' ? 'ok: already {token} syntax, nothing to do' : `skip: ${r.reason}`);
  }
  process.exit(r.status === 'skip' ? 1 : 0);
}

const tenants = ALL ? await discoverTenants() : tenantArgs;
console.log(`\n  Template placeholders {{token}} → {token} — ${APPLY ? 'APPLY (writing)' : 'DRY RUN (no writes)'}`);
console.log(`  gateway ${GATEWAY} · ${tenants.length} tenant(s)`);
for (const tenant of tenants) await migrateTenant(tenant);

console.log(
  `\n  ${APPLY ? `converted ${totals.converted}` : `would convert ${totals.wouldConvert}`} · already {token} ${totals.alreadyOk} · skipped ${totals.skipped} · errors ${totals.errors}`,
);
if (APPLY && totals.converted) console.log(`  originals kept under ${path.relative(ROOT, BACKUP_ROOT)}/ — re-upload one from Documents → Types to roll it back`);
if (!APPLY && totals.wouldConvert) console.log('  re-run with --apply to write');
process.exit(totals.errors ? 1 : 0);
