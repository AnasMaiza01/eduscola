import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { createServer, Server } from 'http';
import { execSync, execFile } from 'child_process';
import { promisify } from 'util';
import { existsSync, readFileSync, rmSync, mkdirSync } from 'fs';
import { join, extname } from 'path';
import { PlatformModule, loadDotenv, MigrationRunner } from '@eduscola/core';
import { GatewayModule } from '../../gateway/src/gateway.module';

/* eslint-disable no-console */
/**
 * Legal pages E2E (Phase 1, cahier des charges §11) — verified in a REAL
 * rendered DOM (system chromium, headless), like frontend-sso.e2e.ts.
 *
 * A route-exists check would be worthless here: the requirement is not that
 * /mentions-legales returns 200, it is that the page CONTAINS the disclosures
 * the CDC enumerates. Only a rendered DOM can show that, because this is a SPA —
 * the HTML on the wire is an empty shell.
 *
 * Asserted:
 *  1. /mentions-legales carries every §11 heading and the publisher block.
 *  2. /confidentialite carries all FIVE required privacy disclosures.
 *  3. Both are marked `data-no-translate` — legal text must never be machine
 *     translated at runtime (see LegalNoticePage.tsx).
 *  4. Both are reachable from the footer of every marketing page.
 *  5. Unsupplied registration details render a visible placeholder rather than
 *     an invented value.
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
  '.ico': 'image/x-icon', '.json': 'application/json', '.png': 'image/png', '.woff2': 'font/woff2', '.map': 'application/json',
  '.txt': 'text/plain', '.xml': 'text/xml',
};

/** Minimal static file server with SPA (history-API) fallback (as in website.e2e). */
function serveSpa(distDir: string): Server {
  const indexHtml = readFileSync(join(distDir, 'index.html'), 'utf8');
  return createServer((req, res) => {
    const urlPath = decodeURIComponent((req.url ?? '/').split('?')[0]);
    const filePath = join(distDir, urlPath);
    if (urlPath !== '/' && existsSync(filePath) && filePath.startsWith(distDir)) {
      res.writeHead(200, { 'Content-Type': MIME[extname(filePath)] ?? 'application/octet-stream' });
      res.end(readFileSync(filePath));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end(indexHtml);
  });
}

const CHROMIUM = process.env.E2E_CHROMIUM ?? 'chromium-browser';

/** Render a URL in headless chromium and return the settled DOM. MUST stay async. */
async function renderDom(url: string, profileDir: string): Promise<string> {
  const { stdout } = await promisify(execFile)(
    CHROMIUM,
    [
      '--headless', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage',
      `--user-data-dir=${profileDir}`,
      '--virtual-time-budget=15000',
      '--dump-dom',
      url,
    ],
    { encoding: 'utf8', timeout: 120_000, maxBuffer: 32 * 1024 * 1024 },
  );
  return stdout;
}

function buildSpa(name: string, env: Record<string, string | undefined>): string {
  const webRoot = join(process.cwd(), 'apps/web');
  const outDir = join(webRoot, 'dist-e2e', name);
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

  const PORT = Number(process.env.E2E_LEGAL_PORT ?? 4152);
  const SPA_PORT = Number(process.env.E2E_LEGAL_SPA_PORT ?? 4153);
  const B = `http://localhost:${PORT}`;
  const SPA = `http://localhost:${SPA_PORT}`;

  const dist = buildSpa('legal', { VITE_GATEWAY_URL: B });

  const app = await NestFactory.create(TestBackendModule, { logger: false });
  // main.ts's bootstrap (which enables CORS) is bypassed in-process; without
  // this the browser blocks the SPA's branding fetch and the page never settles.
  app.enableCors({
    origin: [SPA],
    credentials: true,
    allowedHeaders: ['Authorization', 'Content-Type', 'X-Tenant-Code', 'X-Academic-Year', 'X-Correlation-Id'],
  });
  await app.get(MigrationRunner).runControlPlane();
  await app.listen(PORT);

  const spa = serveSpa(dist);
  await new Promise<void>((r) => spa.listen(SPA_PORT, r));

  const profileDir = join(process.cwd(), 'apps/web/dist-e2e/chromium-profile-legal');
  rmSync(profileDir, { recursive: true, force: true });
  mkdirSync(profileDir, { recursive: true });

  try {
    // ======================================================================
    banner('1. /mentions-legales — the §11 legal notice');
    const notice = await renderDom(`${SPA}/mentions-legales`, profileDir);
    check('the page renders (not the 404 fallback)', notice.includes('Mentions légales'));
    check('publisher section', /Éditeur du site/.test(notice));
    check('company name is published', notice.includes('Neivos Groupe'));
    check('legal form', notice.includes('Forme juridique'));
    check('share capital', notice.includes('Capital social'));
    check('trade register / RNE', /immatriculation/.test(notice));
    check('VAT / tax identifier', /TVA|fiscal/.test(notice));
    check('registered office', notice.includes('Siège social'));
    check('contact email is published', notice.includes('contact@eduscola.net'));
    check('publication director', notice.includes('Directeur de la publication'));
    check('hosting provider section', notice.includes('Hébergement'));
    check('intellectual property section', /Propriété intellectuelle/.test(notice));
    check('links to the privacy policy', notice.includes('/confidentialite'));

    // ======================================================================
    banner('2. Unsupplied details are marked, never invented');
    check('a missing value renders the visible placeholder', notice.includes('[à compléter]'));
    check('and a banner explains why', /ne sont pas encore renseignées/.test(notice));
    check('no fabricated registration number is present', !/RCS\s*[A-Z]/.test(notice));

    // ======================================================================
    banner('3. /confidentialite — the five required disclosures');
    const privacy = await renderDom(`${SPA}/confidentialite`, profileDir);
    check('the page renders', privacy.includes('Politique de confidentialité'));
    check('1. finalité de la collecte', /Finalité de la collecte/.test(privacy));
    check('2. données collectées', /Données collectées/.test(privacy));
    check('3. destinataires', /Destinataires/.test(privacy));
    check('4. durée de conservation', /Durée de conservation/.test(privacy));
    check('5. exercice des droits', /Exercice de vos droits/.test(privacy));
    check('a concrete retention period is stated, not "as long as necessary"', /trois ans/.test(privacy));
    check('a supervisory authority is named', /INPDP/.test(privacy));
    check('an address for exercising rights is given', privacy.includes('contact@eduscola.net'));
    check('the cookie inventory is disclosed', privacy.includes('eduscola.cookie-consent'));
    check('links to the legal notice', privacy.includes('/mentions-legales'));

    // ======================================================================
    banner('4. Legal text is excluded from runtime machine translation');
    check('/mentions-legales is marked data-no-translate', /data-no-translate/.test(notice));
    check('/confidentialite is marked data-no-translate', /data-no-translate/.test(privacy));
    check('and declares its language', /lang="fr"/.test(notice) && /lang="fr"/.test(privacy));

    // ======================================================================
    banner('5. Both pages are reachable from every marketing page');
    const contact = await renderDom(`${SPA}/contact`, profileDir);
    check('the contact page footer links to the legal notice', contact.includes('/mentions-legales'));
    check('the contact page footer links to the privacy policy', contact.includes('/confidentialite'));
    check('the legal pages link to each other', notice.includes('/confidentialite') && privacy.includes('/mentions-legales'));

    // ======================================================================
    banner('6. robots.txt and sitemap.xml know about the new pages');
    const robots = await (await fetch(`${SPA}/robots.txt`)).text();
    check('robots.txt allows the legal pages', robots.includes('Allow: /mentions-legales') && robots.includes('Allow: /confidentialite'));
    check('robots.txt disallows the portal entry page', robots.includes('Disallow: /acceder'));
    const sitemap = await (await fetch(`${SPA}/sitemap.xml`)).text();
    check('sitemap lists both legal pages', sitemap.includes('/mentions-legales') && sitemap.includes('/confidentialite'));
    check('sitemap lists /demo', sitemap.includes('/demo'));

    banner('Legal pages E2E — summary');
    const allPass = Object.values(results).every(Boolean);
    for (const [k, v] of Object.entries(results)) console.log(`  ${v ? '✓' : '✗'} ${k}`);
    console.log(`\n${allPass ? '✅ LEGAL PAGES VERIFIED' : '❌ SOME CHECKS FAILED'}\n`);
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
