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
 * THE TRADEOFF, STATED PLAINLY
 * ----------------------------
 * React does not HYDRATE this markup — `createRoot().render()` discards and
 * re-renders the container. So a visitor briefly sees the prerendered HTML and
 * then the identical client render replaces it. That is invisible in practice
 * (same markup, same styles, no layout shift) and it is not the same thing as
 * true SSR: this buys indexability and first paint, not a reduced JS payload.
 * Using `hydrateRoot` instead would risk mismatch warnings and subtle bugs
 * wherever the runtime output depends on host, locale or stored branding — which
 * is most of the shell. Indexability was the requirement; correctness of the
 * running app was not negotiable.
 *
 * WHAT IS DELIBERATELY NOT PRERENDERED: anything under /dashboard (authenticated),
 * /login, /register, /acceder, /forgot-password, /reset-password (utility pages
 * that must not be indexed anyway — they are `Disallow`ed in robots.txt), and
 * the per-tenant subdomains, whose content is a tenant's own.
 */
import { execFile } from 'child_process';
import { promisify } from 'util';
import { createServer } from 'http';
import { existsSync, mkdirSync, readFileSync, writeFileSync, rmSync, statSync } from 'fs';
import { join, extname, dirname } from 'path';

const execFileAsync = promisify(execFile);

const DIST = process.argv[2] ?? 'apps/web/dist';
const PORT = Number(process.env.PRERENDER_PORT ?? 4170);
const CHROMIUM = process.env.E2E_CHROMIUM ?? 'chromium-browser';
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

async function renderDom(url, profileDir) {
  const { stdout } = await execFileAsync(
    CHROMIUM,
    [
      '--headless', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage',
      `--user-data-dir=${profileDir}`,
      '--virtual-time-budget=20000',
      '--dump-dom',
      url,
    ],
    { encoding: 'utf8', timeout: 120_000, maxBuffer: 64 * 1024 * 1024 },
  );
  return stdout;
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
 *  3. The `data-font-css` preload, which main.tsx flips to rel="stylesheet" at
 *     runtime and the dump then freezes as a RENDER-BLOCKING Google Fonts
 *     stylesheet — flipped back to the non-blocking preload (main.tsx re-flips
 *     it in every real visit).
 *  4. No clean `<link rel="icon">`: Google's favicon crawler reads the raw
 *     HTML without executing JS, and index.html deliberately ships no static
 *     icon link (the anti-FOUC script owns the tab, so tenant subdomains never
 *     flash the EduScola icon). Prerendered pages only ever serve the APEX
 *     marketing site, which is always EduScola-branded — so a static icon link
 *     is injected here, where it can't affect a tenant.
 */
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
        .replace(/<link rel="stylesheet"(?<attrs>[^>]*\bdata-font-css\b[^>]*)>/, '<link rel="preload"$<attrs>>')
        // Normalise the icon: drop every runtime-created rel="icon" link, then
        // declare exactly one static one right after <meta charset>.
        .replace(/<link\s+rel="icon"[^>]*>/g, '')
        .replace(/(<meta charset="[^"]*">)/, '$1<link rel="icon" href="/favicon.ico" sizes="16x16 32x32 48x48"><link rel="icon" type="image/png" sizes="32x32" href="/favicon-32x32.png">');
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

async function main() {
  const distDir = join(process.cwd(), DIST);
  if (!existsSync(join(distDir, 'index.html'))) {
    console.error(`prerender: ${distDir}/index.html not found — build the SPA first`);
    process.exit(1);
  }

  const server = serve(distDir);
  await new Promise((r) => server.listen(PORT, r));
  const profileDir = join(process.cwd(), 'apps/web/dist-e2e/chromium-profile-prerender');
  rmSync(profileDir, { recursive: true, force: true });
  mkdirSync(profileDir, { recursive: true });

  let failures = 0;
  try {
    for (const route of ROUTES) {
      let html;
      try {
        html = await renderDom(`http://localhost:${PORT}${route}`, profileDir);
      } catch (e) {
        console.error(`   ✗ ${route}: render failed — ${e.message.slice(0, 120)}`);
        failures++;
        continue;
      }
      html = sanitize(html);
      const problems = validate(route, html);
      // `/` overwrites index.html; every other route gets <route>/index.html so
      // nginx `try_files $uri $uri/index.html /index.html` picks it up with no
      // rewrite rules and no change to the SPA fallback.
      const out = route === '/' ? join(distDir, 'index.html') : join(distDir, route, 'index.html');
      mkdirSync(dirname(out), { recursive: true });
      writeFileSync(out, html, 'utf8');
      const size = (html.length / 1024).toFixed(0);
      if (problems.length) {
        console.log(`   ! ${route.padEnd(36)} ${size.padStart(4)} kB  — ${problems.join(', ')}`);
        failures++;
      } else {
        console.log(`   ✓ ${route.padEnd(36)} ${size.padStart(4)} kB`);
      }
    }
  } finally {
    server.close();
  }

  console.log(`\n   ${ROUTES.length} route(s) prerendered, ${failures} with problems`);
  // Problems are reported but do NOT fail the build: a marketing page that
  // prerenders imperfectly must not block a deploy that also carries a security
  // fix. deploy.sh surfaces the count.
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
