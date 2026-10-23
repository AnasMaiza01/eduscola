/**
 * Behaviour of the web app's i18n runtime (apps/web/src/i18n/runtime.ts) and its React binding
 * (apps/web/src/i18n.tsx), run under `node --test` (`npm run test:i18n`) — no browser, no test
 * framework: the TypeScript sources are bundled with the repo's esbuild, React renders on the
 * server. The browser-level journey (no reload, no refetch, persistence across navigation) is
 * apps/web/tests/e2e/i18n.spec.ts.
 */
import { test, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const esbuild = require('esbuild');
const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const WEB = join(REPO, 'apps/web/src');

// ---- a minimal browser: localStorage, <html>, location (reload must never be called) ----------
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};
const htmlAttrs = new Map();
globalThis.document = { documentElement: { setAttribute: (k, v) => htmlAttrs.set(k, v), getAttribute: (k) => htmlAttrs.get(k) ?? null } };
let reloads = 0;
globalThis.window = { location: { search: '', reload: () => { reloads += 1; } } };

// ---- bundle the TypeScript once ---------------------------------------------------------------
// Inside the repo's node_modules so the bundle resolves react from it (and git ignores it).
const cacheDir = join(REPO, 'node_modules/.cache');
mkdirSync(cacheDir, { recursive: true });
const out = mkdtempSync(join(cacheDir, 'i18n-test-'));
after(() => rmSync(out, { recursive: true, force: true }));
const entry = join(out, 'entry.tsx');
writeFileSync(
  entry,
  `export * as runtime from ${JSON.stringify(join(WEB, 'i18n/runtime.ts'))};
   export * as config from ${JSON.stringify(join(WEB, 'i18n/config.ts'))};
   export * as binding from ${JSON.stringify(join(WEB, 'i18n.tsx'))};
   export { renderToStaticMarkup } from 'react-dom/server';
   export { createElement } from 'react';`,
);
await esbuild.build({
  entryPoints: [entry],
  bundle: true,
  format: 'esm',
  platform: 'node',
  jsx: 'automatic',
  outfile: join(out, 'bundle.mjs'),
  nodePaths: [join(REPO, 'node_modules')],
  external: ['react', 'react-dom', 'react-dom/server', 'react/jsx-runtime', 'lucide-react'],
  // Built as with VITE_LANG_AR=true, so the right-to-left path is exercised (it is off in production).
  define: { 'import.meta.env': JSON.stringify({ VITE_LANG_AR: 'true', DEV: false }) },
  logLevel: 'error',
});
const { runtime: rt, config, binding, renderToStaticMarkup, createElement: h } = await import(pathToFileURL(join(out, 'bundle.mjs')).href);

const FR_COMMON = {
  Students: 'Étudiants',
  'Add Student': 'Ajouter un étudiant',
  'Showing {shown} of {total}': '{shown} sur {total} affichés',
  '{count} student': '{count} étudiant',
  '{count} students': '{count} étudiants',
  'gender::Not specified': 'Non renseigné',
  'nationality::Not specified': 'Non renseignée',
  'Read the <terms>terms</terms> first.': 'Lisez d’abord les <terms>conditions</terms>.',
};
const FR_APP = { Apply: 'Appliquer', Program: 'Filière' };
const FR_SITE = { Apply: 'Candidater', Program: 'Programme' };
let loads = 0;
const fixture = (entries) => () => {
  loads += 1;
  return Promise.resolve({ default: entries });
};

beforeEach(() => {
  rt.__resetForTests();
  store.clear();
  htmlAttrs.clear();
  reloads = 0;
  loads = 0;
  rt.__setLoaderForTests('fr', 'common', fixture(FR_COMMON));
  rt.__setLoaderForTests('fr', 'app', fixture(FR_APP));
  rt.__setLoaderForTests('fr', 'marketing', fixture(FR_SITE));
});

test('first visit: French by default, loaded before the first render, <html lang/dir> set', async () => {
  await rt.initI18n('app');
  assert.equal(rt.getLanguage(), 'fr');
  assert.equal(rt.translate('Students'), 'Étudiants');
  assert.equal(htmlAttrs.get('lang'), 'fr');
  assert.equal(htmlAttrs.get('dir'), 'ltr');
});

test('switching changes the labels, updates <html lang>, persists, and never reloads the page', async () => {
  await rt.initI18n('app');
  const before = rt.getContentVersion();
  await rt.changeLanguage('en');
  assert.equal(rt.translate('Students'), 'Students');
  assert.equal(htmlAttrs.get('lang'), 'en');
  assert.equal(store.get('eduscola.lang'), 'en');
  assert.equal(rt.getContentVersion(), before + 1, 'translated components re-render exactly once');
  await rt.changeLanguage('fr');
  assert.equal(rt.translate('Students'), 'Étudiants');
  assert.equal(reloads, 0);
});

