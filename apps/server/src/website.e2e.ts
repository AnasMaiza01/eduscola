import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { createServer, Server } from 'http';
import { readFile } from 'fs/promises';
import { existsSync } from 'fs';
import { execSync } from 'child_process';
import { join, extname } from 'path';
import {
  PlatformModule,
  loadDotenv,
  MigrationRunner,
  ProvisioningService,
  ControlPlaneRepo,
  PluginRuntime,
  Database,
} from '@eduscola/core';
import studentsPlugin from '@eduscola/plugin-students';
import coursesPlugin from '@eduscola/plugin-courses';
import programsPlugin from '@eduscola/plugin-programs';
import admissionsPlugin from '@eduscola/plugin-admissions';
import blogPlugin from '@eduscola/plugin-blog';
import contactPlugin from '@eduscola/plugin-contact';
import * as jwt from 'jsonwebtoken';
import { GatewayModule } from '../../gateway/src/gateway.module';

/* eslint-disable no-console */
/**
 * Public Marketing Website (Phase 12) — end-to-end "website" suite.
 *
 * Verifies the two halves that make the public site work:
 *  1. The built React SPA is served with a history-API fallback, so every public
 *     route (/, /programs, /programs/:code, /blog, /blog/:slug, /contact, /apply,
 *     /about) returns 200 with the app shell — and the shell carries baseline SEO
 *     + Open Graph meta tags.
 *  2. The public API the pages/forms call: program + blog reads (200) and the
 *     contact + apply form submissions (201).
 */
@Module({ imports: [PlatformModule, GatewayModule] })
class TestBackendModule {}

const results: Record<string, boolean> = {};
function check(criterion: string, ok: boolean) {
  results[criterion] = ok;
  console.log(`${ok ? '✓ PASS' : '✗ FAIL'}  ${criterion}`);
}
function banner(t: string) {
  console.log('\n' + '─'.repeat(72) + `\n▶ ${t}\n` + '─'.repeat(72));
}

const MIME: Record<string, string> = {
  '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon', '.json': 'application/json', '.png': 'image/png', '.woff2': 'font/woff2', '.map': 'application/json',
};

/** Minimal static file server with SPA (history-API) fallback — mirrors nginx `try_files $uri /index.html`. */
function serveSpa(distDir: string, indexHtml: string): Server {
  return createServer(async (req, res) => {
    const urlPath = decodeURIComponent((req.url ?? '/').split('?')[0]);
    // Real files (assets) are served directly; everything else falls back to the shell.
    if (urlPath !== '/' && !urlPath.endsWith('/')) {
      const filePath = join(distDir, urlPath);
      if (existsSync(filePath) && filePath.startsWith(distDir)) {
        try {
          const body = await readFile(filePath);
          res.writeHead(200, { 'Content-Type': MIME[extname(filePath)] ?? 'application/octet-stream' });
          res.end(body);
          return;
        } catch {
          /* fall through to shell */
        }
      }
    }
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end(indexHtml);
  });
}

