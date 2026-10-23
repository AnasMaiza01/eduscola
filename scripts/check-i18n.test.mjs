/**
 * The i18n gate (scripts/check-i18n.mjs) against small fixture trees: each rule fires on the
 * defect it exists for and stays quiet on the correct form. `npm run test:i18n`.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { runCheck } from './check-i18n.mjs';

const NAMESPACES = [
  'common', 'navigation', 'shared', 'dashboard', 'statistics', 'students', 'teachers', 'academics', 'planning', 'grades',
  'finance', 'communication', 'administration', 'errors', 'marketing', 'auth', 'landing',
];
const APP_NS = NAMESPACES.filter((n) => !['common', 'marketing', 'auth', 'landing'].includes(n));

const catalogue = (name, entries) =>
  `const ${name} = {\n${Object.entries(entries).map(([k, v]) => `  ${JSON.stringify(k)}: ${JSON.stringify(v)},`).join('\n')}\n} satisfies Record<string, string>;\n\nexport default ${name};\n`;

/** A fixture apps/web/src: `files` are source files, `fr` / `ar` are namespace → entries. */
function tree({ files = {}, fr = {}, ar = {}, skipAggregators = false }) {
  const src = mkdtempSync(join(tmpdir(), 'i18n-check-'));
  const write = (rel, text) => {
    mkdirSync(dirname(join(src, rel)), { recursive: true });
    writeFileSync(join(src, rel), text);
  };
  for (const ns of NAMESPACES) write(`i18n/locales/fr/${ns}.ts`, catalogue(ns, fr[ns] ?? {}));
  for (const [ns, entries] of Object.entries(ar)) write(`i18n/locales/ar/${ns}.ts`, catalogue(ns, entries));
  if (!skipAggregators) {
    write('i18n/locales/fr/app.ts', `${APP_NS.map((n) => `import ${n} from './${n}';`).join('\n')}\nconst app = { ${APP_NS.map((n) => `...${n}`).join(', ')} };\nexport default app;\n`);
    write('i18n/locales/fr/site.ts', `import marketing from './marketing';\nimport auth from './auth';\nimport landing from './landing';\nconst site = { ...marketing, ...auth, ...landing };\nexport default site;\n`);
  }
  for (const [rel, text] of Object.entries(files)) write(rel, text);
  return src;
}

function check(spec) {
  const src = tree(spec);
  try {
    return runCheck({ src });
  } finally {
    rmSync(src, { recursive: true, force: true });
  }
}
const kinds = (r) => r.errors.map((e) => e.kind);

test('a clean page passes', () => {
  const r = check({
    files: {
      'pages/StudentsPage.tsx': `export function P({ s }) { const { t } = useI18n(); return <div><h1>{t('Students')}</h1><span translate="no">{s.name}</span><p>{s.name}</p></div>; }`,
    },
    fr: { students: { Students: 'Étudiants' } },
  });
  assert.deepEqual(r.errors, []);
});

test('missing: a key used in code with no French', () => {
  const r = check({ files: { 'pages/StudentsPage.tsx': `const x = () => t('Add Student');` } });
  assert.deepEqual(kinds(r), ['missing']);
  assert.match(r.errors[0].msg, /pages\/StudentsPage\.tsx:1: no French for 'Add Student'/);
});

test('hardcoded: JSX text, text attributes, rendered literals, label tables, toasts and errors', () => {
  const r = check({
    files: {
      'pages/StudentsPage.tsx': [
        `export function P({ open }) {`,
        `  toast('Saved');`,
        `  if (!open) throw new Error('Could not load');`,
        `  const TABS = [{ key: 'a', label: 'Overview' }];`,
        `  return <div title="Close">Add a student <input placeholder="Search…" />{open ? 'Open' : 'Closed'}</div>;`,
        `}`,
      ].join('\n'),
    },
  });
  const texts = r.errors.filter((e) => e.kind === 'hardcoded').map((e) => e.msg.match(/: "(.*?)" —/)[1]).sort();
  assert.deepEqual(texts, ['Add a student', 'Close', 'Closed', 'Could not load', 'Open', 'Overview', 'Saved', 'Search…']);
});

