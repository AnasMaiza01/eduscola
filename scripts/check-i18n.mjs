#!/usr/bin/env node
/**
 * check-i18n.mjs — the translation gate for apps/web (`npm run i18n:check`).
 *
 *   node scripts/check-i18n.mjs                 # whole app; exit 1 on any error
 *   node scripts/check-i18n.mjs --files a.tsx,b # report source findings for these files only
 *   node scripts/check-i18n.mjs --unused        # also list catalogue keys no code uses
 *   node scripts/check-i18n.mjs --json          # machine-readable result
 *
 * Reads the source with the TypeScript compiler (no bundling, no browser) and fails on:
 *   missing      a key used in code (t / rich / plural / msg) that the French catalogue lacks
 *   bundle       a key that exists, but not in a bundle the file's surface loads
 *                (a dashboard page using a marketing-only key renders English)
 *   hardcoded    interface text written straight into JSX (text, or a string rendered from a
 *                {cond ? 'a' : 'b'} expression), an attribute (placeholder, title, aria-label,
 *                alt, label), a label-like property of a table ({ label: '…' } — use msg()),
 *                a toast / confirm / setError call or `new Error('…')`, instead of a key
 *   template     t(`…`) — a template literal is not a key and can never be translated
 *   placeholders a translation whose {placeholders} or <tags> differ from its key's
 *   conflict     one key translated differently by two namespaces of the same language
 *   catalogue    a locale file that is not a plain object of string literals, or a namespace
 *                missing from its language / from the app bundle (locales/fr/app.ts)
 *   orphan       an Arabic key that French does not have (nothing renders it)
 *   unmapped     a source file scripts/i18n-namespaces.mjs gives no namespace
 * and reports (without failing) unused keys, identical duplicates, dynamic t(expr) calls and
 * Arabic coverage. Text that is genuinely not to be translated (an e-mail shown as an example, a
 * product name) is marked `translate="no"` on its element, which the browser honours too; any
 * other exception carries `// i18n-ignore: <reason>` on its line or the line above.
 */
import { createRequire } from 'node:module';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, relative, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AGGREGATOR_OF, BUNDLE_OF, SURFACE_BUNDLES, namespaceOf, surfaceOf } from './i18n-namespaces.mjs';

const require = createRequire(import.meta.url);
const ts = require('typescript');

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_SRC = join(REPO, 'apps/web/src');

/** Exact strings that are names, not interface text, wherever they appear. */
const NOT_TEXT = new Set([
  'EduScola', 'eduscola', 'Neivos', 'Neivos Groupe', 'Microsoft Teams', 'Teams', 'Microsoft', 'Mistral', 'Google', 'Moodle',
  'ISO 21001', 'CSV', 'PDF', 'XLSX', 'Excel', 'Word', 'DOCX', 'TOTP', 'MFA', 'SSO', 'OK', 'ID', 'CIN', 'ECTS', 'TND', 'DT', 'API',
  'URL', 'IBAN', 'RIB', 'QR', 'IA', 'AI', 'LMS', 'ERP', 'SaaS', 'GitHub', 'LinkedIn', 'Facebook', 'Instagram', 'YouTube', 'X',
  'FR', 'EN', 'AR', 'Email', 'E-mail', 'e-mail', 'Brevo', 'Azure', 'Graph', 'Redis', 'MinIO', 'Sentry', 'Prisma', 'Node.js',
  'PostgreSQL', 'React', 'Audexy', 'iTeam', 'CC', 'DS', 'TP', 'TD', 'CM', 'PFE', 'PFA', 'UE', 'S1', 'S2', 'MX', 'P', 'h', 'min',
]);
const TEXT_ATTRS = new Set(['placeholder', 'title', 'aria-label', 'alt', 'label']);
const TEXT_CALLS = new Set(['toast', 'setError', 'confirm', 'alert', 'setMessage', 'setNotice', 'setSuccess', 'setInfo']);
const KEY_CALLS = new Set(['t', 'rich', 'msg', 'translate']);
/** Calls that only MARK or resolve a key outside a component — their bundle is the renderer's. */
const MARKER_CALLS = new Set(['msg', 'translate']);
/** Properties of a table entry that hold interface text: `{ key: 'x', label: msg('Overview') }`. */
const LABEL_PROPS = new Set(['label', 'title', 'description', 'placeholder', 'heading', 'subtitle', 'hint', 'helpText', 'emptyText', 'tooltip', 'caption', 'message', 'shortLabel', 'confirmLabel']);
const PASS_THROUGH = (n) =>
  ts.isConditionalExpression(n) || ts.isParenthesizedExpression(n) ||
  (ts.isBinaryExpression(n) && [ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken].includes(n.operatorToken.kind));
