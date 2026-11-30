import 'reflect-metadata';
import { execSync } from 'child_process';
import { existsSync, readdirSync, readFileSync, rmSync } from 'fs';
import { join } from 'path';
import { loadDotenv } from '@eduscola/core';

/* eslint-disable no-console */
/**
 * SEO, pre-rendering, structured data and languages E2E (Phase 3 — cahier des
 * charges §15 and §12).
 *
 * This suite reads the PRERENDERED FILES rather than driving a browser, and that
 * is the point: §15 is a set of claims about the HTML that reaches a crawler
 * which does not execute JavaScript. Rendering the page in a browser and then
 * asserting on the result would prove the opposite of what needs proving.
 *
 * So it builds the SPA, runs scripts/prerender.mjs, and inspects what is on
 * disk — which is byte-for-byte what nginx serves.
 *
 * Asserted, per §15: a readable URL, a unique SEO title, a meta description, a
 * SINGLE H1, an H2/H3 hierarchy, alt text on images, indexable content, the
 * sitemap, robots.txt, internal links, and structured data. Per §12: the public
 * HTML is French, carries `lang`/`dir`, and declares hreflang alternates — and
 * the French comes from a validated catalogue, not from a translation API.
 */

const results: Record<string, boolean> = {};
function check(c: string, ok: boolean) {
  results[c] = ok;
  console.log(`${ok ? '✓ PASS' : '✗ FAIL'}  ${c}`);
}
function banner(t: string) {
  console.log('\n' + '─'.repeat(72) + `\n▶ ${t}\n` + '─'.repeat(72));
}

/** The §6 public menu, plus the two forms and the two legal pages. */
const ROUTES = [
  '/', '/solution', '/modules', '/intelligence-qualite-competences', '/migration',
  '/partenaires', '/offres', '/ressources', '/a-propos', '/contact', '/demo',
  '/mentions-legales', '/confidentialite',
];

const DIST = join(process.cwd(), 'apps/web/dist-e2e/seo');

function read(route: string): string {
  const p = route === '/' ? join(DIST, 'index.html') : join(DIST, route, 'index.html');
  return existsSync(p) ? readFileSync(p, 'utf8') : '';
}
const count = (html: string, re: RegExp) => (html.match(re) ?? []).length;
/** JSON-LD blocks, parsed. */
function jsonLd(html: string): any[] {
  const out: any[] = [];
  for (const m of html.matchAll(/<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g)) {
    try {
      const parsed = JSON.parse(m[1]);
      out.push(...(Array.isArray(parsed) ? parsed : [parsed]));
    } catch {
      out.push({ __invalid: true });
    }
  }
  return out;
}

