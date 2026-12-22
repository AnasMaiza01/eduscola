#!/usr/bin/env node
/**
 * prerender.mjs — write real HTML for every public route (cahier des charges
 * §15: «contenus indexables», «un seul titre principal H1», «une hiérarchie H2
 * et H3», «des textes alternatifs pour les images»).
 *
 *   node scripts/prerender.mjs apps/web/dist
 *
 * THE PROBLEM THIS SOLVES
 * -----------------------
 * The site is a client-rendered SPA. Every route returns the same empty shell,
 * so the HTML a crawler receives contains ZERO `<h1>`, zero headings, zero
 * copy — which makes most of §15 unverifiable and, for any crawler that does not
 * execute JavaScript, unmeetable. The audit measured exactly that: 0 `<h1>` in
 * the delivered homepage.
 *
 * WHY A BROWSER RATHER THAN A FRAMEWORK
 * -------------------------------------
 * The obvious answer is a framework with SSR (Next, vite-plugin-ssr,
 * vite-react-ssg). All of them require the app to be renderable on the server,
 * and this one is not: `BrandingProvider` resolves a tenant from
 * `window.location`, the theme engine writes CSS variables onto `document`,
 * `getTenantCode()` parses the host, and the i18n layer walks the DOM. Making
 * that server-safe is a rewrite of the application shell, with a real risk of
 * breaking per-tenant sign-in branding — a live feature — to improve crawling of
 * eight marketing pages.
 *
 * Rendering in a real browser at BUILD time gets the same result with none of
 * that risk: the app runs exactly as it does for a user, and the settled DOM is
 * captured. The cost is a slower build and the tradeoff below.
 *
 * HYDRATION (2026-11-30)
 * ----------------------
 * Until now React did not hydrate this markup: `createRoot().render()` discarded
 * and rebuilt it. Measured on the home page (mobile, 4x CPU): one ~900 ms task of
 * DOM building, then ~300 ms laying the identical page out again. main.tsx now
 * HYDRATES a prerendered page, but only when the visitor's first render is the
 * captured one — the same route, the same language, the apex (see
 * `data-prerendered` below and `canHydrate` in main.tsx); every other case
 * (an English visitor, a school's host serving this file for "/", an nginx
 * fallback to the home page for another path) still uses createRoot, as before.
 * If a page ever does differ, React 18 throws the markup away and client-renders
 * — the previous behaviour, not a broken page.
 *
 * Three things make the capture hydratable, done in the live page before it is
 * serialised (capture() below):
 *  - an empty comment between adjacent text nodes. React renders `{a} {b}` as
 *    separate text nodes; serialised, they become one, and hydration would see a
 *    mismatch. This is what React's own server renderer does (`<!-- -->`).
 *  - `[data-prerender-omit]` elements are removed: per-visitor UI (the cookie
 *    banner) that the first client render does not contain.
 *  - React's Suspense markers (`<!--$-->` … `<!--/$-->`) around each
 *    `[data-suspense-root]` element: hydration looks for them where a <Suspense>
 *    boundary is, and a browser capture has no way to know where that is.
 *  - #root is stamped with the route and language it was rendered for.
 *

 * WHAT IS DELIBERATELY NOT PRERENDERED: anything under /dashboard (authenticated),
 * /login, /register, /acceder, /forgot-password, /reset-password (utility pages
 * that must not be indexed anyway — they are `Disallow`ed in robots.txt), and
 * the per-tenant subdomains, whose content is a tenant's own.
 */
import { execFile, execFileSync } from 'child_process';
import { promisify } from 'util';
import { createServer } from 'http';
import { existsSync, mkdirSync, readFileSync, writeFileSync, rmSync, statSync } from 'fs';
import { join, extname, dirname, isAbsolute } from 'path';
import { chromium } from '@playwright/test';

const execFileAsync = promisify(execFile);

const DIST = process.argv[2] ?? 'apps/web/dist';
const PORT = Number(process.env.PRERENDER_PORT ?? 4170);
const CHROMIUM = process.env.E2E_CHROMIUM ?? 'chromium-browser';

