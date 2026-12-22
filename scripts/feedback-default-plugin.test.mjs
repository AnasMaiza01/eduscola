// Feedback is available to every school on every plan: it must be provisioned
// by default (new schools) and backfilled (existing schools).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('new schools get the feedback plugin by default', () => {
  const src = readFileSync('apps/core/src/plugins/plugin-runtime.service.ts', 'utf8');
  const set = src.match(/const DEFAULT_TENANT_PLUGIN_IDS = new Set\(\[([^\]]*)\]\)/);
  assert.ok(set, 'DEFAULT_TENANT_PLUGIN_IDS not found');
  assert.match(set[1], /'feedback'/);
});

test('feedback has no subscription-tier gate', () => {
  const src = readFileSync('packages/contracts/src/subscription.ts', 'utf8');
  assert.doesNotMatch(src, /'feedback'/);
  const ctl = readFileSync('apps/gateway/src/feedback/feedback.controller.ts', 'utf8');
  assert.doesNotMatch(ctl, /@Feature\(/);
});

test('a control-plane migration enables feedback for existing schools, idempotently', () => {
  const sql = readFileSync('prisma/control/migrations/20261222120000_feedback_every_school/migration.sql', 'utf8');
  assert.match(sql, /INSERT INTO plugin_installations/);
  assert.match(sql, /ON CONFLICT \(tenant_id, plugin_id\)/);
  assert.match(sql, /p\.id = 'feedback'/);
});