test('hardcoded: translate="no", i18n-ignore, names and symbols are not interface text', () => {
  const r = check({
    files: {
      'pages/StudentsPage.tsx': [
        `export function P() {`,
        `  // i18n-ignore: an example address, the same in every language`,
        `  const example = { placeholder: 'jane@school.tn' };`,
        `  return <div><code translate="no">npm run seed</code><span>EduScola</span><span> — </span><b>12 / 20</b></div>;`,
        `}`,
      ].join('\n'),
    },
  });
  assert.deepEqual(r.errors, []);
});

test('template: t() with a template literal can never match a key', () => {
  const r = check({ files: { 'pages/StudentsPage.tsx': 'const x = (n) => t(`${n} students`);' } });
  assert.deepEqual(kinds(r), ['template']);
});

test('placeholders and tags must match between the key and its translation', () => {
  const r = check({
    fr: { common: { 'Showing {shown} of {total}': '{shown} sur {totl}', 'Read the <a>terms</a>': 'Lisez les conditions' } },
  });
  assert.deepEqual(kinds(r).sort(), ['placeholders', 'placeholders']);
});

test('conflict: one key, two translations a surface reads together; contexts and other surfaces are fine', () => {
  const conflict = check({ fr: { students: { Status: 'Statut' }, grades: { Status: 'État' } } });
  assert.deepEqual(kinds(conflict), ['conflict']);
  const ok = check({
    fr: { shared: { Apply: 'Appliquer' }, marketing: { Apply: 'Candidater' }, statistics: { 'stats::Present': 'Présents' }, students: { Present: 'Présent' } },
  });
  assert.deepEqual(ok.errors, []);
});

test('bundle: a dashboard page cannot rely on a public-site-only key', () => {
  const r = check({ files: { 'pages/StudentsPage.tsx': `const x = () => t('Apply');` }, fr: { marketing: { Apply: 'Candidater' } } });
  assert.deepEqual(kinds(r), ['bundle']);
  // msg() only marks a key; it is translated where it renders, so its bundle is not checked.
  // msg() in App.tsx / api.ts only marks a key rendered on another surface: not checked there…
  const marked = check({ files: { 'App.tsx': `const T = msg('Students');` }, fr: { students: { Students: 'Étudiants' } } });
  assert.deepEqual(marked.errors, []);
  // …but a dashboard file's table renders on the dashboard, so its keys must be in the app bundle.
  const table = check({ files: { 'pages/StudentsPage.tsx': `const L = { photo: msg('Photo') };` }, fr: { marketing: { Photo: 'Photo' } } });
  assert.deepEqual(kinds(table), ['bundle']);
});

test('catalogue: a value that is not a string literal, and a namespace the app bundle forgets', () => {
  const src = tree({ fr: { common: { Ok: 'OK' } } });
  writeFileSync(join(src, 'i18n/locales/fr/students.ts'), `const students = { Students: 'Étu' + 'diants' };\nexport default students;\n`);
  writeFileSync(join(src, 'i18n/locales/fr/app.ts'), `import common from './common';\nconst app = { ...navigation };\nexport default app;\n`);
  try {
    const r = runCheck({ src });
    assert.ok(r.errors.some((e) => e.kind === 'catalogue' && /not a string literal/.test(e.msg)));
    assert.ok(r.errors.some((e) => e.kind === 'catalogue' && /does not include the 'students' namespace/.test(e.msg)));
  } finally {
    rmSync(src, { recursive: true, force: true });
  }
});

test('orphan: an Arabic key French does not have; Arabic coverage is reported', () => {
  const r = check({ fr: { marketing: { Home: 'Accueil', Contact: 'Contact' } }, ar: { marketing: { Home: 'الرئيسية', Gone: 'x' } } });
  assert.deepEqual(kinds(r), ['orphan']);
  assert.equal(r.info.arabicSiteCoverage, 0.5);
});

test('unmapped: a new source file must be given a namespace', () => {
  const r = check({ files: { 'pages/BrandNewPage.tsx': 'export const x = 1;' } });
  assert.deepEqual(kinds(r), ['unmapped']);
});

test('unused keys are reported, not failed', () => {
  const r = check({ fr: { students: { 'Nobody uses me': 'Personne' } } });
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.info.unused, ['Nobody uses me']);
});
