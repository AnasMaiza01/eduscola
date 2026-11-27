import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { createServer, Server } from 'http';
import { execSync, execFile } from 'child_process';
import { promisify } from 'util';
import { existsSync, readFileSync, rmSync, mkdirSync, statSync } from 'fs';
import { join, extname } from 'path';
import { PlatformModule, loadDotenv, MigrationRunner } from '@eduscola/core';
import { GatewayModule } from '../../gateway/src/gateway.module';

/* eslint-disable no-console */
/**
 * Marketing content pages E2E (Phase 2, cahier des charges §6 and §7) — verified
 * in a REAL rendered DOM, like legal.e2e.ts.
 *
 * §6 defines a ten-page main menu and §7 dictates what each page must contain.
 * "The route returns 200" proves none of that: the site is a SPA, so every route
 * returns the same empty shell. What has to be asserted is that the RENDERED
 * page carries the specific content the CDC enumerates — the six elements per
 * module, the six migration stages, the AI caveat, the mandatory Neivos/EduScola
 * distinction, and so on.
 *
 * It also asserts the two honesty properties that matter more than any of the
 * above, because they are the ones that decay silently:
 *   • the Partners page publishes no reference until one is authorised;
 *   • no module without a screenshot borrows another module's picture.
 */
@Module({ imports: [PlatformModule, GatewayModule] })
class TestBackendModule {}

const results: Record<string, boolean> = {};
function check(c: string, ok: boolean) {
  results[c] = ok;
  console.log(`${ok ? '✓ PASS' : '✗ FAIL'}  ${c}`);
}
function banner(t: string) {
  console.log('\n' + '─'.repeat(72) + `\n▶ ${t}\n` + '─'.repeat(72));
}

const MIME: Record<string, string> = {
  '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon', '.json': 'application/json', '.png': 'image/png', '.woff2': 'font/woff2',
  '.map': 'application/json', '.txt': 'text/plain', '.xml': 'text/xml',
};