const CONTEXT = /^[a-zA-Z][a-zA-Z0-9_-]*::/;
const sourceText = (k) => k.replace(CONTEXT, '');
const hasLetters = (s) => /\p{L}{2,}/u.test(s);
const norm = (s) => s.replace(/\s+/g, ' ').trim();

function parse(file) {
  const text = readFileSync(file, 'utf8');
  return ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
}

function listFiles(dir) {
  const out = [];
  (function walk(d) {
    for (const e of readdirSync(d)) {
      const p = join(d, e);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(ts|tsx)$/.test(e) && !e.endsWith('.d.ts')) out.push(p);
    }
  })(dir);
  return out.sort();
}

// ------------------------------------------------------------------------ catalogues ---

/** Entries of a locale namespace file: `const x = { 'k': 'v', … } satisfies …; export default x;` */
export function readCatalogue(file) {
  const sf = parse(file);
  const errors = [];
  const entries = new Map();
  const spreads = [];
  let obj = null;
  const visit = (n) => {
    if (ts.isVariableDeclaration(n) && n.initializer) {
      let init = n.initializer;
      if (ts.isSatisfiesExpression?.(init) || ts.isAsExpression(init)) init = init.expression;
      if (ts.isObjectLiteralExpression(init)) obj = init;
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  if (!obj) return { entries, spreads, errors: [`${file}: no catalogue object found`] };
  for (const p of obj.properties) {
    const line = sf.getLineAndCharacterOfPosition(p.getStart()).line + 1;
    if (ts.isSpreadAssignment(p)) {
      spreads.push(p.expression.getText(sf));
      continue;
    }
    if (!ts.isPropertyAssignment(p)) {
      errors.push(`${file}:${line}: entries must be 'key': 'value' pairs`);
      continue;
    }
    const k = ts.isStringLiteral(p.name) || ts.isIdentifier(p.name) || ts.isNumericLiteral(p.name) ? p.name.text : null;
    const v = p.initializer;
    if (k === null) errors.push(`${file}:${line}: computed key`);
    else if (!(ts.isStringLiteral(v) || ts.isNoSubstitutionTemplateLiteral(v))) errors.push(`${file}:${line}: value of '${k}' is not a string literal`);
    else if (!v.text.trim()) errors.push(`${file}:${line}: empty translation for '${k}'`);
    else if (entries.has(k)) errors.push(`${file}:${line}: duplicate key '${k}'`);
    else entries.set(k, { value: v.text, line });
  }
  return { entries, spreads, errors };
}

function tokens(s) {
  return {
    vars: [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(','),
    tags: [...s.matchAll(/<(\w+)>/g)].map((m) => m[1]).sort().join(','),
  };
}

// ------------------------------------------------------------------------ source scan ---

function calleeName(expr) {
  if (ts.isIdentifier(expr)) return expr.text;
  if (ts.isPropertyAccessExpression(expr)) return expr.name.text;
  return null;
}

function isOptedOut(node) {
  for (let n = node.parent; n; n = n.parent) {
    if (ts.isJsxElement(n) || ts.isJsxSelfClosingElement(n)) {
      const attrs = (ts.isJsxElement(n) ? n.openingElement : n).attributes.properties;
      for (const a of attrs) {
        if (!ts.isJsxAttribute(a)) continue;
        const name = a.name.getText();
        if (name === 'translate' && a.initializer && ts.isStringLiteral(a.initializer) && a.initializer.text === 'no') return true;
      }
    }
  }
  return false;
}

/** Keys used, hardcoded text and dynamic calls in one source file. */
export function scanSource(file, rel) {
  const sf = parse(file);
  const used = [];
  const hardcoded = [];
  const templates = [];
  const literals = new Set();
  let dynamic = 0;
  const at = (n) => `${rel}:${sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1}`;
  const lines = sf.text.split('\n');
  const ignored = (n) => {
    const line = sf.getLineAndCharacterOfPosition(n.getStart(sf)).line;
    return /i18n-ignore/.test(lines[line] ?? '') || /i18n-ignore/.test(lines[line - 1] ?? '');
  };
  const flag = (n, text) => {
    const s = norm(text);
    if (s && hasLetters(s) && !NOT_TEXT.has(s) && !isOptedOut(n) && !ignored(n)) hardcoded.push({ where: at(n), text: s.slice(0, 70) });
  };
  // `msg()` only MARKS a key held in a table; it is translated where it is rendered, possibly on
  // another surface (App.tsx's dashboard route titles) — so its bundle is not checked here.
  const useKey = (lit, node, marker = false) => used.push({ key: lit, where: at(node), marker });

  const visit = (n) => {
    if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) literals.add(n.text);
    if (ts.isCallExpression(n)) {
      const name = calleeName(n.expression);
      const [first, second] = n.arguments;
      if (name && KEY_CALLS.has(name) && first) {
        if (ts.isStringLiteral(first) || ts.isNoSubstitutionTemplateLiteral(first)) useKey(first.text, first, MARKER_CALLS.has(name));
        else if (ts.isTemplateExpression(first)) templates.push(at(first));
        else dynamic++;
      }
      if (name === 'plural' && second && ts.isObjectLiteralExpression(second)) {
        for (const p of second.properties) {
          if (ts.isPropertyAssignment(p) && (ts.isStringLiteral(p.initializer) || ts.isNoSubstitutionTemplateLiteral(p.initializer))) useKey(p.initializer.text, p.initializer);
        }
      }
      // api.ts-style error helpers: xxxError(res, 'Failed to load …') — the fallback is shown to the user.
      if (name && /Error$/.test(name) && name !== 'Error') {
        for (const a of n.arguments) if (ts.isStringLiteral(a) || ts.isNoSubstitutionTemplateLiteral(a)) flag(a, a.text);
      }
      if (name && TEXT_CALLS.has(name) && first && (ts.isStringLiteral(first) || ts.isNoSubstitutionTemplateLiteral(first) || ts.isTemplateExpression(first))) {
        flag(first, ts.isTemplateExpression(first) ? first.head.text : first.text);
      }
    }
    if (ts.isNewExpression(n) && n.expression.getText(sf) === 'Error' && n.arguments?.[0]) {
      const a = n.arguments[0];
      if (ts.isStringLiteral(a) || ts.isNoSubstitutionTemplateLiteral(a)) flag(a, a.text);
      else if (ts.isTemplateExpression(a)) flag(a, a.head.text + a.templateSpans.map((sp) => sp.literal.text).join(' '));
      else if (ts.isBinaryExpression(a) && (ts.isStringLiteral(a.right) || ts.isTemplateExpression(a.right))) flag(a.right, ts.isStringLiteral(a.right) ? a.right.text : a.right.head.text);
    }
    if (ts.isJsxText(n)) flag(n, n.text);
    // A string or template rendered from a JSX expression: {open ? 'Close' : 'Open'}, {`${n} items`}.
    if ((ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n) || ts.isTemplateExpression(n)) && n.parent) {
      let p = n.parent;
      while (p && PASS_THROUGH(p)) p = p.parent;
      if (p && ts.isJsxExpression(p) && p.parent && !ts.isJsxAttribute(p.parent)) {
        const isCondition = ts.isConditionalExpression(n.parent) && n.parent.condition === n;
        if (!isCondition) flag(n, ts.isTemplateExpression(n) ? n.head.text + ' ' + n.templateSpans.map((sp) => sp.literal.text).join(' ') : n.text);
      }
    }
    // A label-like property holding a literal: tables of tabs / statuses / options.
    if ((ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) && n.parent && ts.isPropertyAssignment(n.parent) && n.parent.initializer === n) {
      const prop = n.parent.name.getText(sf).replace(/['"]/g, '');
      if (LABEL_PROPS.has(prop)) flag(n, n.text);
    }
    if (ts.isJsxAttribute(n) && TEXT_ATTRS.has(n.name.getText()) && n.initializer) {
      let target = null;
      if (ts.isStringLiteral(n.initializer)) target = n.initializer;
      else if (ts.isJsxExpression(n.initializer) && n.initializer.expression) {
        let e = n.initializer.expression;
        // title={x ? 'a' : 'b'} — each literal branch is text too
        const branches = [];
        const collect = (x) => { if (PASS_THROUGH(x)) ts.forEachChild(x, (c) => { if (!(ts.isConditionalExpression(x) && x.condition === c)) collect(c); }); else branches.push(x); };
        collect(e);
        for (const b of branches) if (ts.isStringLiteral(b) || ts.isNoSubstitutionTemplateLiteral(b)) flag(b, b.text);
        else if (ts.isTemplateExpression(b)) flag(b, b.head.text + ' ' + b.templateSpans.map((sp) => sp.literal.text).join(' '));
      }
      if (target) flag(target, target.text);
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return { used, hardcoded, templates, literals, dynamic };
}

// ------------------------------------------------------------------------ the check ---

export function runCheck({ src = DEFAULT_SRC, files: only = null } = {}) {
  const errors = [];
  const warnings = [];
  const info = {};
  const localeDir = join(src, 'i18n/locales');

  // Catalogues, per language and namespace.
  const langs = existsSync(localeDir) ? readdirSync(localeDir).filter((d) => statSync(join(localeDir, d)).isDirectory()) : [];
  const cat = {}; // lang → ns → Map
  for (const lang of langs) {
    cat[lang] = {};
    for (const f of readdirSync(join(localeDir, lang)).filter((f) => f.endsWith('.ts'))) {
      const ns = f.replace(/\.ts$/, '');
      if (lang === 'fr' && Object.values(AGGREGATOR_OF).includes(ns)) continue; // aggregators, checked below
      if (!(ns in BUNDLE_OF)) {
        errors.push({ kind: 'catalogue', msg: `${lang}/${f}: not a namespace known to scripts/i18n-namespaces.mjs` });
        continue;
      }
      const { entries, errors: e } = readCatalogue(join(localeDir, lang, f));
      e.forEach((msg) => errors.push({ kind: 'catalogue', msg: relative(REPO, msg) }));
      cat[lang][ns] = entries;
    }
  }
  if (!cat.fr) {
    errors.push({ kind: 'catalogue', msg: 'no French catalogue (apps/web/src/i18n/locales/fr)' });
    return { errors, warnings, info };
  }
  for (const ns of Object.keys(BUNDLE_OF)) {
    if (!cat.fr[ns]) errors.push({ kind: 'catalogue', msg: `missing namespace fr/${ns}.ts` });
  }
  for (const [bundleName, file] of Object.entries(AGGREGATOR_OF)) {
    const agg = join(localeDir, `fr/${file}.ts`);
    if (!existsSync(agg)) {
      errors.push({ kind: 'catalogue', msg: `missing fr/${file}.ts (the ${bundleName} bundle)` });
      continue;
    }
    const spread = new Set(readCatalogue(agg).spreads);
    for (const [ns, bundle] of Object.entries(BUNDLE_OF)) {
      if (bundle === bundleName && !spread.has(ns)) errors.push({ kind: 'catalogue', msg: `fr/${file}.ts does not include the '${ns}' namespace` });
    }
  }

  // Keys per language and bundle; conflicts between namespaces a surface reads together (the site
  // and the dashboard never share a lookup table, so marketing vs app may legitimately differ).
  const coReadable = (a, b) => Object.values(SURFACE_BUNDLES).some((bs) => bs.includes(BUNDLE_OF[a]) && bs.includes(BUNDLE_OF[b]));
  const byBundle = {}; // lang → bundle → Map(key → {value, ns})
  for (const lang of Object.keys(cat)) {
    byBundle[lang] = {};
    const seen = new Map(); // key → [{value, ns}]
    for (const [ns, entries] of Object.entries(cat[lang])) {
      const bundle = BUNDLE_OF[ns];
      byBundle[lang][bundle] ??= new Map();
      for (const [key, { value, line }] of entries) {
        for (const prev of seen.get(key) ?? []) {
          if (!coReadable(prev.ns, ns)) continue;
          if (prev.value !== value) {
            errors.push({ kind: 'conflict', msg: `${lang}: '${key}' is '${prev.value}' in ${prev.ns} but '${value}' in ${ns}:${line} — give one a context ('ctx::${key}')` });
          } else warnings.push({ kind: 'duplicate', msg: `${lang}: '${key}' is in both ${prev.ns} and ${ns} — keep one` });
        }
        seen.set(key, [...(seen.get(key) ?? []), { value, ns }]);
        byBundle[lang][bundle].set(key, { value, ns });
        const a = tokens(sourceText(key));
        const b = tokens(value);
        if (a.vars !== b.vars || a.tags !== b.tags) {
          errors.push({ kind: 'placeholders', msg: `${lang}/${ns}.ts:${line}: '${key}' → '${value}' (placeholders {${a.vars}}/{${b.vars}}, tags <${a.tags}>/<${b.tags}>)` });
        }
      }
    }
  }
  const frAll = new Map();
  for (const m of Object.values(byBundle.fr)) for (const [k, v] of m) frAll.set(k, v);

  // Source.
  const files = listFiles(src);
  const allUsed = new Set();
  const allLiterals = new Set();
  let dynamic = 0;
  const onlySet = only ? new Set(only.map((f) => relative(src, resolve(f)))) : null;
  for (const file of files) {
    const rel = relative(src, file);
    if (rel.startsWith('i18n/locales/')) continue;
    const ns = namespaceOf(rel);
    if (ns === undefined) {
      errors.push({ kind: 'unmapped', msg: `${rel}: give it a namespace in scripts/i18n-namespaces.mjs` });
      continue;
    }
    if (ns === null) continue;
    const r = scanSource(file, rel);
    r.used.forEach((u) => allUsed.add(u.key));
    r.literals.forEach((l) => allLiterals.add(l));
    dynamic += r.dynamic;
    if (onlySet && !onlySet.has(rel)) continue;
    const surface = surfaceOf(ns);
    const bundles = surface === 'both' ? ['common'] : SURFACE_BUNDLES[surface];
    for (const u of r.used) {
      if (!frAll.has(u.key)) errors.push({ kind: 'missing', msg: `${u.where}: no French for '${u.key}' (add it to locales/fr/${ns}.ts)` });
      // A marker (msg / translate) in a common-scope file (App.tsx, api.ts) holds a label rendered
      // on a surface it cannot know; anywhere else it renders on the file's own surface.
      else if (!(u.marker && surface === 'both') && !bundles.some((b) => byBundle.fr[b]?.has(u.key))) {
        errors.push({ kind: 'bundle', msg: `${u.where}: '${u.key}' is in fr/${frAll.get(u.key).ns}.ts, which ${surface === 'both' ? 'is not in the common bundle' : `the ${surface} surface does not load`} — move it to ${surface === 'site' ? 'marketing' : surface === 'app' ? `${ns} or shared` : 'common'}` });
      }
    }
    r.templates.forEach((w) => errors.push({ kind: 'template', msg: `${w}: t(\`…\`) can never match a catalogue key — use a key with {placeholders}` }));
    r.hardcoded.forEach((h) => errors.push({ kind: 'hardcoded', msg: `${h.where}: "${h.text}" — wrap it in t() (or mark the element translate="no" if it is not interface text)` }));
  }

  // Unused keys (a literal anywhere counts: tables of labels are often plain constants).
  const unused = [...frAll.keys()].filter((k) => !allUsed.has(k) && !allLiterals.has(k));
  info.unused = unused;
  info.dynamicCalls = dynamic;
  info.keys = Object.fromEntries(Object.entries(byBundle.fr).map(([b, m]) => [b, m.size]));

  // Arabic: orphans fail, coverage is reported (Arabic is not offered until it is reviewed).
  if (byBundle.ar) {
    const arAll = new Map();
    for (const m of Object.values(byBundle.ar)) for (const [k, v] of m) arAll.set(k, v);
    for (const [k, v] of arAll) if (!frAll.has(k)) errors.push({ kind: 'orphan', msg: `ar/${v.ns}.ts: '${k}' has no French counterpart — nothing renders it` });
    const site = new Set([...(byBundle.fr.common?.keys() ?? []), ...(byBundle.fr.marketing?.keys() ?? [])]);
    const covered = [...site].filter((k) => arAll.has(k)).length;
    info.arabicSiteCoverage = site.size ? covered / site.size : 0;
  }
  return { errors, warnings, info };
}

// ------------------------------------------------------------------------ CLI ---

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const filesArg = args.find((a) => a.startsWith('--files='))?.slice(8) ?? (args.includes('--files') ? args[args.indexOf('--files') + 1] : null);
  const result = runCheck({ files: filesArg ? filesArg.split(',').filter(Boolean) : null });
  if (args.includes('--json')) {
    process.stdout.write(JSON.stringify(result, null, 2) + '\n');
  } else {
    const byKind = {};
    for (const e of result.errors) (byKind[e.kind] ??= []).push(e.msg);
    for (const [kind, list] of Object.entries(byKind)) {
      console.log(`\n✗ ${kind} (${list.length})`);
      for (const m of list.slice(0, args.includes('--all') ? Infinity : 60)) console.log(`  ${m}`);
      if (list.length > 60 && !args.includes('--all')) console.log(`  … ${list.length - 60} more (--all)`);
    }
    if (result.warnings.length) console.log(`\n! ${result.warnings.length} warning(s)${args.includes('--warnings') ? '' : ' (--warnings to list)'}`);
    if (args.includes('--warnings')) result.warnings.forEach((w) => console.log(`  ${w.msg}`));
    if (args.includes('--unused')) result.info.unused.forEach((k) => console.log(`  unused: ${k}`));
    const i = result.info;
    console.log(
      `\nkeys: ${JSON.stringify(i.keys ?? {})} · unused: ${i.unused?.length ?? 0} · dynamic t(expr) calls: ${i.dynamicCalls ?? 0}` +
        (i.arabicSiteCoverage !== undefined ? ` · Arabic site coverage: ${(i.arabicSiteCoverage * 100).toFixed(1)} % (not offered until reviewed)` : ''),
    );
    console.log(result.errors.length ? `\n${result.errors.length} error(s)` : '\n✓ i18n check passed');
  }
  process.exit(result.errors.length ? 1 : 0);
}
