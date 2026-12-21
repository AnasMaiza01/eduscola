/**
 * Wording of the notifications in the web app (apps/web/src/utils/notificationText.ts), against the
 * kinds the server really sends (plugins/notifications/src/student-notices.ts): a kind the plugin
 * gains without a wording here would show English to a French reader. Run by `npm run test:i18n`.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const esbuild = createRequire(import.meta.url)('esbuild');
const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const WEB = join(REPO, 'apps/web/src');
globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
globalThis.document = { documentElement: { setAttribute: () => {}, getAttribute: () => null } };
globalThis.window = { location: { search: '' } };

const cacheDir = join(REPO, 'node_modules/.cache');
mkdirSync(cacheDir, { recursive: true });
const out = mkdtempSync(join(cacheDir, 'notification-text-'));
after(() => rmSync(out, { recursive: true, force: true }));
const entry = join(out, 'entry.ts');
writeFileSync(entry, `export * as rt from ${JSON.stringify(join(WEB, 'i18n/runtime.ts'))};
  export { notificationText } from ${JSON.stringify(join(WEB, 'utils/notificationText.ts'))};
  export { noticeText } from ${JSON.stringify(join(REPO, 'plugins/notifications/src/notice-text.ts'))};`);
await esbuild.build({ entryPoints: [entry], bundle: true, format: 'esm', platform: 'node', outfile: join(out, 'b.mjs'), define: { 'import.meta.env': '{"DEV":false}' }, logLevel: 'error' });
const { rt, notificationText, noticeText } = await import(pathToFileURL(join(out, 'b.mjs')).href);

const i18n = (lang) => ({
  t: (k, p) => rt.translate(k, p, lang), plural: (n, f, p) => rt.plural(n, f, p, lang),
  formatDate: (v, o) => rt.formatDate(v, o, lang), formatCurrency: (v, c) => rt.formatCurrency(v, c, lang),
});
await rt.initI18n('app');
await rt.changeLanguage('fr');

const facts = {
  name: 'NAME', subject: 'SUBJECT', course: 'COURSE', date: '2026-10-01', endDate: '2026-10-09', start: '09:00', end: '11:00', room: 'R1', seat: 4, group: 2,
  weekday: 2, amount: 120, number: 'FAC-1', hospital: 'CHU', department: 'CARDIO', reply: 'REPLY', reason: 'WHY', status: 'resolved', count: 1,
};
const actions = { 'clinical.placement': ['assigned', 'accepted', 'refused', 'cancelled', 'dates'], 'scholarship.changed': ['granted', 'updated', 'removed'], 'calendar.changed': ['added', 'moved', 'removed'] };
const statuses = { 'complaint.answered': ['open', 'in_progress', 'resolved'], 'request.answered': ['pending', 'approved', 'rejected'] };
const source = readFileSync(join(REPO, 'plugins/notifications/src/student-notices.ts'), 'utf8');
const kinds = [...new Set([...source.matchAll(/(?:kind: |due\()'([a-z-]+\.[a-z-]+)'/g)].map((m) => m[1]))];

test('the server sends the kinds this test knows how to find', () => assert.ok(kinds.length >= 24, String(kinds)));

for (const kind of kinds) {
  test(`${kind}: worded in both languages, for each case`, () => {
    const cases = (actions[kind] ?? [null]).flatMap((action) => (statuses[kind] ?? [null]).flatMap((status) => [1, 3].map((count) => ({ ...facts, count, ...(action ? { action } : {}), ...(status ? { status } : {}) }))));
    for (const data of cases) {
      const stored = noticeText(kind, data);
      assert.notEqual(stored.title, kind, 'no English text on the server');
      const n = { kind, title: 'STORED', message: 'STORED', data };
      const [en, fr] = [notificationText(n, i18n('en')), notificationText(n, i18n('fr'))];
      for (const text of [en.title, en.message, fr.title, fr.message, stored.title, stored.message]) assert.doesNotMatch(text, /STORED|undefined|null|NaN|\{\w+\}|::/);
      assert.notEqual(fr.title, en.title, `"${en.title}" is not translated`);
      assert.ok(fr.title && en.title);
    }
  });
}

test('a notice without facts, or of an unknown kind, shows its stored text', () => {
  const n = { kind: 'announcement', title: 'Hello', message: 'World', data: null };
  assert.deepEqual(notificationText(n, i18n('fr')), { title: 'Hello', message: 'World' });
  assert.deepEqual(notificationText({ ...n, kind: 'later.kind', data: { a: 1 } }, i18n('fr')), { title: 'Hello', message: 'World' });
});

test('French reads as intended', () => {
  const say = (kind, data) => notificationText({ kind, title: '', message: '', data }, i18n('fr'));
  assert.equal(say('exam.cancelled', facts).title, 'Examen annulé : NAME');
  assert.match(say('exam.changed', facts).message, /^Il a maintenant lieu le .*2026, de 09:00 à 11:00\. Salle : R1\.$/);
  assert.match(say('session.changed', { ...facts, count: 1 }).message, /Mardi, de 09:00 à 11:00/);
  assert.equal(say('session.changed', { ...facts, count: 3 }).message, '3 changements. Consultez votre emploi du temps.');
});