async function main(): Promise<void> {
  loadDotenv(process.cwd());

  banner('0. Build and prerender');
  rmSync(DIST, { recursive: true, force: true });
  execSync(`npm run build --workspace @eduscola/web -- --outDir ${JSON.stringify(DIST)} --emptyOutDir`, {
    stdio: 'inherit',
    env: { ...process.env, VITE_GATEWAY_URL: 'http://localhost:4010' },
  });
  execSync(`node scripts/prerender.mjs ${JSON.stringify('apps/web/dist-e2e/seo')}`, { stdio: 'inherit' });

  // ========================================================================
  banner('1. §15 — every public page ships indexable HTML');
  for (const route of ROUTES) {
    const html = read(route);
    check(`${route} was prerendered`, html.length > 3000);
  }

  // ========================================================================
  banner('2. §15 — one H1, a heading hierarchy, and real copy');
  for (const route of ROUTES) {
    const html = read(route);
    const h1 = count(html, /<h1[\s>]/g);
    check(`${route} has exactly one <h1>`, h1 === 1);
  }
  const solution = read('/solution');
  check('H2 headings are present', count(solution, /<h2[\s>]/g) >= 3);
  check('H3 headings are present', count(solution, /<h3[\s>]/g) >= 3);
  check('the body carries real copy, not just an empty shell', solution.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().length > 2000);
  check('the SPA root is NOT empty in the served HTML', !/<div id="root" class="h-full"><\/div>/.test(solution));

  // ========================================================================
  banner('3. §15 — unique titles and meta descriptions');
  const titles = new Map<string, string>();
  for (const route of ROUTES) {
    const html = read(route);
    const t = /<title>([^<]*)<\/title>/.exec(html)?.[1] ?? '';
    const d = /<meta name="description" content="([^"]*)"/.exec(html)?.[1] ?? '';
    titles.set(route, t);
    check(`${route} has a title`, t.length > 5);
    check(`${route} has a meta description`, d.length > 20);
  }
  check('every title is unique', new Set(titles.values()).size === titles.size);
  check('a canonical link is emitted', /<link rel="canonical"/.test(solution));

  // ========================================================================
  banner('4. §15 — alt text on images, and internal links');
  const modules = read('/modules');
  const imgs = modules.match(/<img\b[^>]*>/g) ?? [];
  check('the modules page ships images', imgs.length >= 10);
  check('every image carries alt text', imgs.every((t) => /\balt="[^"]+"/.test(t)));
  check('internal links are present', count(solution, /href="\/[a-z-]+"/g) >= 8);
  check('the demonstration CTA is in the HTML a crawler sees', /href="\/demo"/.test(solution));

  // ========================================================================
  banner('5. §15 — structured data');
  const homeLd = jsonLd(read('/'));
  check('the homepage emits JSON-LD', homeLd.length > 0);
  check('none of it is malformed', homeLd.every((d) => !d.__invalid));
  check('Organization is declared', homeLd.some((d) => d['@type'] === 'Organization'));
  check('SoftwareApplication is declared', homeLd.some((d) => d['@type'] === 'SoftwareApplication'));
  check('FAQPage is declared where the FAQ is rendered', homeLd.some((d) => d['@type'] === 'FAQPage'));
  const faq = homeLd.find((d) => d['@type'] === 'FAQPage');
  check('the FAQ entries carry questions and answers', (faq?.mainEntity ?? []).every((q: any) => q.name && q.acceptedAnswer?.text));
  const solLd = jsonLd(solution);
  check('content pages emit BreadcrumbList', solLd.some((d) => d['@type'] === 'BreadcrumbList'));
  // Honesty: markup is a set of assertions and the same rules apply to it.
  check('no invented aggregateRating anywhere', !ROUTES.some((r) => /aggregateRating/.test(read(r))));
  check('no price is asserted in markup (pricing is on quote)', !ROUTES.some((r) => /"price"\s*:/.test(read(r))));
  check('FAQPage is NOT declared on pages without an FAQ', !solLd.some((d) => d['@type'] === 'FAQPage'));

  // ========================================================================
  banner('6. §15 — robots.txt and sitemap.xml');
  const robots = readFileSync(join(DIST, 'robots.txt'), 'utf8');
  const sitemap = readFileSync(join(DIST, 'sitemap.xml'), 'utf8');
  check('robots.txt disallows the authenticated app', /Disallow: \/dashboard/.test(robots));
  check('robots.txt disallows the sign-in surfaces', /Disallow: \/login/.test(robots) && /Disallow: \/acceder/.test(robots));
  check('robots.txt disallows the reset link (it carries a credential)', /Disallow: \/reset-password/.test(robots));
  check('robots.txt references the sitemap', /Sitemap:/.test(robots));
  const publicRoutes = ROUTES.filter((r) => r !== '/');
  check('the sitemap lists every public page', publicRoutes.every((r) => sitemap.includes(`${r}<`)));
  // Inspect the <loc> VALUES, not the whole file: the sitemap carries a comment
  // explaining that authenticated routes are excluded, and a naive substring
  // search flags that comment — a check that fails on the documentation of the
  // very property it is testing.
  const locs = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  check('the sitemap has entries', locs.length >= 10);
  check('and none of them is an authenticated route', !locs.some((l) => /\/(dashboard|login|register|acceder|forgot-password|reset-password|verify)\b/.test(l)));

  // ========================================================================
  banner('7. §12 — the public HTML is FRENCH, from a validated catalogue');
  check('<html lang="fr">', /<html[^>]*\blang="fr"/.test(solution));
  check('a text direction is declared', /<html[^>]*\bdir="(ltr|rtl)"/.test(solution));
  check('hreflang alternates are emitted', count(solution, /hreflang=/g) >= 2);
  check('an x-default alternate is emitted', /hreflang="x-default"/.test(solution));
  check('og:locale is emitted', /property="og:locale"/.test(solution));
  // The catalogue's own strings, in the served HTML.
  check('navigation is in French', /Demander une démonstration/.test(solution));
  check('page headings are in French', /Un seul système pour tout l’établissement/.test(solution));
  check('section headings are in French', /Une donnée, un seul endroit/.test(solution));
  check('the offers page is in French', /Offres et modèle économique/.test(read('/offres')));
  check('the migration page is in French', /Le parcours de migration/.test(read('/migration')));

  // §12 forbids publishing raw machine translation. Translations are static
  // catalogues (apps/web/src/i18n/locales), so nothing in the web app — public
  // site or dashboard — may reach a translation endpoint.
  const webSources = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
      e.isDirectory() ? webSources(join(dir, e.name)) : /\.(ts|tsx)$/.test(e.name) ? [join(dir, e.name)] : []);
  const callers = webSources(join(process.cwd(), 'apps/web/src')).filter((f) => /apiTranslate|i18n\/translate/.test(readFileSync(f, 'utf8')));
  check('no part of the web app calls a translation API', callers.length === 0);
  check('the DOM-rewriting machine translator is gone', !existsSync(join(process.cwd(), 'apps/web/src/autotranslate.ts')));
  const provider = readFileSync(join(process.cwd(), 'apps/web/src/i18n/MarketingLocaleProvider.tsx'), 'utf8');
  const config = readFileSync(join(process.cwd(), 'apps/web/src/i18n/config.ts'), 'utf8');

  // ========================================================================
  banner('8. §12 — the legal pages stay French and untranslated');
  const legal = read('/mentions-legales');
  check('the legal notice is marked data-no-translate', /data-no-translate/.test(legal));
  check('and is in French', /Mentions légales/.test(legal));
  check('the privacy policy too', /data-no-translate/.test(read('/confidentialite')));

  // ========================================================================
  banner('9. §12 — Arabic: the architecture permits it, honestly');
  const ar = readFileSync(join(process.cwd(), 'apps/web/src/i18n/locales/ar/marketing.ts'), 'utf8');
  check('an Arabic catalogue exists', /export default marketing/.test(ar));
  check('RTL is supported by the locale layer', /ar:\s*\{[^}]*dir:\s*'rtl'/.test(config));
  // It must NOT be offered while it is a shell translation — that is the same
  // §12 rule about publishing unvalidated content.
  check('Arabic is behind a flag and not offered by default', /VITE_LANG_AR/.test(config) && /languagesFor\('site'\)/.test(provider));
  check('no page is served with lang="ar" by default', !ROUTES.some((r) => /<html[^>]*lang="ar"/.test(read(r))));

  // ========================================================================
  banner('10. Languages: canonical and hreflang agree (French = clean URL, English = ?lang=en)');
  const home = read('/');
  const canonicalOf = (html: string) => /<link rel="canonical" href="([^"]+)"/.exec(html)?.[1] ?? '';
  const altOf = (html: string, l: string) => new RegExp(`<link rel="alternate" hreflang="${l}" href="([^"]+)"`).exec(html)?.[1] ?? '';
  check('the French page is canonical at its clean URL', canonicalOf(solution).endsWith('/solution'));
  check('hreflang fr points at that same canonical URL', altOf(solution, 'fr') === canonicalOf(solution));
  check('hreflang en points at ?lang=en', altOf(solution, 'en').endsWith('/solution?lang=en'));
  check('x-default is the French URL', altOf(solution, 'x-default') === canonicalOf(solution));
  check('no prerendered URL leaks the build origin', !ROUTES.some((r) => /localhost:\d+/.test(read(r))));
  check('the sitemap declares the language alternates', /xmlns:xhtml=/.test(sitemap) && /hreflang="en" href="[^"]+\/solution\?lang=en"/.test(sitemap));
  check('every sitemap <url> has a lastmod date', [...sitemap.matchAll(/<url>[\s\S]*?<\/url>/g)].every((m) => /<lastmod>\d{4}-\d{2}-\d{2}<\/lastmod>/.test(m[0])));

  // ========================================================================
  banner('11. Performance: what a first visit downloads and when');
  check('no third-party font origin (fonts are self-hosted)', !ROUTES.some((r) => /fonts\.(googleapis|gstatic)\.com/.test(read(r))));
  // Only the H1's 8 kB face, AFTER the render-blocking stylesheet (prerender.mjs item 3 says why).
  check('the H1 font is preloaded, with crossorigin, after the stylesheet', /<link rel="stylesheet"[^>]*\.css"><link rel="preload" href="\/fonts\/poppins-600-latin\.woff2" as="font" type="font\/woff2" crossorigin>/.test(home));
  check('and nothing else is font-preloaded', count(home, /as="font"/g) === 1);
  check('and the preloaded file exists', existsSync(join(DIST, 'fonts', 'poppins-600-latin.woff2')));
  const css = readFileSync(join(process.cwd(), 'apps/web/src/index.css'), 'utf8');
  const fontFiles = [...new Set([...css.matchAll(/url\('(\/fonts\/[^']+)'\)/g)].map((m) => m[1]))];
  check('every @font-face file exists in the build (a missing one is a silent 404)', fontFiles.length >= 8 && fontFiles.every((f) => existsSync(join(DIST, f))));
  check('below-the-fold sections defer their rendering (content-visibility)', count(home, /class="[^"]*\bcv-auto\b/g) >= 8);
  check('the browser theme colour is the brand navy, not the old indigo', /<meta name="theme-color" content="#071530"/.test(home) && !/4f46e5/i.test(home));

  // ========================================================================
  banner('12. Answer and generative engines (GEO / AEO)');
  const softwareLd = homeLd.find((d) => d['@type'] === 'SoftwareApplication');
  const liveModules = (readFileSync(join(process.cwd(), 'apps/web/src/marketing/modules.ts'), 'utf8').match(/status: 'live'/g) ?? []).length;
  check('SoftwareApplication lists the live modules as featureList', Array.isArray(softwareLd?.featureList) && softwareLd.featureList.length === liveModules);
  const llms = readFileSync(join(DIST, 'llms.txt'), 'utf8');
  check('llms.txt states the same module count as the site', new RegExp(`Modules in production \\(${liveModules}\\)`).test(llms));
  const faqLd = homeLd.find((d) => d['@type'] === 'FAQPage');
  const contentSrc = readFileSync(join(process.cwd(), 'apps/web/src/pages/landing/content.ts'), 'utf8');
  const faqQuestions = [...contentSrc.slice(contentSrc.indexOf('export const FAQS')).matchAll(/q: msg\('([^']+)'\)/g)].map((m) => m[1]);
  check('llms.txt carries every home-page FAQ question', faqQuestions.length > 0 && faqQuestions.every((q) => llms.includes(`### ${q}`)));
  check('the FAQPage carries as many questions as the FAQ source', (faqLd?.mainEntity ?? []).length === faqQuestions.length);
  // A bot obeys only the most specific group naming it (RFC 9309), so a named AI
  // crawler must share the `*` group, never get a looser group of its own.
  // One group (checked last), so the whole file from `User-agent: *` on is that group.
  const starGroup = robots.slice(robots.indexOf('User-agent: *'));
  check('AI crawlers are named, in the same group as *', ['GPTBot', 'OAI-SearchBot', 'ClaudeBot', 'PerplexityBot', 'Google-Extended'].every((b) => new RegExp(`^User-agent: ${b}$`, 'm').test(starGroup)));
  check('and that group still disallows the app and the sign-in surfaces', /Disallow: \/dashboard/.test(starGroup) && /Disallow: \/reset-password/.test(starGroup));
  check('robots.txt has exactly one rule group', (robots.match(/^(Allow|Disallow):/gm) ?? []).length > 0 && !/^(Allow|Disallow):[^\n]*\n(#[^\n]*\n|\s*\n)*User-agent:/m.test(robots));

  // ========================================================================
  banner('13. Prerendered pages: real titles, English copies, hydration-ready markup');
  const pageTitle = (html: string) => html.slice(0, html.indexOf('<body')).match(/<title>([^<]*)<\/title>/)?.[1] ?? '';
  // BrandingProvider used to write the bare name over the page's <Seo> title on the
  // apex, so the captured (and Google-rendered) title of every page could be "EduScola".
  check('no page ships the bare "EduScola" as its title', ROUTES.every((r) => pageTitle(read(r)) !== 'EduScola'));
  check('the home page ships its own title', /ERP/.test(pageTitle(home)));
  const readEn = (route: string) => {
    const p = route === '/' ? join(DIST, 'index.en.html') : join(DIST, route, 'index.en.html');
    return existsSync(p) ? readFileSync(p, 'utf8') : '';
  };
  check('every page also has an English copy (index.en.html) in English', ROUTES.every((r) => /<html[^>]*\blang="en"/.test(readEn(r))));
  check('whose canonical is the ?lang=en address', /<link rel="canonical" href="https:\/\/www\.eduscola\.net\/\?lang=en"/.test(readEn('/')));
  const stamped = (html: string, route: string, lang: string) =>
    new RegExp(`<div id="root"[^>]*data-prerendered="${route.replace(/[/.]/g, '\\$&')}"[^>]*data-prerendered-lang="${lang}"`).test(html);
  check('#root says which route and language it holds (main.tsx hydrates only on a match)', ROUTES.every((r) => stamped(read(r), r, 'fr') && stamped(readEn(r), r, 'en')));
  check('the Suspense boundary carries React\'s markers', ROUTES.every((r) => /<!--\$--><div data-suspense-root="[^"]*"[^>]*>[\s\S]*<\/div><!--\/\$-->/.test(read(r))));
  check('adjacent text nodes are kept apart (<!---->), as React\'s server renderer does', /<!---->/.test(home));
  check('per-visitor UI (the cookie banner) is not in the captured HTML', ROUTES.every((r) => !/data-prerender-omit/.test(read(r))));
  const preloads = (html: string) => [...html.matchAll(/<link rel="modulepreload"[^>]*href="([^"]+)"/g)].map((m) => m[1]);
  check('the French page preloads its language catalogue (no request waterfall)', preloads(home).some((h) => /\/assets\/site-[^/]+\.js$/.test(h)));
  check('the English page does not (English is the source language)', !preloads(readEn('/')).some((h) => /\/assets\/site-[^/]+\.js$/.test(h)));
  // A regional-indicator emoji makes the browser fetch the 78 kB Twemoji flag font.
  check('no flag emoji on the public pages (flags are inline SVG)', ROUTES.every((r) => !/[\u{1F1E6}-\u{1F1FF}]/u.test(read(r))));
  const entry = home.match(/<script type="module"[^>]*src="(\/assets\/index-[^"]+\.js)"/)?.[1];
  const entryJs = entry ? readFileSync(join(DIST, entry), 'utf8') : '';
  check('the entry bundle does not ship the Sentry SDK when no DSN is configured', entryJs.length > 0 && !/sentry\.javascript|__SENTRY__/.test(entryJs));

  banner('SEO / prerender / languages E2E — summary');
  const allPass = Object.values(results).every(Boolean);
  for (const [k, v] of Object.entries(results)) console.log(`  ${v ? '✓' : '✗'} ${k}`);
  console.log(`\n${allPass ? '✅ SEO, PRERENDER AND LANGUAGES VERIFIED' : '❌ SOME CHECKS FAILED'}\n`);
  process.exit(allPass ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