test('the preference survives a reload (re-init reads it) and the old site-only key is migrated once', async () => {
  await rt.initI18n('app');
  await rt.changeLanguage('en');
  rt.__resetForTests();
  rt.__setLoaderForTests('fr', 'common', fixture(FR_COMMON));
  await rt.initI18n('app');
  assert.equal(rt.getLanguage(), 'en');

  store.clear();
  store.set('eduscola.site.lang', 'en');
  assert.equal(config.readStoredLang(), 'en');
  assert.equal(store.get('eduscola.lang'), 'en');
  assert.equal(store.has('eduscola.site.lang'), false);
});

test('an unsupported language is refused and nothing changes', async () => {
  await rt.initI18n('app');
  await assert.rejects(rt.changeLanguage('de'), /unsupported language/);
  await assert.rejects(rt.changeLanguage(undefined), /unsupported language/);
  assert.equal(rt.getLanguage(), 'fr');
  assert.equal(store.get('eduscola.lang'), undefined);
});

test('the language flips only once its catalogues are loaded; a failed load keeps the current language', async () => {
  await rt.initI18n('app');
  await rt.changeLanguage('en');
  rt.__resetForTests();
  rt.__setLoaderForTests('fr', 'common', () => Promise.reject(new Error('offline')));
  await rt.initI18n('app'); // stored 'en' → nothing to load
  await assert.rejects(rt.changeLanguage('fr'), /offline/);
  assert.equal(rt.getLanguage(), 'en', 'still English, not half-French');
  assert.equal(rt.getPendingLanguage(), null);
  assert.match(rt.getLastError().message, /offline/);
  // The failed bundle is forgotten, so the next attempt retries.
  rt.__setLoaderForTests('fr', 'common', fixture(FR_COMMON));
  await rt.changeLanguage('fr');
  assert.equal(rt.translate('Students'), 'Étudiants');
  assert.equal(rt.getLastError(), null);
});

test('a start-up load failure starts the app in English instead of blocking it', async () => {
  rt.__setLoaderForTests('fr', 'common', () => Promise.reject(new Error('offline')));
  await rt.initI18n('app');
  assert.equal(rt.getLanguage(), 'en');
  assert.equal(htmlAttrs.get('lang'), 'en');
});

test('catalogues are fetched once per language and bundle, and re-used on every later switch', async () => {
  await rt.initI18n('app');
  await rt.requireBundles(rt.BUNDLES_FOR.app);
  const after = loads;
  await rt.changeLanguage('en');
  await rt.changeLanguage('fr');
  await rt.changeLanguage('en');
  await rt.changeLanguage('fr');
  assert.equal(loads, after);
});

test('rapid switching: the last request wins', async () => {
  await rt.initI18n('app');
  const a = rt.changeLanguage('en');
  const b = rt.changeLanguage('fr');
  await Promise.all([a, b]);
  assert.equal(rt.getLanguage(), 'fr');
});

test('placeholders, French plural rules (0 is singular) and contexts', async () => {
  await rt.initI18n('app');
  assert.equal(rt.translate('Showing {shown} of {total}', { shown: 20, total: 2041 }), '20 sur 2041 affichés');
  const forms = { one: '{count} student', other: '{count} students' };
  assert.equal(rt.plural(0, forms), '0 étudiant');
  assert.equal(rt.plural(2, forms), '2 étudiants');
  assert.equal(rt.translate('gender::Not specified'), 'Non renseigné');
  assert.equal(rt.translate('nationality::Not specified'), 'Non renseignée');
  await rt.changeLanguage('en');
  assert.equal(rt.plural(0, forms), '0 students');
  assert.equal(rt.plural(1, forms), '1 student');
  assert.equal(rt.translate('nationality::Not specified'), 'Not specified', 'the context is never shown');
  assert.equal(rt.translate('sessionType::Course'), 'Course', 'camelCase contexts too');
});

test('the site and the dashboard read their own wording for the same English', async () => {
  await rt.initI18n('site');
  await rt.requireBundles(rt.BUNDLES_FOR.app);
  assert.equal(rt.translate('Apply'), 'Candidater');
  rt.enterSurface('app');
  assert.equal(rt.translate('Apply'), 'Appliquer');
  assert.equal(rt.translate('Program'), 'Filière');
});