/** Playwright needs an absolute executable path; resolve a bare name through PATH. */
function chromiumPath() {
  if (isAbsolute(CHROMIUM)) return CHROMIUM;
  return execFileSync('which', [CHROMIUM], { encoding: 'utf8' }).trim();
}
/**
 * The origin the prerendered pages are published under. The app computes
 * canonical/hreflang/og:url from `window.location.origin` — which, inside the
 * prerender browser, is http://localhost:<PORT>. Left as-is, the SHIPPED static
 * HTML declares `<link rel="canonical" href="http://localhost:4170/">` to every
 * crawler, which tells Google the page's canonical home is somewhere else
 * entirely — the homepage never indexes properly and no favicon appears in
 * search results. (This exact bug shipped; see sanitize() below.)
 */
const PUBLIC_ORIGIN = (process.env.PRERENDER_PUBLIC_ORIGIN ?? 'https://www.eduscola.net').replace(/\/$/, '');

/**
 * The public routes worth having in the index. Order is the §6 menu order.
 * Dynamic detail pages (/programs/:code, /blog/:slug) are absent on purpose:
 * their content is per-tenant and only exists at runtime.
 */
const ROUTES = [
  '/',
  '/solution',
  '/modules',
  '/intelligence-qualite-competences',
  '/migration',
  '/partenaires',
  '/offres',
  '/ressources',
  '/a-propos',
  '/contact',
  '/demo',
  '/explorer',
  '/mentions-legales',
  '/confidentialite',
  '/conditions-generales',
  '/politique-cookies',
  '/programs',
  '/blog',
];

const MIME = {
  '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.webp': 'image/webp', '.woff2': 'font/woff2', '.txt': 'text/plain', '.xml': 'text/xml', '.map': 'application/json',
};

