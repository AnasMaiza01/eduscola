import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { PlatformModule, loadDotenv, MigrationRunner, ProvisioningService, ControlPlaneRepo, Database } from '@eduscola/core';
import * as jwt from 'jsonwebtoken';
import { v4 as uuid } from 'uuid';
import { GatewayModule } from '../../gateway/src/gateway.module';
import { AuthService } from '../../gateway/src/auth/auth.service';

/* eslint-disable no-console */
/**
 * CMS, administration profiles and site analytics E2E (Phase 3 — cahier des
 * charges §10, §9 and §16).
 *
 * The assertions that matter most are the containment ones:
 *  - a DRAFT is never reachable from the public endpoint, by any query;
 *  - an administration profile that lacks a capability is refused, and one that
 *    predates the column is unaffected (the non-breaking guarantee);
 *  - the analytics collector cannot be turned into an error oracle or a
 *    write amplifier.
 * Everything else — CRUD, publish, history, media — is the §10 checklist.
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

const TAG = `cms-${Date.now()}`;
const SUPER_EMAIL = `${TAG}-owner@eduscola.test`;
const CONTENT_EMAIL = `${TAG}-editor@eduscola.test`;
const SUPPORT_EMAIL = `${TAG}-support@eduscola.test`;
/** A 1×1 transparent PNG — the smallest thing that is genuinely a PNG. */
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