test('right-to-left: Arabic (when enabled) sets dir="rtl" on the site, and the dashboard never offers it', async () => {
  rt.__setLoaderForTests('ar', 'common', fixture({ Students: 'الطلاب' }));
  rt.__setLoaderForTests('ar', 'marketing', fixture({}));
  assert.deepEqual(config.languagesFor('site'), ['fr', 'en', 'ar']);
  assert.deepEqual(config.languagesFor('app'), ['fr', 'en']);
  await rt.initI18n('site');
  await rt.changeLanguage('ar');
  assert.equal(htmlAttrs.get('lang'), 'ar');
  assert.equal(htmlAttrs.get('dir'), 'rtl');
  assert.equal(rt.translate('Students'), 'الطلاب');
  // Into the dashboard: Arabic is not offered there → French, left-to-right, preference kept.
  rt.enterSurface('app');
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(rt.getLanguage(), 'fr');
  assert.equal(htmlAttrs.get('dir'), 'ltr');
  assert.equal(store.get('eduscola.lang'), 'ar', 'the visitor’s choice is not overwritten by the fallback');
  await assert.rejects(rt.changeLanguage('xx'));
});

test('a missing key renders its English text (context stripped), never a raw key', async () => {
  await rt.initI18n('app');
  assert.equal(rt.translate('ctx::Not in any catalogue'), 'Not in any catalogue');
});

test('locale-aware formatting follows the interface language', async () => {
  await rt.initI18n('app');
  assert.equal(rt.formatDate('2026-10-20'), '20 oct. 2026');
  assert.equal(rt.formatNumber(1234.5, { minimumFractionDigits: 3 }), '1 234,500');
  await rt.changeLanguage('en');
  assert.equal(rt.formatDate('2026-10-20'), '20 Oct 2026');
  assert.equal(rt.formatNumber(1234.5, { minimumFractionDigits: 3 }), '1,234.500');
  assert.equal(rt.formatDate('not a date'), '');
});

// ---- React: interface text changes, records do not -------------------------------------------

function StudentRow({ student }) {
  const { t, plural } = binding.useI18n();
  return h('div', null,
    h('h2', null, t('Students')),
    h('span', { className: 'name', translate: 'no' }, student.name),
    h('span', { className: 'course' }, student.course),
    h('em', null, plural(student.absences, { one: '{count} student', other: '{count} students' })),
    h('button', null, t('Add Student')),
  );
}

test('switching languages changes UI labels but renders records exactly as stored', async () => {
  await rt.initI18n('app');
  // Record values that also exist as catalogue keys must still never be translated.
  const student = Object.freeze({ name: 'Eya Ben Salah', course: 'Students', absences: 0 });
  const payload = JSON.stringify(student);

  const fr = renderToStaticMarkup(h(StudentRow, { student }));
  assert.match(fr, /<h2>Étudiants<\/h2>/);
  assert.match(fr, /Ajouter un étudiant/);
  assert.match(fr, /<span class="name" translate="no">Eya Ben Salah<\/span>/);
  assert.match(fr, /<span class="course">Students<\/span>/, 'a course named like a UI word stays as stored');

  await rt.changeLanguage('en');
  const en = renderToStaticMarkup(h(StudentRow, { student }));
  assert.match(en, /<h2>Students<\/h2>/);
  assert.match(en, /Eya Ben Salah/);
  assert.equal(JSON.stringify(student), payload, 'the record (what would be sent back to the API) is untouched');
});

test('rich(): links and emphasis inside one translated sentence', async () => {
  await rt.initI18n('app');
  function Terms() {
    const { rich } = binding.useI18n();
    return h('p', null, rich('Read the <terms>terms</terms> first.', { terms: (c) => h('a', { href: '/cgu' }, c) }));
  }
  assert.equal(renderToStaticMarkup(h(Terms)), '<p>Lisez d’abord les <a href="/cgu">conditions</a>.</p>');
});

test('the real catalogues: every bundle of every language loads and is a flat string map', async () => {
  rt.__resetForTests();
  for (const lang of ['fr', 'ar']) for (const b of ['common', 'app', 'marketing']) rt.__setLoaderForTests(lang, b, undefined);
  // Re-import the real loaders by re-bundling would be heavy; load the files directly instead.
  const real = await esbuild.build({
    stdin: {
      contents: `export { default as frCommon } from './fr/common'; export { default as frApp } from './fr/app';
                 export { default as frSite } from './fr/site'; export { default as arCommon } from './ar/common';
                 export { default as arMarketing } from './ar/marketing';`,
      resolveDir: join(WEB, 'i18n/locales'),
      loader: 'ts',
    },
    bundle: true, format: 'esm', platform: 'node', write: false, logLevel: 'error',
  });
  const mod = await import(`data:text/javascript;base64,${Buffer.from(real.outputFiles[0].text).toString('base64')}`);
  for (const [name, cat] of Object.entries(mod)) {
    assert.ok(Object.keys(cat).length > 0 || name === 'arCommon', `${name} is not empty`);
    for (const [k, v] of Object.entries(cat)) {
      assert.equal(typeof v, 'string', `${name}: '${k}' is a string`);
      assert.ok(v.trim().length > 0, `${name}: '${k}' is not blank`);
    }
  }
});