function serve(distDir) {
  const indexHtml = readFileSync(join(distDir, 'index.html'), 'utf8');
  return createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    // The prerender browser must NOT reach a live API: a build that depends on
    // a running gateway is a build that fails at the worst time, and baking
    // fetched data into static HTML would ship stale content. Pages already
    // handle an unreachable API by rendering their static copy.
    if (url.pathname.startsWith('/api/')) {
      res.writeHead(503, { 'Content-Type': 'application/json' });
      res.end('{"message":"offline during prerender"}');
      return;
    }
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
 * The same Chromium as before (E2E_CHROMIUM, else the system one), driven over
 * Playwright instead of `--dump-dom` so the page can be prepared for hydration
 * before it is serialised. A persistent profile under the repo, not /tmp: the
 * snap build cannot write /tmp.
 */
function openBrowser(profileDir) {
  return chromium.launchPersistentContext(profileDir, {
    executablePath: chromiumPath(),
    headless: true,
    args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage'],
    viewport: { width: 1280, height: 900 },
  });
}

async function renderDom(browser, url, route) {
  const page = await browser.newPage();
  // Every module the page loaded before it settled. Vite's preload helper already
  // leaves a modulepreload for the page chunk and its imports in the captured
  // <head>; what it cannot know about are the modules fetched by a dynamic import
  // started from JS — the language catalogues (i18n/runtime.ts), which main.tsx
  // awaits before rendering. Without a preload they are requested only after the
  // ~110 kB entry module has downloaded and run.
  const modules = new Set();
  page.on('request', (req) => {
    const u = new URL(req.url());
    if (req.resourceType() === 'script' && u.pathname.startsWith('/assets/') && u.pathname.endsWith('.js')) modules.add(u.pathname);
  });
  try {
    await page.goto(url, { waitUntil: 'networkidle', timeout: 120_000 });
    await page.waitForSelector('#root h1', { timeout: 60_000 });
    // Let effects that run after the first paint settle (the API is offline, so
    // pages fall back to their static copy straight away).
    await page.waitForTimeout(1500);
    await page.evaluate((route) => {
      const root = document.getElementById('root');
      if (!root) return;
      for (const el of root.querySelectorAll('[data-prerender-omit]')) el.remove();
      // A <Suspense> boundary's content must sit between React's markers, as its
      // server renderer writes them; each boundary on a public page wraps its
      // content in one [data-suspense-root] element (App.tsx).
      for (const el of root.querySelectorAll('[data-suspense-root]')) {
        el.before(document.createComment('$'));
        el.after(document.createComment('/$'));
      }
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      const texts = [];
      while (walker.nextNode()) texts.push(walker.currentNode);
      for (const text of texts) {
        if (text.previousSibling?.nodeType === Node.TEXT_NODE) text.parentNode.insertBefore(document.createComment(''), text);
      }
      root.setAttribute('data-prerendered', route);
      root.setAttribute('data-prerendered-lang', document.documentElement.lang);
    }, route);
    await page.evaluate((modules) => {
      const known = new Set(
        [...document.querySelectorAll('link[rel="modulepreload"], script[type="module"][src]')].map((el) => new URL(el.href || el.src).pathname),
      );
      for (const href of modules) {
        if (known.has(href)) continue;
        const link = document.createElement('link');
        link.rel = 'modulepreload';
        link.crossOrigin = '';
        link.href = href;
        document.head.appendChild(link);
      }
    }, [...modules]);
    return await page.content();
  } finally {
    await page.close();
  }
}

/**
 * Clean the dumped DOM before shipping it. `--dump-dom` serialises the page
 * AFTER scripts ran, so the capture carries runtime artifacts that are wrong
 * (or actively harmful) as static crawler-facing HTML:
 *
 *  1. Absolute URLs minted from the prerender browser's own origin
 *     (http://localhost:4170) in canonical/hreflang/og:url — rewritten to the
 *     published origin.
 *  2. href-less `<link rel="icon">` / `<link rel="stylesheet">` husks left by
 *     head-mutating scripts — dropped.
 *  3. No font preload: the self-hosted faces (index.css) are only discovered once
 *     the stylesheet is parsed AND the text is laid out. The H1's face (Poppins
 *     600 latin, 8 kB) is preloaded here, AFTER the stylesheet link — on
 *     prerendered pages only, never in app.html. Measured (mobile, slow 4G, 4x
 *     CPU, 2026-11-27): also preloading Inter (48 kB), or putting either preload
 *     before the stylesheet, took bandwidth from the render-blocking CSS and
 *     cost ~0.3 s of first paint; Inter stays font-display: swap behind a
 *     metric-matched fallback, so its later arrival does not shift the layout.
 *  4. No clean `<link rel="icon">`: Google's favicon crawler reads the raw
 *     HTML without executing JS, and index.html deliberately ships no static
 *     icon link (the anti-FOUC script owns the tab, so tenant subdomains never
 *     flash the EduScola icon). Prerendered pages only ever serve the APEX
 *     marketing site, which is always EduScola-branded — so a static icon link
 *     is injected here, where it can't affect a tenant.
 */
/** See item 3 above. `crossorigin` is required: fonts are fetched in CORS mode even same-origin, and a preload without it is downloaded twice. */
const FONT_PRELOAD = '<link rel="preload" href="/fonts/poppins-600-latin.woff2" as="font" type="font/woff2" crossorigin>';

function sanitize(html) {
  // Attribute-less <script> blocks (the anti-FOUC tab bootstrap) must survive
  // BYTE-IDENTICAL: the production CSP allows exactly that script's sha256, and
  // its comment happens to contain the literal text `<link rel="icon">` — a
  // naive global regex rewrites the comment, changes the hash, and the browser
  // then silently refuses the script. Split them out, sanitize everything else.
  // (`<script type="application/ld+json">` has attributes, so JSON-LD stays in
  // the sanitized parts — its URLs DO need the origin rewrite.)
  return html
    .split(/(<script>[\s\S]*?<\/script>)/)
    .map((part, i) => {
      if (i % 2 === 1) return part;
      return part
        .replaceAll(`http://localhost:${PORT}`, PUBLIC_ORIGIN)
        // href-less link husks left behind by head-mutating scripts.
        .replace(/<link\s+rel="(?:icon|stylesheet)">/g, '')
        // Normalise the icon: drop every runtime-created rel="icon" link, then
        // declare exactly one static one right after <meta charset>.
        .replace(/<link\s+rel="icon"[^>]*>/g, '')
        .replace(/(<meta charset="[^"]*">)/, '$1<link rel="icon" href="/favicon.ico" sizes="16x16 32x32 48x48"><link rel="icon" type="image/png" sizes="32x32" href="/favicon-32x32.png">')
        .replace(/(<link rel="stylesheet"[^>]*href="\/assets\/[^"]+\.css">)/, `$1${FONT_PRELOAD}`);
    })
    .join('')
    .replace(/<meta\b[^>]*>/g, dropShadowedMeta());
}

/**
 * index.html carries site-wide defaults (description, og:*, twitter:*) for the
 * routes that are NOT prerendered; on a prerendered page react-helmet adds the
 * page's own beside them, and a crawler that takes the first of two descriptions
 * takes the generic one. Keep the page's (marked data-rh by helmet) and drop the
 * default it shadows. Returns a replacer; the first pass over the tags collects
 * the helmet keys, so it is built per document.
 */
function dropShadowedMeta() {
  const key = (tag) => tag.match(/\b(?:name|property)="([^"]+)"/)?.[1];
  let owned = null;
  return (tag, _offset, html) => {
    owned ??= new Set((html.match(/<meta\b[^>]*\bdata-rh="true"[^>]*>/g) ?? []).map(key).filter(Boolean));
    return !/\bdata-rh="true"/.test(tag) && owned.has(key(tag)) ? '' : tag;
  };
}

/**
 * Sanity-check a rendered page before writing it. A prerender that silently
 * emits an error page or an empty shell is worse than no prerender: it looks
 * like it worked, and the missing content is only discovered in a search
 * console weeks later.
 */
function validate(route, html) {
  const problems = [];
  const h1s = html.match(/<h1[\s>]/g) ?? [];
  if (h1s.length === 0) problems.push('no <h1>');
  // §15 asks for a single main heading per page.
  if (h1s.length > 1) problems.push(`${h1s.length} <h1> elements`);
  if (!/<title>[^<]{3,}<\/title>/.test(html)) problems.push('no <title>');
  if (!/<meta name="description"/.test(html)) problems.push('no meta description');
  if (html.length < 5000) problems.push(`suspiciously small (${html.length} bytes)`);
  // Images must carry alt text (§15). Report, do not fail — a decorative image
  // with alt="" is legitimate and indistinguishable from a missing attribute
  // only by intent.
  const imgs = html.match(/<img\b[^>]*>/g) ?? [];
  const missingAlt = imgs.filter((t) => !/\balt=/.test(t)).length;
  if (missingAlt > 0) problems.push(`${missingAlt} <img> without alt`);
  return problems;
}

/**
 * Where each sitemap URL's content comes from, so <lastmod> is the date its page
 * last really changed (the last commit touching those files) instead of a date
 * typed by hand and forgotten — a lastmod that never moves teaches a crawler to
 * ignore it. The French catalogue is shared by every page and deliberately NOT
 * counted: a typo fix on one page would otherwise "modify" all of them.
 */
const PAGE_SOURCES = {
  '/': ['apps/web/src/pages/LandingPage.tsx', 'apps/web/src/pages/landing'],
  '/solution': ['apps/web/src/pages/public/SolutionPage.tsx'],
  '/modules': ['apps/web/src/pages/public/ModulesMarketingPage.tsx', 'apps/web/src/marketing/modules.ts'],
  '/intelligence-qualite-competences': ['apps/web/src/pages/public/IntelligencePage.tsx'],
  '/migration': ['apps/web/src/pages/public/MigrationPage.tsx'],
  '/partenaires': ['apps/web/src/pages/public/PartnersPage.tsx'],
  '/offres': ['apps/web/src/pages/public/OffersPage.tsx'],
  '/ressources': ['apps/web/src/pages/public/ResourcesPage.tsx'],
  '/a-propos': ['apps/web/src/pages/public/AboutPage.tsx'],
  '/contact': ['apps/web/src/pages/public/ContactPage.tsx'],
  '/demo': ['apps/web/src/pages/public/DemoPage.tsx'],
  '/explorer': ['apps/web/src/pages/public/ExplorePage.tsx'],
  '/mentions-legales': ['apps/web/src/pages/public/LegalNoticePage.tsx'],
  '/confidentialite': ['apps/web/src/pages/public/PrivacyPolicyPage.tsx'],
  '/conditions-generales': ['apps/web/src/pages/public/TermsPage.tsx'],
  '/politique-cookies': ['apps/web/src/pages/public/CookiePolicyPage.tsx'],
  '/programs': ['apps/web/src/pages/public/ProgramsPublicPage.tsx'],
  '/blog': ['apps/web/src/pages/public/BlogListPage.tsx'],
};

async function refreshSitemapDates(distDir) {
  const file = join(distDir, 'sitemap.xml');
  if (!existsSync(file)) return;
  let xml = readFileSync(file, 'utf8');
  let updated = 0;
  for (const [route, sources] of Object.entries(PAGE_SOURCES)) {
    let date = '';
    try {
      ({ stdout: date } = await execFileAsync('git', ['log', '-1', '--format=%cs', '--', ...sources], { encoding: 'utf8' }));
    } catch {
      return; // no git (a tarball build): keep the dates the file ships with
    }
    date = date.trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    const loc = `<loc>${PUBLIC_ORIGIN}${route}</loc>`;
    const at = xml.indexOf(loc);
    if (at < 0) continue;
    const end = xml.indexOf('</url>', at);
    const block = xml.slice(at, end).replace(/<lastmod>[^<]*<\/lastmod>/, `<lastmod>${date}</lastmod>`);
    xml = xml.slice(0, at) + block + xml.slice(end);
    updated++;
  }
  writeFileSync(file, xml, 'utf8');
  console.log(`   sitemap.xml: <lastmod> refreshed from git for ${updated} URL(s)`);
}

async function main() {
  const distDir = join(process.cwd(), DIST);
  if (!existsSync(join(distDir, 'index.html'))) {
    console.error(`prerender: ${distDir}/index.html not found — build the SPA first`);
    process.exit(1);
  }

  const server = serve(distDir);
  await new Promise((r) => server.listen(PORT, r));
  const profileDir = process.env.PRERENDER_PROFILE_DIR ?? join(process.cwd(), 'apps/web/dist-e2e/chromium-profile-prerender');
  rmSync(profileDir, { recursive: true, force: true });
  mkdirSync(profileDir, { recursive: true });

  let failures = 0;
  const browser = await openBrowser(profileDir);
  try {
    for (const route of ROUTES) {
      // French at the clean URL (the default language, §12), then English, which
      // the site addresses as `?lang=en` (localizedPath, hreflang, sitemap). The
      // English copy is written beside the French as index.en.html; nginx serves
      // it for `?lang=en` once the vhost maps the query to it (DEPLOYMENT.md,
      // "Prerendered English pages"). Until then a `?lang=en` request still gets
      // the French file, and the app renders English over it as before.
      for (const lang of ['fr', 'en']) {
        const label = lang === 'fr' ? route : `${route}?lang=en`;
        let html;
        try {
          html = await renderDom(browser, `http://localhost:${PORT}${lang === 'fr' ? route : label}`, route);
        } catch (e) {
          console.error(`   ✗ ${label}: render failed — ${e.message.slice(0, 120)}`);
          failures++;
          continue;
        }
        html = sanitize(html);
        const problems = validate(route, html);
        if (lang === 'en' && !/<html[^>]*\blang="en"/.test(html)) problems.push('not rendered in English');
        // `/` overwrites index.html; every other route gets <route>/index.html so
        // nginx `try_files $uri $uri/index.html /index.html` picks it up with no
        // rewrite rules and no change to the SPA fallback.
        const file = lang === 'fr' ? 'index.html' : 'index.en.html';
        const out = route === '/' ? join(distDir, file) : join(distDir, route, file);
        mkdirSync(dirname(out), { recursive: true });
        writeFileSync(out, html, 'utf8');
        const size = (html.length / 1024).toFixed(0);
        if (problems.length) {
          console.log(`   ! ${label.padEnd(44)} ${size.padStart(4)} kB  — ${problems.join(', ')}`);
          failures++;
        } else {
          console.log(`   ✓ ${label.padEnd(44)} ${size.padStart(4)} kB`);
        }
      }
    }
  } finally {
    await browser.close();
    server.close();
  }

  console.log(`\n   ${ROUTES.length} route(s) prerendered in French and English, ${failures} with problems`);
  await refreshSitemapDates(distDir);
  // Problems are reported but do NOT fail the build: a marketing page that
  // prerenders imperfectly must not block a deploy that also carries a security
  // fix. deploy.sh surfaces the count.
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
