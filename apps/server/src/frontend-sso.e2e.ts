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
 * Frontend SSO E2E — verifies the LOGIN PAGE's SSO buttons in a REAL rendered
 * DOM (system chromium, headless):
 *
 *  1. SPA built with VITE_SSO_GOOGLE/VITE_SSO_MICROSOFT=true → both "Sign in
 *     with …" buttons render on /login, each linking to the gateway's
 *     /auth/sso/<provider> route.
 *  2. SPA built WITHOUT the flags → the buttons (and the "or continue with"
 *     divider) are absent — the feature stays fully opt-in.
 *  3. The redirect the buttons trigger: following each button's actual href
 *     against the live gateway 302s to the provider's authorize URL (mocked
 *     locally, as in sso.e2e) carrying client_id + redirect_uri + state.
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

/**
 * Render a URL in headless chromium and return the final DOM (after JS +
 * network settle). MUST stay async: the SPA + gateway run in THIS process, so
 * a sync spawn would freeze the event loop and deadlock the page load.
 */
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

/** Build the SPA into dist-e2e/<name> with the given VITE_* env. */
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

  const PORT = Number(process.env.E2E_FSSO_PORT ?? 4140);
  const MOCK_PORT = Number(process.env.E2E_FSSO_MOCK_PORT ?? 4141);
  const SPA_ON_PORT = Number(process.env.E2E_FSSO_SPA_ON_PORT ?? 4142);
  const SPA_OFF_PORT = Number(process.env.E2E_FSSO_SPA_OFF_PORT ?? 4143);
  const B = `http://localhost:${PORT}`;
  const MOCK = `http://localhost:${MOCK_PORT}`;

  // --- build both SPA variants (slow part first) -----------------------------
  const onDir = buildSpa('sso-on', {
    VITE_GATEWAY_URL: B,
    VITE_SSO_GOOGLE: 'true',
    VITE_SSO_MICROSOFT: 'true',
  });
  const offDir = buildSpa('sso-off', {
    VITE_GATEWAY_URL: B,
    VITE_SSO_GOOGLE: undefined,
    VITE_SSO_MICROSOFT: undefined,
  });

  // --- mock OAuth provider (both providers point here, as in sso.e2e) --------
  const mock: Server = createServer((req, res) => {
    if (req.url?.startsWith('/authorize')) {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end('<html>mock provider consent page</html>');
    } else {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise<void>((r) => mock.listen(MOCK_PORT, r));

  process.env.GOOGLE_CLIENT_ID = 'fsso-google-client';
  process.env.GOOGLE_CLIENT_SECRET = 'fsso-secret';
  process.env.GOOGLE_AUTH_URL = `${MOCK}/authorize`;
  process.env.MICROSOFT_CLIENT_ID = 'fsso-ms-client';
  process.env.MICROSOFT_CLIENT_SECRET = 'fsso-secret';
  process.env.MICROSOFT_AUTH_URL = `${MOCK}/authorize`;
  const app = await NestFactory.create(TestBackendModule, { logger: false });
  // The real gateway enables CORS in main.ts's bootstrap, which this in-process
  // harness bypasses — without it the browser blocks every SPA → gateway fetch.
  app.enableCors({
    origin: [`http://localhost:${SPA_ON_PORT}`, `http://localhost:${SPA_OFF_PORT}`],
    credentials: true,
    allowedHeaders: ['Authorization', 'Content-Type', 'X-Tenant-Code', 'X-Academic-Year', 'X-Correlation-Id'],
  });
  await app.get(MigrationRunner).runControlPlane();
  await app.listen(PORT);

  const spaOn = serveSpa(onDir);
  const spaOff = serveSpa(offDir);
  await new Promise<void>((r) => spaOn.listen(SPA_ON_PORT, r));
  await new Promise<void>((r) => spaOff.listen(SPA_OFF_PORT, r));

  const profileDir = join(process.cwd(), 'apps/web/dist-e2e/chromium-profile-sso');
  rmSync(profileDir, { recursive: true, force: true });
  mkdirSync(profileDir, { recursive: true });

  // ==========================================================================
  banner('1. Flags ON — both SSO buttons render on /login with correct targets');
  // The app opens in French; these checks read the English source texts.
  const domOn = await renderDom(`http://localhost:${SPA_ON_PORT}/login?lang=en`, profileDir);
  check('"Sign in with Google" button renders', domOn.includes('Sign in with Google'));
  check('"Sign in with Microsoft" button renders', domOn.includes('Sign in with Microsoft'));
  check('the "or continue with" divider renders', /or continue with/i.test(domOn));
  const googleHref = new RegExp(`href="(${B}/auth/sso/google[^"]*)"`).exec(domOn)?.[1];
  const msHref = new RegExp(`href="(${B}/auth/sso/microsoft[^"]*)"`).exec(domOn)?.[1];
  check('Google button links to the gateway /auth/sso/google', !!googleHref);
  check('Microsoft button links to the gateway /auth/sso/microsoft', !!msHref);
  check('buttons appear on the login form (below the password field)', domOn.indexOf('type="password"') < domOn.indexOf('Sign in with Google'));

  // ==========================================================================
  banner('2. Flags OFF — the buttons are hidden');
  const domOff = await renderDom(`http://localhost:${SPA_OFF_PORT}/login?lang=en`, profileDir);
  check('login form still renders (password field present)', domOff.includes('type="password"'));
  check('no "Sign in with Google" button', !domOff.includes('Sign in with Google'));
  check('no "Sign in with Microsoft" button', !domOff.includes('Sign in with Microsoft'));
  check('no "or continue with" divider', !/or continue with/i.test(domOff));

  // ==========================================================================
  banner('3. Clicking through — each button href 302s to the provider');
  for (const [name, href] of [['google', googleHref], ['microsoft', msHref]] as const) {
    if (!href) continue;
    const res = await fetch(href, { redirect: 'manual' });
    const loc = res.headers.get('location') ?? '';
    check(`${name}: gateway 302s to the provider authorize URL`, res.status === 302 && loc.startsWith(`${MOCK}/authorize`));
    check(
      `${name}: authorize URL carries client_id + redirect_uri + state`,
      /client_id=/.test(loc) && /redirect_uri=/.test(loc) && /state=/.test(loc),
    );
  }

  // ==========================================================================
  banner('Frontend SSO E2E — summary');
  const allPass = Object.values(results).every(Boolean);
  for (const [k, v] of Object.entries(results)) console.log(`  ${v ? '✓' : '✗'} ${k}`);
  console.log(`\n${allPass ? '✅ FRONTEND SSO E2E VERIFIED' : '❌ SOME CHECKS FAILED'}\n`);

  mock.close();
  spaOn.close();
  spaOff.close();
  await app.close();
  process.exit(allPass ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
