import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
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
import blogPlugin from '@eduscola/plugin-blog';
import contactPlugin from '@eduscola/plugin-contact';
import * as jwt from 'jsonwebtoken';
import { GatewayModule } from '../../gateway/src/gateway.module';

/* eslint-disable no-console */
/**
 * Public Marketing Website (Phase 12) end-to-end suite.
 *
 * Exercises the PUBLIC (no-token, tenant-by-X-Tenant-Code) marketing surfaces and
 * their Admin counterparts:
 *  - Blog CMS: admin CRUD (drafts + published), public list (published only),
 *    public slug detail + view counter, duplicate-slug 409, feature gate (blog is
 *    an ENTERPRISE feature — starter tenant blocked from admin CRUD).
 *  - Contact: public submission (@Public), admin inbox list + status/reply update.
 *  - Public programs: list + detail-by-code.
 *  - Tenant isolation (acme's published post / inquiry never leak to globex).
 *  - Auth (admin routes 401 without a token; public routes work without one).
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

async function main(): Promise<void> {
  loadDotenv(process.cwd());
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error('AUTH_SECRET must be set to run the marketing e2e');

  const app = await NestFactory.create(TestBackendModule, { logger: false });
  const migrations = app.get(MigrationRunner);
  const repo = app.get(ControlPlaneRepo);
  const provisioning = app.get(ProvisioningService);
  const runtime = app.get(PluginRuntime);
  const db = app.get(Database);

  await migrations.runControlPlane();
  for (const [id, name] of [
    ['acme', 'Acme Institute'],
    ['globex', 'Globex Academy'],
  ] as const) {
    if (!(await repo.getTenant(id))) await provisioning.provisionTenant(id, name);
  }
  const plugins = [studentsPlugin, coursesPlugin, programsPlugin, blogPlugin, contactPlugin];
  for (const p of plugins) await runtime.register(p);
  for (const t of ['acme', 'globex']) {
    for (const p of plugins) {
      await repo.grantEntitlement(t, p.manifest.entitlement);
      await runtime.enableForTenant(t, p.manifest.id);
    }
    await db.tenantQueryForTenant(t, `DELETE FROM blog__post`);
    await db.tenantQueryForTenant(t, `DELETE FROM contact__inquiry`);
    await db.tenantQueryForTenant(t, `DELETE FROM programs__program`);
    await repo.updateSubscription(t, 'starter');
  }

  const adminToken = (tenantId: string) =>
    jwt.sign({ userId: `admin-${tenantId}`, email: `admin@${tenantId}.test`, tenantId, role: 'Admin' }, secret, { algorithm: 'HS256', expiresIn: 3600 });
  const acme = adminToken('acme');
  const globex = adminToken('globex');

  const PORT = Number(process.env.E2E_MARKETING_PORT ?? 4110);
  await app.listen(PORT);
  const B = `http://localhost:${PORT}`;
  // Admin call: Authorization only. Public call: X-Tenant-Code header, no token.
  const send = async (method: string, path: string, opts: { tok?: string; tenant?: string; body?: unknown } = {}) => {
    const r = await fetch(`${B}${path}`, {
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

  const past = '2020-01-01T00:00:00.000Z';
  const future = '2999-01-01T00:00:00.000Z';

  // ==========================================================================
  banner('1. Blog + contact feature gate (enterprise) — starter tenant blocked');
  check('starter acme: admin GET /blog/admin/posts → 403', (await send('GET', '/blog/admin/posts', { tok: acme })).status === 403);
  check('starter acme: admin POST /blog/posts → 403', (await send('POST', '/blog/posts', { tok: acme, body: { title: 'x', content: 'y' } })).status === 403);
  check('starter acme: admin GET /contact/inquiries → 403', (await send('GET', '/contact/inquiries', { tok: acme })).status === 403);
  // Upgrade both tenants to enterprise (unlocks blog + contact) for the rest of the suite.
  await send('PUT', '/subscription', { tok: acme, body: { tier: 'enterprise' } });
  await send('PUT', '/subscription', { tok: globex, body: { tier: 'enterprise' } });
  check('after upgrade: admin GET /blog/admin/posts → 200', (await send('GET', '/blog/admin/posts', { tok: acme })).ok);

  // ==========================================================================
  banner('2. Blog admin CRUD + public read + view counter');
  const draft = await send('POST', '/blog/posts', { tok: acme, body: { title: 'Draft Post', content: 'Not live yet' } });
  check('create draft (no publishedAt) → 200 with slug', draft.ok && draft.body.post?.slug === 'draft-post' && draft.body.post?.publishedAt === null);
  const pub = await send('POST', '/blog/posts', { tok: acme, body: { title: 'Welcome to Acme', content: 'Hello world', excerpt: 'Intro', publishedAt: past, tags: ['news'] } });
  check('create published post → 200', pub.ok && pub.body.post?.slug === 'welcome-to-acme');
  const future1 = await send('POST', '/blog/posts', { tok: acme, body: { title: 'Future Post', content: 'Scheduled', publishedAt: future } });
  check('create future-dated post → 200 (scheduled, not yet public)', future1.ok);

  const dup = await send('POST', '/blog/posts', { tok: acme, body: { title: 'Welcome to Acme', content: 'dupe' } });
  check('duplicate slug → 409', dup.status === 409);

  const adminList = await send('GET', '/blog/admin/posts', { tok: acme });
  check('admin list shows ALL 3 posts (drafts + scheduled + published)', Array.isArray(adminList.body.posts) && adminList.body.posts.length === 3);

  const pubList = await send('GET', '/blog/posts', { tenant: 'acme' });
  check('PUBLIC list (no token) shows ONLY the 1 published post', pubList.ok && pubList.body.posts.length === 1 && pubList.body.posts[0].slug === 'welcome-to-acme');

  const pubTag = await send('GET', '/blog/posts?tag=news', { tenant: 'acme' });
  check('PUBLIC list ?tag=news filters → 1', pubTag.body.posts?.length === 1);

  const draftSlug = await send('GET', '/blog/posts/draft-post', { tenant: 'acme' });
  check('PUBLIC getBySlug on a DRAFT → 404', draftSlug.status === 404);

  const detail1 = await send('GET', '/blog/posts/welcome-to-acme', { tenant: 'acme' });
  check('PUBLIC getBySlug published → 200 and bumps view to 1', detail1.ok && detail1.body.post?.views === 1);
  const detail2 = await send('GET', '/blog/posts/welcome-to-acme', { tenant: 'acme' });
  check('PUBLIC getBySlug again → view counter now 2', detail2.body.post?.views === 2);

  const postId = pub.body.post.id;
  const upd = await send('PATCH', `/blog/posts/${postId}`, { tok: acme, body: { title: 'Welcome to Acme (Updated)' } });
  check('admin PATCH post → 200, title updated', upd.ok && upd.body.post?.title === 'Welcome to Acme (Updated)');
  check('admin DELETE draft → 200', (await send('DELETE', `/blog/posts/${draft.body.post.id}`, { tok: acme })).ok);
  check('admin list now shows 2 posts', (await send('GET', '/blog/admin/posts', { tok: acme })).body.posts.length === 2);

  // ==========================================================================
  banner('3. Contact — public submission + admin inbox');
  const inq = await send('POST', '/contact', { tenant: 'acme', body: { name: 'Jane Prospect', email: 'jane@example.com', subject: 'Enrollment', message: 'Tell me more' } });
  check('PUBLIC POST /contact (no token) → 2xx with status "new"', inq.ok && inq.body.inquiry?.status === 'new');
  check('PUBLIC POST /contact missing email → 400', (await send('POST', '/contact', { tenant: 'acme', body: { name: 'No Email', message: 'hi' } })).status === 400);

  check('admin GET /contact/inquiries without token → 401', (await send('GET', '/contact/inquiries')).status === 401);
  const inbox = await send('GET', '/contact/inquiries', { tok: acme });
  check('admin GET /contact/inquiries → the 1 inquiry', inbox.ok && inbox.body.inquiries?.length === 1);
  const inqId = inbox.body.inquiries[0].id;
  const replied = await send('PATCH', `/contact/inquiries/${inqId}`, { tok: acme, body: { status: 'replied', reply: 'We will be in touch!' } });
  check('admin PATCH inquiry → status replied + reply saved', replied.ok && replied.body.inquiry?.status === 'replied' && replied.body.inquiry?.reply === 'We will be in touch!');
  check('admin GET ?status=new → 0 after reply', (await send('GET', '/contact/inquiries?status=new', { tok: acme })).body.inquiries.length === 0);
  check('admin DELETE inquiry → 204', (await send('DELETE', `/contact/inquiries/${inqId}`, { tok: acme })).status === 204);

  // ==========================================================================
  banner('4. Public programs (list + detail by code)');
  await send('POST', '/programs', { tok: acme, body: { name: 'Computer Science', code: 'cs', description: 'CS track', durationYears: 3 } });
  const progList = await send('GET', '/public/programs', { tenant: 'acme' });
  check('PUBLIC GET /public/programs (no token) → the program', progList.ok && progList.body.programs?.length === 1 && progList.body.programs[0].code === 'cs');
  const progDetail = await send('GET', '/public/programs/cs', { tenant: 'acme' });
  check('PUBLIC GET /public/programs/cs → program by code', progDetail.ok && progDetail.body.program?.name === 'Computer Science');
  check('PUBLIC GET /public/programs/nope → 404', (await send('GET', '/public/programs/nope', { tenant: 'acme' })).status === 404);

  // ==========================================================================
  banner('5. Tenant isolation (globex sees none of acme\'s content)');
  check('globex PUBLIC blog list → empty', (await send('GET', '/blog/posts', { tenant: 'globex' })).body.posts.length === 0);
  check('globex PUBLIC getBySlug acme post → 404', (await send('GET', '/blog/posts/welcome-to-acme', { tenant: 'globex' })).status === 404);
  check('globex PUBLIC programs list → empty', (await send('GET', '/public/programs', { tenant: 'globex' })).body.programs.length === 0);
  check('globex admin contact inbox → empty (acme inquiry not leaked)', (await send('GET', '/contact/inquiries', { tok: globex })).body.inquiries.length === 0);

  // ==========================================================================
  banner('6. Auth + tenant resolution');
  check('admin GET /blog/admin/posts without token → 401', (await send('GET', '/blog/admin/posts')).status === 401);
  check('PUBLIC blog list without X-Tenant-Code / env → 400 (ambiguous tenant)', (await send('GET', '/blog/posts')).status === 400);
  check('PUBLIC blog list WITH X-Tenant-Code → 200', (await send('GET', '/blog/posts', { tenant: 'acme' })).ok);

  // ==========================================================================
  banner('Public Marketing Website — E2E');
  const allPass = Object.values(results).every(Boolean);
  for (const [k, v] of Object.entries(results)) console.log(`  ${v ? '✓' : '✗'} ${k}`);
  console.log(`\n${allPass ? '✅ MARKETING E2E VERIFIED' : '❌ SOME CHECKS FAILED'}\n`);

  await app.close();
  process.exit(allPass ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
