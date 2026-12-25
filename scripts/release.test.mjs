import assert from 'node:assert/strict';
import { test } from 'node:test';
import { strandedSettings, violations } from '../deploy/release/release.mjs';

const root = '/root/eduscola-prod';
const editable = ['/root/eduscola/eduscola2', '/root/eduscola2-pwa'];
const resolve = (p) => p.replace(/^\/root\/eduscola2(?=\/|$)/, '/root/eduscola/eduscola2').replace(/^\/root\/eduscola-prod\/current/, '/root/eduscola-prod/releases/r1');
const good = {
  apps: [{ name: 'p', cwd: `${root}/current`, env: { EDUSCOLA_ENV_FILE: '/root/.config/eduscola2/production.env' } }],
  running: [{ name: 'p', cwd: `${root}/releases/r1` }],
  jobs: [{ file: 'cron', text: `#!/bin/sh\n# once in /root/eduscola2/scripts/x.sh\n${root}/current/scripts/x.sh\n/root/eduscola2-prod.config.cjs\n` }],
  editable, root, resolve,
};

test('production on a release: nothing to report', () => assert.deepEqual(violations(good), []));

test('the link that made a checkout look like production is seen through', () => {
  const found = violations({ ...good, apps: [{ name: 'p', cwd: '/root/eduscola2', env: {} }], running: [{ name: 'p', cwd: '/root/eduscola/eduscola2' }], jobs: [{ file: 'cron', text: '/root/eduscola2/scripts/x.sh >> /var/log/x 2>&1' }] });
  assert.equal(found.length, 4);
  assert.match(found[3], /cron: runs \/root\/eduscola2\/scripts\/x\.sh/);
});

test('settings only PM2 or the development .env knew are carried over, shell noise is not', () => {
  const s = strandedSettings({ configured: { AUTH_SECRET: 'a' }, dotenv: new Map([['AUTH_SECRET', 'dev'], ['STRIPE_SECRET_KEY', 's']]), running: { AUTH_SECRET: 'a', YEAR_SCHEMAS: 'true', PAGER: 'less', LOG_X: 'undefined' }, usedInCode: new Set(['YEAR_SCHEMAS', 'AUTH_SECRET', 'LOG_X']) });
  assert.deepEqual([...s], [['STRIPE_SECRET_KEY', 's'], ['YEAR_SCHEMAS', 'true']]);
});