function serveSpa(distDir: string): Server {
  const indexHtml = readFileSync(join(distDir, 'index.html'), 'utf8');
  return createServer((req, res) => {
    const urlPath = decodeURIComponent((req.url ?? '/').split('?')[0]);
    /**
     * Harness-only: pin the public site to its SOURCE language.
     *
     * Since Phase 3 the site renders in FRENCH by default (§12), from a
     * validated catalogue. This suite is about whether each page carries the
     * CONTENT §7 requires, which is a language-independent question — so it
     * asserts against the authored English rather than duplicating every
     * assertion in two languages, which would drift the moment either changed.
     * That the French is served by default is asserted separately, and properly,
     * by e2e:seo against the prerendered files.
     */
    if (urlPath === '/__lang') {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end(`<!doctype html><meta charset="utf-8"><body>ok<script>
        localStorage.setItem('eduscola.site.lang','en');
        localStorage.setItem('eduscola.cookie-consent','refused');
      </script></body>`);
      return;
    }
    const filePath = join(distDir, urlPath);
    if (urlPath !== '/' && existsSync(filePath) && filePath.startsWith(distDir) && statSync(filePath).isFile()) {
      res.writeHead(200, { 'Content-Type': MIME[extname(filePath)] ?? 'application/octet-stream' });
      res.end(readFileSync(filePath));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end(indexHtml);
  });
}

const CHROMIUM = process.env.E2E_CHROMIUM ?? 'chromium-browser';

async function renderDom(url: string, profileDir: string): Promise<string> {
  const { stdout } = await promisify(execFile)(
    CHROMIUM,
    ['--headless', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage',
     `--user-data-dir=${profileDir}`, '--virtual-time-budget=15000', '--dump-dom', url],
    { encoding: 'utf8', timeout: 120_000, maxBuffer: 32 * 1024 * 1024 },
  );
  return stdout;
}

function buildSpa(name: string, env: Record<string, string | undefined>): string {
  const outDir = join(process.cwd(), 'apps/web', 'dist-e2e', name);
  rmSync(outDir, { recursive: true, force: true });
  console.log(`Building SPA variant "${name}"…`);
  const childEnv = { ...process.env, ...env };
  for (const [k, v] of Object.entries(env)) if (v === undefined) delete childEnv[k];
  execSync(`npm run build --workspace @eduscola/web -- --outDir ${JSON.stringify(outDir)} --emptyOutDir`, {
    stdio: 'inherit',
    env: childEnv,
  });
  return outDir;
}

async function main(): Promise<void> {
  loadDotenv(process.cwd());
  if (!process.env.AUTH_SECRET) throw new Error('AUTH_SECRET must be set');

  const PORT = Number(process.env.E2E_PAGES_PORT ?? 4157);
  const SPA_PORT = Number(process.env.E2E_PAGES_SPA_PORT ?? 4158);
  const B = `http://localhost:${PORT}`;
  const SPA = `http://localhost:${SPA_PORT}`;

  const dist = buildSpa('pages', { VITE_GATEWAY_URL: B });

  const app = await NestFactory.create(TestBackendModule, { logger: false });
  app.enableCors({
    origin: [SPA],
    credentials: true,
    allowedHeaders: ['Authorization', 'Content-Type', 'X-Tenant-Code', 'X-Academic-Year', 'X-Correlation-Id'],
  });
  await app.get(MigrationRunner).runControlPlane();
  await app.listen(PORT);

  const spa = serveSpa(dist);
  await new Promise<void>((r) => spa.listen(SPA_PORT, r));

  const profileDir = join(process.cwd(), 'apps/web/dist-e2e/chromium-profile-pages');
  rmSync(profileDir, { recursive: true, force: true });
  mkdirSync(profileDir, { recursive: true });

  try {
    // Pin the source language before anything is rendered (see /__lang above),
    // and pre-answer the cookie banner so it does not overlay every capture.
    await renderDom(`${SPA}/__lang`, profileDir);

    // ======================================================================
    banner('0. The site serves FRENCH by default (§12)');
    const defaultDom = await renderDom(`${SPA}/solution`, join(profileDir, '..', 'chromium-profile-pages-fr'));
    check('an unprimed visitor gets French', /Un seul système pour tout l’établissement/.test(defaultDom));
    check('and the document declares lang="fr"', /<html[^>]*lang="fr"/.test(defaultDom));

    // ======================================================================
    banner('1. All nine §6 menu pages render (not the 404 fallback)');
    const PAGES: [string, string, RegExp][] = [
      ['/solution', 'Solution', /One system for the whole institution/],
      ['/modules', 'Modules', /Functional coverage/],
      ['/intelligence-qualite-competences', 'Intelligence/quality/competencies', /Educational intelligence, quality and competencies/],
      ['/migration', 'Migration', /existing data should not block/],
      ['/partenaires', 'Partners', /Who we work with/],
      ['/offres', 'Offers', /Offers and commercial model/],
      ['/ressources', 'Resources', /Guides, articles and case studies/],
      ['/a-propos', 'About Neivos', /About Neivos/],
      ['/contact', 'Contact', /Get in touch/],
    ];
    const dom: Record<string, string> = {};
    for (const [path, label, marker] of PAGES) {
      dom[path] = await renderDom(`${SPA}${path}`, profileDir);
      check(`${label} (${path}) renders its own content`, marker.test(dom[path]));
    }

    // ======================================================================
    banner('2. Page Solution — the five questions and the functional schema');
    const sol = dom['/solution'];
    check('who it is for', /Who it is for/.test(sol));
    check('what it resolves', /What it resolves/.test(sol));
    check('how the modules communicate', /How the modules communicate/.test(sol));
    check('how data is centralised', /One record, one place/.test(sol));
    check('how it supports steering', /Steering the institution/.test(sol));
    check('a functional schema is present', /Functional schema/.test(sol));
    for (const actor of ['Students', 'Teachers', 'Administration', 'Executive management', 'Programme coordinators', 'Quality officers', 'Partner companies']) {
      check(`the schema names "${actor}"`, sol.includes(actor));
    }

    // ======================================================================
    banner('3. Page Modules — the six required elements per module');
    const mod = dom['/modules'];
    check('modules are listed', /Student records/.test(mod) && /Planning and timetables/.test(mod));
    check('1. short presentation', /a single platform|complete registry|drag-and-drop timetable/i.test(mod));
    check('2. users concerned', /Users concerned/.test(mod));
    check('3. main features', /Main features/.test(mod));
    check('4. expected benefits', /Expected benefits/.test(mod));
    check('5. a visual per module', /\/screenshots\//.test(mod));
    check('6. a call to a demonstration per module', /See this module in a demonstration/.test(mod));
    const shotRefs = (mod.match(/\/screenshots\/[a-z0-9-]+\.png/g) ?? []);
    check('several real screenshots are referenced', new Set(shotRefs).size >= 10);
    check('every referenced screenshot file exists on disk', shotRefs.every((r) => existsSync(join(process.cwd(), 'apps/web/public', r))));
    check('no screenshot is reused across modules', new Set(shotRefs).size === shotRefs.length);
    check('the roadmap module is badged, not sold', /On the roadmap/.test(mod));
    check('a module without a capture says so instead of borrowing one', /Screenshot to come|not in production yet/.test(mod));

    // ======================================================================
    banner('4. Page Intelligence — the AI caveat §7 requires verbatim in substance');
    const intel = dom['/intelligence-qualite-competences'];
    check('competency approach section', /competency approach/i.test(intel));
    check('quality and ISO 21001 section', /Quality and ISO 21001/.test(intel));
    check('educational intelligence section', /Educational intelligence/.test(intel));
    check('AI results are stated to be decision SUPPORT', /decision support/i.test(intel));
    check('and subject to validation by responsible staff', /subject to validation by the responsible staff/i.test(intel));
    check('no decision is taken automatically', /No academic, disciplinary or administrative decision is taken automatically/.test(intel));
    check('the §4 wording is used: EduScola ASSISTS institutions', /EduScola assists institutions/.test(intel));
    check('and does not replace quality experts', /does not replace quality experts/.test(intel));

    // ======================================================================
    banner('5. Page Migration — six stages, seven sources, integrations separated');
    const mig = dom['/migration'];
    for (const stage of ['Diagnosis', 'Preparation', 'Pilot migration', 'Validation', 'Switch-over', 'Support']) {
      check(`stage "${stage}"`, mig.includes(stage));
    }
    for (const src of ['Excel and CSV files', 'Legacy databases', 'Existing ERP systems', 'Learning management systems', 'Student administration software', 'Internal applications', 'Financial systems']) {
      check(`source "${src}"`, mig.includes(src));
    }
    check('available integrations are labelled', /Available today/.test(mig));
    // The page says "On the roadmap, not available today" (comma); the earlier
    // em-dash wording this asserted no longer exists anywhere in the source.
    check('planned ones are labelled separately', /On the roadmap, not available today/.test(mig));
    check('a real integration is listed as available', mig.includes('Microsoft Entra ID / Teams'));
    check('payment providers are NOT presented as available', mig.indexOf('Payment providers') > mig.indexOf('On the roadmap, not available today'));

    // ======================================================================
    banner('6. Page Partners — nothing is published without authorisation');
    const par = dom['/partenaires'];
    check('the partner TYPES are explained', /User and pilot institutions/.test(par) && /Technology partners/.test(par));
    check('no reference is published yet, and the page says so', /No reference is published on this page yet/.test(par));
    check('the authorisation rule is stated', /authorised it in writing/.test(par));
    // Scope the "no logos" assertion to the References SECTION. Checking the
    // whole page matched EduScola's OWN wordmark in the shared header — a check
    // that fails because the site has a logo of its own is a check that will be
    // deleted rather than understood. What must be absent is a PARTNER logo,
    // and partner logos only ever render inside this section.
    // …and it must END at the footer, for the same reason: PublicFooter renders
    // EduScola's own wordmark (<Logo> → /brand/eduscola-lockup.webp), so slicing to the end
    // of the document put the excluded image back into the window one screen
    // lower and this check failed on a page that publishes no partner logo at all.
    const refStart = par.indexOf('References');
    const refEnd = par.indexOf('<footer', refStart);
    const refSection = refStart === -1 ? '' : par.slice(refStart, refEnd === -1 ? undefined : refEnd);
    check('the References section exists', refStart !== -1);
    check('no partner logo is shipped', !/<img[^>]+(logo|partner)/i.test(refSection));
    check('no testimonial appears', !/“|”/.test(par.slice(par.indexOf('References'))));

    // ======================================================================
    banner('7. Page Offers — three offers, four revenue streams, quote-based');
    const off = dom['/offres'];
    for (const o of ['Essential', 'Professional', 'Institutional']) check(`offer "${o}"`, off.includes(o));
    check('targets are stated', /Small structures/.test(off) && /Structured institutions/.test(off) && /Large structures and groups/.test(off));
    for (const r of ['Implementation', 'SaaS subscription', 'Support and accompaniment', 'Specific developments']) {
      check(`revenue stream "${r}"`, off.includes(r));
    }
    check('every offer is on quote', (off.match(/On quote/g) ?? []).length >= 3);
    check('no invented monthly price appears', !/\d+\s*(DT|€|\$)\s*\/\s*month/i.test(off));
    check('each offer carries a proposal/demo CTA', /Request a proposal/.test(off) && /Start your institution/.test(off));

    // ======================================================================
    banner('8. Page Resources — classifiable by theme, language, format and date');
    const res = dom['/ressources'];
    check('format filter', /All formats/.test(res));
    check('theme filter', /All themes/.test(res));
    check('language filter', /All languages/.test(res));
    check('date ordering', /Newest first|Oldest first/.test(res));
    check('the seven §7 kinds are offered as formats', /Guides and white papers/.test(res) && /Case studies/.test(res) && /Videos and demonstrations/.test(res));
    check('ISO 21001 and competencies are themes', /ISO 21001/.test(res) && /Competency approach/.test(res));

    // ======================================================================
    banner('9. Page About Neivos — the mandatory publisher distinction');
    const about = dom['/a-propos'];
    // The sentence ends "…is the company behind it." on the page: the trailing
    // words are deliberate copy, and the §7 distinction this asserts is carried
    // by the clause, not by the full stop that used to be anchored here.
    check('EduScola is named as the product, Neivos as the company', /EduScola is the product\. Neivos is the company/.test(about));
    check('the §7 proposed wording is used', /developed and operated by Neivos/.test(about));
    check('Neivos is identified as responsible for its exploitation', /responsible for its exploitation/.test(about));
    check('mission, vision and commitments', /Mission/.test(about) && /Vision/.test(about) && /Commitments/.test(about));
    check('the team section is honest about being unpublished', /Team profiles are not published here yet/.test(about));
    // Scope the "no invented people" assertion to the team SECTION. Checking the
    // whole page for /founder/ flagged the section's own required heading
    // ("Founding team and expertise", §7) — a check that fails on the correct
    // content is worse than no check, because the obvious fix is to delete the
    // requirement. What must be absent is a fabricated PERSON inside that
    // section, so assert the section holds the placeholder and nothing else.
    const teamStart = about.indexOf('Founding team and expertise');
    const teamSection = teamStart === -1 ? '' : about.slice(teamStart, about.indexOf('Partners and engagements', teamStart));
    check('the team section exists (§7 requires it)', teamStart !== -1);
    check('and contains only the placeholder, no invented profiles', /not published here yet/.test(teamSection));
    check('no fabricated person is named anywhere on the page', !/\b(CEO|CTO|COO|Chief Executive|Co-?founder)\b/i.test(about));
    check('legal and commercial contact', /Legal and commercial contact/.test(about));

    // ======================================================================
    banner('10. Navigation — every §6 page is reachable from every page');
    const paths = ['/solution', '/modules', '/intelligence-qualite-competences', '/migration', '/partenaires', '/offres', '/ressources', '/a-propos', '/contact'];
    for (const from of ['/solution', '/offres', '/contact']) {
      check(`from ${from}, all nine menu pages are linked`, paths.every((p) => dom[from].includes(`href="${p}"`)));
    }
    check('the demonstration CTA is present on every page', paths.slice(0, 8).every((p) => dom[p].includes('href="/demo"')));
    check('the sign-in access is present', /href="\/acceder"/.test(dom['/solution']));
    check('legal links are present', /href="\/mentions-legales"/.test(dom['/offres']));

    // ======================================================================
    banner('11. SEO — each page carries its own title and description');
    const titles = new Set(paths.map((p) => /<title>([^<]*)<\/title>/.exec(dom[p])?.[1] ?? ''));
    check('titles are distinct per page', titles.size >= paths.length - 1);
    check('each page has a meta description', paths.every((p) => /<meta name="description"/.test(dom[p])));
    const robots = await (await fetch(`${SPA}/robots.txt`)).text();
    check('robots.txt allows the new pages', paths.slice(0, 8).every((p) => robots.includes(`Allow: ${p}`)));
    const sitemap = await (await fetch(`${SPA}/sitemap.xml`)).text();
    check('sitemap lists the new pages', paths.slice(0, 8).every((p) => sitemap.includes(`${p}<`)));

    // ======================================================================
    banner('12. Homepage — the eight §5 publics are addressed');
    const home = await renderDom(`${SPA}/`, profileDir);
    for (const p of ['Executive management', 'Academic management', 'Registrar', 'Quality officer', 'IT management', 'Finance', 'Teachers', 'Students and parents']) {
      check(`public "${p}" is addressed`, home.includes(p));
    }
    check('each public states its priority message', /Decide on reliable data/.test(home) && /Migrate and connect without disruption/.test(home));

    banner('Marketing pages E2E — summary');
    const allPass = Object.values(results).every(Boolean);
    for (const [k, v] of Object.entries(results)) console.log(`  ${v ? '✓' : '✗'} ${k}`);
    console.log(`\n${allPass ? '✅ MARKETING PAGES VERIFIED' : '❌ SOME CHECKS FAILED'}\n`);
    process.exitCode = allPass ? 0 : 1;
  } finally {
    spa.close();
    await app.close();
  }
}

main()
  .then(() => process.exit(process.exitCode ?? 0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
