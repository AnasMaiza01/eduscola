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
 * Cookie banner E2E (Phase 1, cahier des charges §11) — in a REAL rendered DOM.
 *
 * The requirement has four parts and each is easy to fake, so each is asserted
 * separately: the banner must APPEAR on a first visit, offer BOTH answers, STORE
 * the choice, and then RESPECT it — meaning it does not come back, and the
 * stored value is what the app subsequently reads.
 *
 * HOW THE CHOICE IS SIMULATED: `--dump-dom` renders a page, it cannot click one.
 * So the harness serves a tiny same-origin page at /__set-consent that writes the
 * preference to localStorage and redirects — and because chromium keeps
 * localStorage in the `--user-data-dir` profile, the NEXT render in that same
 * profile sees exactly the state a real click would have left. Writing the
 * preference is the only thing simulated; everything asserted afterwards is the
 * app's own behaviour.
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

const CONSENT_KEY = 'eduscola.cookie-consent';

const MIME: Record<string, string> = {
  '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon', '.json': 'application/json', '.png': 'image/png', '.woff2': 'font/woff2', '.map': 'application/json',
  '.txt': 'text/plain', '.xml': 'text/xml',
};

/**
 * Static SPA server + the /__set-consent helper described above. The helper is
 * part of the TEST harness only; it is served from this throwaway server, never
 * from the app's own build output.
 */
function serveSpa(distDir: string): Server {
  const indexHtml = readFileSync(join(distDir, 'index.html'), 'utf8');
  return createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (url.pathname === '/__set-consent') {
      const value = url.searchParams.get('value');
      // `clear` removes the key entirely — the "never asked" state.
      const script =
        value === 'clear'
          ? `localStorage.removeItem(${JSON.stringify(CONSENT_KEY)});`
          : `localStorage.setItem(${JSON.stringify(CONSENT_KEY)}, ${JSON.stringify(value ?? '')});`;
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end(`<!doctype html><meta charset="utf-8"><body>ok<script>${script}</script></body>`);
      return;
    }
    const filePath = join(distDir, decodeURIComponent(url.pathname));
    if (url.pathname !== '/' && existsSync(filePath) && filePath.startsWith(distDir)) {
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

/** The banner is identified by its dialog label, not by a class that may change. */
const BANNER = /aria-label="Préférences de confidentialité"/;

async function main(): Promise<void> {
  loadDotenv(process.cwd());
  if (!process.env.AUTH_SECRET) throw new Error('AUTH_SECRET must be set');

  const PORT = Number(process.env.E2E_COOKIE_PORT ?? 4154);
  const SPA_PORT = Number(process.env.E2E_COOKIE_SPA_PORT ?? 4155);
  const B = `http://localhost:${PORT}`;
  const SPA = `http://localhost:${SPA_PORT}`;

  const dist = buildSpa('cookie', { VITE_GATEWAY_URL: B });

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

  const profileDir = join(process.cwd(), 'apps/web/dist-e2e/chromium-profile-cookie');
  rmSync(profileDir, { recursive: true, force: true });
  mkdirSync(profileDir, { recursive: true });
  const setConsent = (value: string) => renderDom(`${SPA}/__set-consent?value=${value}`, profileDir);

  try {
    // ======================================================================
    banner('1. First visit — the banner appears and offers both answers');
    const first = await renderDom(`${SPA}/contact`, profileDir);
    check('the banner is shown on a first visit', BANNER.test(first));
    check('it offers "Accepter"', />Accepter</.test(first));
    check('it offers "Refuser"', />Refuser</.test(first));
    check('both are real buttons, not one dismiss control', (first.match(/<button[^>]*>(Accepter|Refuser)</g) ?? []).length === 2);
    check('it links to the privacy policy', first.includes('/confidentialite'));
    check('it is announced as a dialog', /role="dialog"/.test(first));
    check('its wording is not machine-translated', /data-no-translate/.test(first.slice(first.search(BANNER) - 400)));

    // ======================================================================
    banner('2. Accepting stores the choice and the banner does not come back');
    await setConsent('accepted');
    const afterAccept = await renderDom(`${SPA}/contact`, profileDir);
    check('the banner is gone after accepting', !BANNER.test(afterAccept));
    const otherPage = await renderDom(`${SPA}/mentions-legales`, profileDir);
    check('and stays gone on another page', !BANNER.test(otherPage));

    // ======================================================================
    banner('3. Refusing is equally respected — and is not treated as consent');
    await setConsent('refused');
    const afterRefuse = await renderDom(`${SPA}/contact`, profileDir);
    check('the banner is gone after refusing too', !BANNER.test(afterRefuse));
    // The privacy page reads the SAME stored value back and displays it, which
    // proves the choice is not merely hiding the banner.
    const privacyRefused = await renderDom(`${SPA}/confidentialite`, profileDir);
    check('the privacy page reports the stored choice as "refusé"', /Votre choix actuel[\s\S]{0,120}refusé/.test(privacyRefused));
    check('a refusal is NOT reported as accepted', !/Votre choix actuel[\s\S]{0,120}>accepté</.test(privacyRefused));

    await setConsent('accepted');
    const privacyAccepted = await renderDom(`${SPA}/confidentialite`, profileDir);
    check('and an acceptance is reported as "accepté"', /Votre choix actuel[\s\S]{0,120}accepté/.test(privacyAccepted));

    // ======================================================================
    banner('4. The choice can be withdrawn');
    check('the privacy page offers a way to change the choice', /Modifier mon choix/.test(privacyAccepted));
    await setConsent('clear');
    const cleared = await renderDom(`${SPA}/contact`, profileDir);
    check('clearing the preference brings the banner back', BANNER.test(cleared));

    // ======================================================================
    banner('5. A tampered value is not honoured as consent');
    await setConsent('yes-please');
    const tampered = await renderDom(`${SPA}/contact`, profileDir);
    check('an unrecognised stored value falls back to "not asked"', BANNER.test(tampered));

    banner('Cookie banner E2E — summary');
    const allPass = Object.values(results).every(Boolean);
    for (const [k, v] of Object.entries(results)) console.log(`  ${v ? '✓' : '✗'} ${k}`);
    console.log(`\n${allPass ? '✅ COOKIE BANNER VERIFIED' : '❌ SOME CHECKS FAILED'}\n`);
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