async function main(): Promise<void> {
  loadDotenv(process.cwd());
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error('AUTH_SECRET must be set to run the website e2e');

  // --- ensure the SPA is built ---------------------------------------------
  const distDir = join(process.cwd(), 'apps/web/dist');
  const indexPath = join(distDir, 'index.html');
  if (!existsSync(indexPath)) {
    console.log('Building the web SPA (dist/ missing)…');
    execSync('npm run build --workspace @eduscola/web', { stdio: 'inherit' });
  }
  const indexHtml = await readFile(indexPath, 'utf8');

  // --- backend --------------------------------------------------------------
  const app = await NestFactory.create(TestBackendModule, { logger: false });
  const migrations = app.get(MigrationRunner);
  const repo = app.get(ControlPlaneRepo);
  const provisioning = app.get(ProvisioningService);
  const runtime = app.get(PluginRuntime);
  const db = app.get(Database);

  await migrations.runControlPlane();
  if (!(await repo.getTenant('acme'))) await provisioning.provisionTenant('acme', 'Acme Institute');
  const plugins = [studentsPlugin, coursesPlugin, programsPlugin, admissionsPlugin, blogPlugin, contactPlugin];
  for (const p of plugins) await runtime.register(p);
  for (const p of plugins) {
    await repo.grantEntitlement('acme', p.manifest.entitlement);
    await runtime.enableForTenant('acme', p.manifest.id);
  }
  await db.tenantQueryForTenant('acme', 'DELETE FROM blog__post');
  await db.tenantQueryForTenant('acme', 'DELETE FROM contact__inquiry');
  await db.tenantQueryForTenant('acme', 'DELETE FROM programs__program');
  await db.tenantQueryForTenant('acme', 'DELETE FROM admissions__applicant');
  await repo.updateSubscription('acme', 'enterprise');

  const admin = jwt.sign({ userId: 'admin-acme', email: 'admin@acme.test', tenantId: 'acme', role: 'Admin' }, secret, { algorithm: 'HS256', expiresIn: 3600 });

  const API_PORT = Number(process.env.E2E_WEBSITE_API_PORT ?? 4120);
  const WEB_PORT = Number(process.env.E2E_WEBSITE_WEB_PORT ?? 4121);
  await app.listen(API_PORT);
  const API = `http://localhost:${API_PORT}`;

  const send = async (method: string, path: string, opts: { tok?: string; tenant?: string; body?: unknown } = {}) => {
    const r = await fetch(`${API}${path}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(opts.tok ? { Authorization: `Bearer ${opts.tok}` } : {}),
        ...(opts.tenant ? { 'X-Tenant-Code': opts.tenant } : {}),
      },
      ...(opts.body !== undefined ? { body: JSON.stringify(opts.body) } : {}),
    });
    return { status: r.status, ok: r.ok, body: (await r.json().catch(() => ({}))) as any };
  };

  // Seed content the public pages read.
  await send('POST', '/programs', { tok: admin, body: { name: 'Computer Science', code: 'cs', description: 'CS track', durationYears: 3 } });
  const seededPost = await send('POST', '/blog/posts', { tok: admin, body: { title: 'Welcome', content: 'Hello world', excerpt: 'Intro', publishedAt: '2020-01-01T00:00:00.000Z' } });
  const slug = seededPost.body.post?.slug ?? 'welcome';

  // --- SPA static server ----------------------------------------------------
  const web = serveSpa(distDir, indexHtml);
  await new Promise<void>((resolve) => web.listen(WEB_PORT, resolve));
  const WEB = `http://localhost:${WEB_PORT}`;
  const getHtml = async (path: string) => {
    const r = await fetch(`${WEB}${path}`);
    return { status: r.status, html: await r.text() };
  };

  // ==========================================================================
  banner('1. Public pages load (SPA shell, 200)');
  for (const path of ['/', '/programs', '/programs/cs', '/blog', `/blog/${slug}`, '/contact', '/apply', '/about']) {
    const r = await getHtml(path);
    check(`GET ${path} → 200 + app shell`, r.status === 200 && r.html.includes('<div id="root"'));
  }

  // ==========================================================================
  banner('2. SEO / Open Graph tags present in the served shell');
  const home = await getHtml('/');
  check('shell has a <title>', /<title>[^<]+<\/title>/.test(home.html));
  check('shell has meta description', /<meta[^>]+name="description"/.test(home.html));
  check('shell has og:title', /<meta[^>]+property="og:title"/.test(home.html));
  check('shell has og:type', /<meta[^>]+property="og:type"/.test(home.html));
  check('shell has twitter:card', /<meta[^>]+name="twitter:card"/.test(home.html));
  check('shell has viewport meta', /<meta[^>]+name="viewport"/.test(home.html));

  // ==========================================================================
  banner('3. Public data APIs the pages call (200)');
  check('GET /public/programs → 200 with the program', (await send('GET', '/public/programs', { tenant: 'acme' })).body.programs?.length === 1);
  check('GET /public/programs/cs → 200', (await send('GET', '/public/programs/cs', { tenant: 'acme' })).ok);
  check('GET /blog/posts → 200 with published post', (await send('GET', '/blog/posts', { tenant: 'acme' })).body.posts?.length === 1);
  check(`GET /blog/posts/${slug} → 200`, (await send('GET', `/blog/posts/${slug}`, { tenant: 'acme' })).ok);

  // ==========================================================================
  banner('4. Form submissions (201)');
  const contact = await send('POST', '/contact', { tenant: 'acme', body: { name: 'Jane', email: 'jane@example.com', subject: 'Hi', message: 'Question about admissions' } });
  check('POST /contact (contact form) → 201', contact.status === 201);
  const apply = await send('POST', '/applicants/public', { body: { tenantId: 'acme', firstName: 'Sam', lastName: 'Lee', email: 'sam@example.com', programId: 'cs' } });
  check('POST /applicants/public (apply form) → 201', apply.status === 201);

  // ==========================================================================
  banner('Public Marketing Website — WEBSITE E2E');
  const allPass = Object.values(results).every(Boolean);
  for (const [k, v] of Object.entries(results)) console.log(`  ${v ? '✓' : '✗'} ${k}`);
  console.log(`\n${allPass ? '✅ WEBSITE E2E VERIFIED' : '❌ SOME CHECKS FAILED'}\n`);

  web.close();
  await app.close();
  process.exit(allPass ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
