/**
 * How the Subscription page changes a plan (apps/web/src/utils/planChange.ts).
 * Prod feedback institut-exemple #1: a school that can pay online was sent to a
 * request reviewed by the platform owner. Run by `npm run test:unit`.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const esbuild = createRequire(import.meta.url)('esbuild');
const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const cacheDir = join(REPO, 'node_modules/.cache');
mkdirSync(cacheDir, { recursive: true });
const out = mkdtempSync(join(cacheDir, 'plan-change-'));
after(() => rmSync(out, { recursive: true, force: true }));
await esbuild.build({ entryPoints: [join(REPO, 'apps/web/src/utils/planChange.ts')], bundle: true, format: 'esm', platform: 'node', outfile: join(out, 'b.mjs'), logLevel: 'error' });
const { planChangeRoute, hasPlanOnRequest } = await import(pathToFileURL(join(out, 'b.mjs')).href);

const both = { month: true, year: true };
const none = { month: false, year: false };
const billing = (over = {}) => ({
  configured: true, prices: { starter: both, professional: both, enterprise: both }, status: null,
  interval: null, cancelAtPeriodEnd: false, linked: false, publishableKey: null, ...over,
});

test('a school that can pay online pays, without a request', () => {
  assert.equal(planChangeRoute(billing()), 'checkout');
  assert.equal(planChangeRoute(billing({ linked: true, status: 'canceled' })), 'checkout');
  assert.equal(planChangeRoute(billing({ linked: true })), 'checkout');
});

test('every status Checkout refuses goes to the billing portal', () => {
  const source = readFileSync(join(REPO, 'packages/contracts/src/billing.ts'), 'utf8');
  const live = [...source.match(/LIVE_STRIPE_STATUSES = new Set\(\[([^\]]+)\]/)[1].matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);
  assert.ok(live.includes('active'));
  for (const status of live) assert.equal(planChangeRoute(billing({ linked: true, status })), 'portal', status);
});

test('without online payment the change stays a reviewed request', () => {
  assert.equal(planChangeRoute(undefined), 'request');
  assert.equal(planChangeRoute(billing({ configured: false })), 'request');
});

test('asking is offered only for another plan with no online price', () => {
  assert.equal(hasPlanOnRequest(billing(), 'starter'), false);
  const partial = billing({ prices: { starter: both, professional: both, enterprise: none } });
  assert.equal(hasPlanOnRequest(partial, 'starter'), true);
  assert.equal(hasPlanOnRequest(partial, 'enterprise'), false);
  assert.equal(hasPlanOnRequest(undefined, 'starter'), false);
});

test('the Subscription page follows the route', () => {
  const page = readFileSync(join(REPO, 'apps/web/src/pages/SubscriptionPage.tsx'), 'utf8');
  assert.match(page, /planChangeRoute\(subscription\.billing\)/);
  assert.match(page, /onClick=\{changePlan\}/);
});
