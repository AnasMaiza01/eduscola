#!/usr/bin/env node
/* eslint-disable no-console */
/**
 * Service-worker check, in a real (headless) Chromium, against the PRODUCTION
 * build of apps/web:   (cd apps/web && npm run build) && npm run test:pwa:browser
 *
 * Registration and scope, what ends up in Cache Storage (static files only — no
 * HTML document but the offline page, nothing under /api), the offline page and
 * the automatic return when the network is back, and the update flow: a new
 * worker WAITS, takes over only when told, and deletes the previous cache.
 *
 * Not part of the Playwright suite (no database, no backend, ~20 s). It serves
 * dist/ itself the way nginx does (the file if it exists, else index.html) —
 * a static server that rewrites /offline.html would test something else.
 * SIMULATED: this is desktop Chromium. It says nothing about Safari, iOS or a
 * real phone, and it does not exercise push delivery (see docs/pwa.md).
 */
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { readFileSync, writeFileSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { dirname, extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIST = join(REPO, 'apps/web/dist');
const PORT = Number(process.env.PWA_CHECK_PORT ?? 4199);
const T = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.woff2': 'font/woff2', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };
const server = createServer(async (req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname));
  let file = join(DIST, path);
  try { if (!(await stat(file)).isFile()) throw 0; } catch { file = path.startsWith('/api/') ? null : join(DIST, 'index.html'); }
  if (!file) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'Content-Type': T[extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-cache' }).end(await readFile(file));
});
await new Promise((r) => server.listen(PORT, '127.0.0.1', r));

const require = createRequire(join(REPO, 'package.json'));
const { chromium } = require('playwright');
const B = `http://localhost:${PORT}`;

const out = [];
const check = (n, ok, extra = '') => { out.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${extra ? '  — ' + extra : ''}`); };
const browser = await chromium.launch();
const ctx = await browser.newContext({ serviceWorkers: 'allow' });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
await page.goto(`${B}/login`, { waitUntil: 'load' });
const active = await page.evaluate(async () => { const r = await navigator.serviceWorker.ready; return { scope: r.scope, state: r.active?.state, url: r.active?.scriptURL }; });
check('service worker registers with scope /', active.scope === `${B}/` && active.url === `${B}/sw.js`, JSON.stringify(active));
await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 15000 }).catch(() => {});
check('worker controls the page without reloading it (first install)', await page.evaluate(() => !!navigator.serviceWorker.controller));
await page.reload({ waitUntil: 'networkidle' });
const cached = await page.evaluate(async () => { const o = {}; for (const k of await caches.keys()) o[k] = (await (await caches.open(k)).keys()).map((r) => new URL(r.url).pathname); return o; });
const names = Object.keys(cached); const all = Object.values(cached).flat();
check('exactly one versioned cache', names.length === 1 && /^eduscola-static-[0-9a-f]{12}$/.test(names[0]), names.join(','));
check('offline page is precached', all.includes('/offline.html'));
check('hashed bundles are cached', all.some((p) => p.startsWith('/assets/') && p.endsWith('.js')), `${all.length} entries`);
check('no HTML document other than the offline page, nothing under /api', all.every((p) => p === '/offline.html' || (!p.endsWith('.html') && p !== '/' && !p.startsWith('/api/') && !p.startsWith('/login'))));
check('Cache Storage holds only static paths', all.every((p) => p === '/offline.html' || p === '/offline.js' || /^\/(assets|fonts|brand|pwa)\//.test(p)), [...new Set(all.map((p) => p.split('/')[1]))].join(','));
check('no permission prompt was requested on load', await page.evaluate(() => Notification.permission) !== 'granted');
// offline
await ctx.setOffline(true);
const resp = await page.goto(`${B}/dashboard`, { waitUntil: 'load' }).catch((e) => ({ err: String(e) }));
const title = await page.title().catch(() => '');
check('offline navigation shows the offline page, not a browser error', title === 'Hors ligne', resp?.err ?? title);
check('offline page says so and offers a retry', await page.locator('h1').innerText() === 'Vous êtes hors ligne' && await page.locator('#retry').isVisible());
await ctx.setOffline(false);
await page.waitForFunction(() => document.title !== 'Hors ligne', null, { timeout: 15000 }).catch(() => {});
check('back online → the page reloads into the real app by itself', (await page.title()) !== 'Hors ligne', await page.title());
// update flow: a byte-different worker = a new deploy
const sw = readFileSync(`${DIST}/sw.js`, 'utf8');
const old = /const BUILD = '([0-9a-f]+)'/.exec(sw)[1];
writeFileSync(`${DIST}/sw.js`, sw.replace(old, 'aaaaaaaaaaaa'));
try {
  await page.goto(`${B}/login`, { waitUntil: 'load' });
  await page.evaluate(async () => { await (await navigator.serviceWorker.getRegistration('/')).update(); });
  await page.waitForFunction(async () => !!(await navigator.serviceWorker.getRegistration('/'))?.waiting, null, { timeout: 15000 }).catch(() => {});
  const st = await page.evaluate(async () => { const r = await navigator.serviceWorker.getRegistration('/'); return { waiting: !!r.waiting, keys: await caches.keys() }; });
  check('a new version installs and WAITS (old worker keeps serving)', st.waiting && st.keys.includes(`eduscola-static-${old}`), JSON.stringify(st));
  const nav = page.waitForNavigation({ timeout: 15000 }).catch(() => null);
  await page.evaluate(async () => { const r = await navigator.serviceWorker.getRegistration('/'); r.waiting.postMessage({ type: 'SKIP_WAITING' }); });
  await page.waitForFunction(async () => { const k = await caches.keys(); return k.length === 1 && k[0] === 'eduscola-static-aaaaaaaaaaaa'; }, null, { timeout: 15000 }).catch(() => {});
  await nav;
  check('after the user accepts: new worker active, previous cache deleted', JSON.stringify(await page.evaluate(() => caches.keys())) === '["eduscola-static-aaaaaaaaaaaa"]', JSON.stringify(await page.evaluate(() => caches.keys())));
} finally { writeFileSync(`${DIST}/sw.js`, sw); }
check('no page errors', errors.length === 0, errors.slice(0, 2).join(' | '));
await browser.close();
server.close();
console.log(out.every(Boolean) ? '\n✅ SERVICE WORKER VERIFIED (headless Chromium)' : '\n❌ SOME CHECKS FAILED');
process.exit(out.every(Boolean) ? 0 : 1);