async function main(): Promise<void> {
  loadDotenv(process.cwd());
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error('AUTH_SECRET must be set to run the cms e2e');
  const savedRateLimit = process.env.RATE_LIMIT;
  process.env.RATE_LIMIT = 'false';

  const app = await NestFactory.create(TestBackendModule, { logger: false });
  const repo = app.get(ControlPlaneRepo);
  const db = app.get(Database);
  const auth = app.get(AuthService);
  const provisioning = app.get(ProvisioningService);
  await app.get(MigrationRunner).runControlPlane();
  if (!(await repo.getTenant('acme'))) await provisioning.provisionTenant('acme', 'Acme Institute');

  await db.controlQuery(`DELETE FROM users WHERE email = ANY($1)`, [[SUPER_EMAIL, CONTENT_EMAIL, SUPPORT_EMAIL]]);
  const mk = async (email: string, profile: string | null) => {
    const id = uuid();
    await repo.insertUser(id, email, await auth.hashPassword('Owner-Password-1'), 'acme');
    await repo.setSuperAdmin(id, true);
    if (profile) await repo.setAdminProfile(id, profile);
    return jwt.sign({ userId: id, email, tenantId: 'acme', role: 'Admin', isSuperAdmin: true }, secret, {
      algorithm: 'HS256', expiresIn: 3600,
    });
  };
  // No profile at all — the pre-0033 super admin, which must keep full access.
  const legacyToken = await mk(SUPER_EMAIL, null);
  const contentToken = await mk(CONTENT_EMAIL, 'content');
  const supportToken = await mk(SUPPORT_EMAIL, 'support');

  const PORT = Number(process.env.E2E_CMS_PORT ?? 4159);
  await app.listen(PORT);
  const B = `http://localhost:${PORT}`;
  const send = async (method: string, path: string, body?: unknown, tok?: string) => {
    const r = await fetch(`${B}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: `Bearer ${tok}` } : {}) },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    return { status: r.status, body: (await r.json().catch(() => ({}))) as any };
  };

  let docId = '';
  try {
    // ======================================================================
    banner('1. §10 — content is created as a DRAFT and is not public');
    const created = await send('POST', '/admin/cms/documents', {
      kind: 'page', slug: `${TAG}-solution`, locale: 'fr', title: 'Page Solution',
      data: { 'hero.title': 'Un seul système' }, seo: { title: 'Solution', description: 'La solution EduScola' },
    }, contentToken);
    check('a content manager can create a document', created.status === 201 || created.status === 200);
    docId = created.body?.document?.id ?? '';
    check('it starts as a draft', created.body?.document?.status === 'draft');
    check('at version 1', created.body?.document?.version === 1);

    const pubList = await send('GET', `/public/cms/page?locale=fr`);
    check('the PUBLIC list does not contain the draft', !(pubList.body?.documents ?? []).some((d: any) => d.id === docId));
    const pubOne = await send('GET', `/public/cms/page/${TAG}-solution?locale=fr`);
    check('the PUBLIC single read answers null for a draft', pubOne.body?.document === null);
    const forced = await send('GET', `/public/cms/page?locale=fr&status=draft`);
    check('a caller cannot ask the public endpoint for drafts', !(forced.body?.documents ?? []).some((d: any) => d.id === docId));

    // ======================================================================
    banner('2. §10 — publish, unpublish, and edits that do not change either');
    const published = await send('POST', `/admin/cms/documents/${docId}/publish`, undefined, contentToken);
    check('publishing works', published.body?.document?.status === 'published');
    check('and stamps publishedAt', typeof published.body?.document?.publishedAt === 'string');
    const nowPublic = await send('GET', `/public/cms/page/${TAG}-solution?locale=fr`);
    check('the document is now public', nowPublic.body?.document?.slug === `${TAG}-solution`);
    check('with its data', nowPublic.body?.document?.data?.['hero.title'] === 'Un seul système');

    const edited = await send('PATCH', `/admin/cms/documents/${docId}`, {
      data: { 'hero.title': 'Un système unique' }, note: 'wording',
    }, contentToken);
    check('editing bumps the version', edited.body?.document?.version > published.body?.document?.version);
    check('editing does NOT unpublish', edited.body?.document?.status === 'published');

    const unpub = await send('POST', `/admin/cms/documents/${docId}/unpublish`, undefined, contentToken);
    check('unpublishing works', unpub.body?.document?.status === 'draft');
    check('and clears publishedAt', unpub.body?.document?.publishedAt === null);
    check('the public read goes back to null', (await send('GET', `/public/cms/page/${TAG}-solution?locale=fr`)).body?.document === null);
    await send('POST', `/admin/cms/documents/${docId}/publish`, undefined, contentToken);

    // ======================================================================
    banner('3. §10 — «historique des modifications»');
    const hist = await send('GET', `/admin/cms/documents/${docId}/revisions`, undefined, contentToken);
    const revisions = hist.body?.revisions ?? [];
    check('every save is recorded', revisions.length >= 5);
    check('newest first', revisions[0]?.version >= revisions[revisions.length - 1]?.version);
    check('the edit note is kept', revisions.some((r: any) => r.note === 'wording'));
    check('the author is attributed', revisions.every((r: any) => r.authorEmail === CONTENT_EMAIL));
    check('creation is in the history', revisions.some((r: any) => r.note === 'created'));
    check('publication is in the history', revisions.some((r: any) => r.note === 'published'));

    const v1 = revisions.find((r: any) => r.note === 'created');
    const restored = await send('POST', `/admin/cms/documents/${docId}/revisions/${v1.version}/restore`, undefined, contentToken);
    check('a past version can be restored', restored.body?.document?.data?.['hero.title'] === 'Un seul système');
    check('restoring creates a NEW version rather than rewinding', restored.body?.document?.version > revisions[0].version);
    const after = await send('GET', `/admin/cms/documents/${docId}/revisions`, undefined, contentToken);
    check('nothing is lost from the history', (after.body?.revisions ?? []).length > revisions.length);
    check('an unknown version is refused', (await send('POST', `/admin/cms/documents/${docId}/revisions/999/restore`, undefined, contentToken)).status >= 400);

    // ======================================================================
    banner('4. §12 — each language is its own document with its own SEO');
    const en = await send('POST', '/admin/cms/documents', {
      kind: 'page', slug: `${TAG}-solution`, locale: 'en', title: 'Solution page',
      data: { 'hero.title': 'One system' }, seo: { title: 'Solution', description: 'The EduScola solution' },
    }, contentToken);
    check('the same slug in another locale is a separate document', en.status < 400 && en.body?.document?.id !== docId);
    check('a duplicate (kind, slug, locale) is refused', (await send('POST', '/admin/cms/documents', {
      kind: 'page', slug: `${TAG}-solution`, locale: 'fr', title: 'dupe',
    }, contentToken)).status === 400);
    await send('POST', `/admin/cms/documents/${en.body.document.id}/publish`, undefined, contentToken);
    const frDoc = (await send('GET', `/public/cms/page/${TAG}-solution?locale=fr`)).body?.document;
    const enDoc = (await send('GET', `/public/cms/page/${TAG}-solution?locale=en`)).body?.document;
    check('the two locales carry different content', frDoc?.data?.['hero.title'] !== enDoc?.data?.['hero.title']);
    check('and their own SEO metadata', frDoc?.seo?.description !== enDoc?.seo?.description);
    check('an unknown locale falls back to fr rather than erroring', (await send('GET', `/public/cms/page/${TAG}-solution?locale=zz`)).status === 200);
    check('an unknown kind is refused', (await send('GET', '/public/cms/nonsense')).status === 400);

    // ======================================================================
    banner('5. §10 — media library');
    const up = await send('POST', '/admin/cms/media', {
      filename: 'pixel.png', mimeType: 'image/png', dataUri: PNG, alt: 'A single transparent pixel',
    }, contentToken);
    check('an image can be uploaded', up.status < 400 && typeof up.body?.media?.id === 'string');
    check('its size is computed server-side', up.body?.media?.sizeBytes > 0);
    check('the list omits the payload (it would be megabytes)', (await send('GET', '/admin/cms/media', undefined, contentToken)).body?.media?.[0]?.dataUri === undefined);
    check('the detail read includes it', (await send('GET', `/admin/cms/media/${up.body.media.id}`, undefined, contentToken)).body?.media?.dataUri?.startsWith('data:image/png') === true);
    check('alt text is mandatory', (await send('POST', '/admin/cms/media', { filename: 'x.png', mimeType: 'image/png', dataUri: PNG }, contentToken)).status === 400);
    check('a non-image mime type is refused', (await send('POST', '/admin/cms/media', { filename: 'x.exe', mimeType: 'application/octet-stream', dataUri: 'data:application/octet-stream;base64,AAAA', alt: 'x' }, contentToken)).status === 400);
    // A "PNG" whose payload is actually an SVG would be a stored-XSS vector.
    check('a dataUri that does not match its declared type is refused', (await send('POST', '/admin/cms/media', {
      filename: 'evil.png', mimeType: 'image/png', dataUri: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=', alt: 'x',
    }, contentToken)).status === 400);
    check('media can be deleted', (await send('DELETE', `/admin/cms/media/${up.body.media.id}`, undefined, contentToken)).status === 204);

    // ======================================================================
    banner('6. §9 — the seven administration profiles gate what is reachable');
    check('anonymous is 401', (await send('GET', '/admin/cms/documents')).status === 401);
    check('a "content" profile reaches the CMS', (await send('GET', '/admin/cms/documents', undefined, contentToken)).status === 200);
    check('a "support" profile does NOT', (await send('GET', '/admin/cms/documents', undefined, supportToken)).status === 403);
    check('and cannot write either', (await send('POST', '/admin/cms/documents', { kind: 'page', slug: 'x', title: 'x' }, supportToken)).status === 403);
    check('a super admin with NO profile is unaffected (non-breaking)', (await send('GET', '/admin/cms/documents', undefined, legacyToken)).status === 200);
    check('the refusal names the missing capability', /does not grant/.test((await send('GET', '/admin/cms/documents', undefined, supportToken)).body?.message ?? ''));
    // §9 gives Direction and Commercial the dashboards; Content gets analytics too.
    check('a "content" profile reaches analytics', (await send('GET', '/admin/analytics', undefined, contentToken)).status === 200);
    check('a "support" profile does not', (await send('GET', '/admin/analytics', undefined, supportToken)).status === 403);
    // The profile is read from the DATABASE, so a change takes effect at once
    // rather than at the next sign-in.
    const supportUser = await repo.getUserByEmail(SUPPORT_EMAIL);
    await repo.setAdminProfile(supportUser!.id, 'content');
    check('a profile change takes effect on the NEXT REQUEST, not the next login', (await send('GET', '/admin/cms/documents', undefined, supportToken)).status === 200);
    await repo.setAdminProfile(supportUser!.id, 'support');

    // ======================================================================
    banner('7. §16 — the analytics collector');
    const visit = `${TAG}-visit`;
    const ev = (event: string, extra: Record<string, unknown> = {}) => ({
      event, path: '/solution', visitId: visit, language: 'fr', country: 'TN',
      utmSource: 'linkedin', utmCampaign: 'rentree-2026', ...extra,
    });
    const posted = await send('POST', '/public/events', {
      events: [ev('page_view'), ev('cta_demo'), ev('form_submit', { meta: { form: 'demo' } })],
    });
    check('the collector accepts a batch anonymously', posted.status === 204);
    check('it answers 204 with no body (nothing to leak)', Object.keys(posted.body ?? {}).length === 0);
    check('a malformed batch also answers 204, never an error', (await send('POST', '/public/events', { events: [{ event: 'not-a-real-event' }] })).status === 204);
    check('an empty batch is accepted silently', (await send('POST', '/public/events', { events: [] })).status === 204);
    check('a huge batch is rejected silently rather than written', (await send('POST', '/public/events', { events: Array(60).fill(ev('page_view')) })).status === 204);
    const stored = await db.controlQuery<{ c: number }>(`SELECT count(*)::int AS c FROM site_events WHERE visit_id = $1`, [visit]);
    check('only the valid events were stored', stored[0]?.c === 3);
    const noIp = await db.controlQuery<{ c: number }>(
      `SELECT count(*)::int AS c FROM information_schema.columns WHERE table_name='site_events' AND column_name IN ('ip','ip_address','remote_addr')`,
    );
    check('the table has NO ip column, by design', noIp[0]?.c === 0);

    // ======================================================================
    banner('8. §16 — the six-metric dashboard');
    // Local date, not UTC: the events were just written by Postgres `now()`.
    // Using toISOString() here asked for yesterday between 00:00 UTC and local
    // midnight, and the assertions then matched page views left by the browser
    // suites instead of this suite's own events.
    const now = new Date();
    const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const dash = await send('GET', `/admin/analytics?from=${today}&to=${today}`, undefined, contentToken);
    const sum = dash.body?.summary;
    check('the dashboard responds', dash.status === 200 && !!sum);
    check('1. visitors', typeof sum.visitors === 'number' && sum.visitors >= 1);
    check('2. acquisition sources', Array.isArray(sum.sources) && sum.sources.some((s: any) => s.source === 'linkedin'));
    check('3. demo requests', sum.demoRequests >= 1);
    check('4. conversion rate', typeof sum.conversionRate === 'number' && sum.conversionRate > 0);
    check('5. most viewed pages', sum.topPages.some((p: any) => p.path === '/solution'));
    check('6. campaigns, ranked by conversions', sum.campaigns.some((c: any) => c.campaign === 'rentree-2026' && c.conversions >= 1));
    check('language and country are reported', sum.languages.some((l: any) => l.language === 'fr') && sum.countries.some((c: any) => c.country === 'TN'));
    check('an inverted date range is refused rather than reported as no traffic', (await send('GET', '/admin/analytics?from=2026-12-31&to=2026-01-01', undefined, contentToken)).status === 400);

    // ======================================================================
    banner('9. Editorial actions are in the platform audit trail (§9)');
    const audit = await db.controlQuery<{ action: string }>(
      `SELECT action FROM super_admin_audit WHERE actor_email = $1 ORDER BY id`, [CONTENT_EMAIL],
    );
    const actions = audit.map((a) => a.action);
    for (const a of ['cms.create', 'cms.update', 'cms.publish', 'cms.unpublish', 'cms.restore', 'cms.media.upload', 'cms.media.delete']) {
      check(`"${a}" is audited`, actions.includes(a));
    }

    // ======================================================================
    banner('10. Deletion');
    check('a document can be deleted', (await send('DELETE', `/admin/cms/documents/${docId}`, undefined, contentToken)).status === 204);
    check('its revisions go with it', (await db.controlQuery<{ c: number }>(`SELECT count(*)::int AS c FROM cms_revisions WHERE document_id = $1`, [docId]))[0]?.c === 0);
    check('and it is gone from the public site', (await send('GET', `/public/cms/page/${TAG}-solution?locale=fr`)).body?.document === null);

    banner('CMS / profiles / analytics E2E — summary');
    const allPass = Object.values(results).every(Boolean);
    for (const [k, v] of Object.entries(results)) console.log(`  ${v ? '✓' : '✗'} ${k}`);
    console.log(`\n${allPass ? '✅ CMS, PROFILES AND ANALYTICS VERIFIED' : '❌ SOME CHECKS FAILED'}\n`);
    process.exitCode = allPass ? 0 : 1;
  } finally {
    await db.controlQuery(`DELETE FROM cms_documents WHERE slug LIKE $1`, [`${TAG}%`]);
    await db.controlQuery(`DELETE FROM cms_media WHERE filename = 'pixel.png'`);
    await db.controlQuery(`DELETE FROM site_events WHERE visit_id = $1`, [`${TAG}-visit`]);
    await db.controlQuery(`DELETE FROM super_admin_audit WHERE actor_email = ANY($1)`, [[SUPER_EMAIL, CONTENT_EMAIL, SUPPORT_EMAIL]]);
    await db.controlQuery(`DELETE FROM users WHERE email = ANY($1)`, [[SUPER_EMAIL, CONTENT_EMAIL, SUPPORT_EMAIL]]);
    if (savedRateLimit === undefined) delete process.env.RATE_LIMIT;
    else process.env.RATE_LIMIT = savedRateLimit;
    await app.close();
  }
}

main()
  .then(() => process.exit(process.exitCode ?? 0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
