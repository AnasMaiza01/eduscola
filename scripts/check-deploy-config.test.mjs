// node --test scripts/check-deploy-config.test.mjs  (npm run test:deploy-preflight)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { evaluate } from './check-deploy-config.mjs';

const PROD = { PUBLIC_DOMAIN: 'eduscola.net', TENANT_SUBDOMAINS: 'true' };
const base = { config: PROD, running: PROD, shell: {}, baseDomain: 'eduscola.net' };

test('today\'s production: PM2 file and running process agree → ok, values from the running process', () => {
  const r = evaluate(base);
  assert.equal(r.ok, true);
  assert.deepEqual(r.effective, PROD);
  assert.equal(r.source.PUBLIC_DOMAIN, 'running pm2 process');
  assert.deepEqual(r.warnings, []);
});

test('an empty .env PUBLIC_DOMAIN is not an input at all (it is the dev stack\'s) — no false mismatch', () => {
  // The old deploy.sh compared the PM2 value against .env and warned on every run.
  // .env never reaches this decision, so the same inputs stay clean.
  assert.equal(evaluate(base).ok, true);
});

test('the first start (no running process) takes the PM2 file', () => {
  const r = evaluate({ ...base, running: null });
  assert.equal(r.ok, true);
  assert.match(r.source.PUBLIC_DOMAIN, /ecosystem file/);
});

test('an ecosystem-file edit that was never applied fails: restart --update-env would keep the old value', () => {
  const r = evaluate({ ...base, config: { ...PROD, TENANT_SUBDOMAINS: 'false' } });
  assert.equal(r.ok, false);
  assert.match(r.errors.join('\n'), /TENANT_SUBDOMAINS: the PM2 file says 'false' but the running process has 'true'/);
});

test('a missing PUBLIC_DOMAIN fails (prod would fall back to the dev .env\'s empty value)', () => {
  const none = { TENANT_SUBDOMAINS: 'true' };
  const r = evaluate({ ...base, config: none, running: none });
  assert.equal(r.ok, false);
  assert.match(r.errors.join('\n'), /PUBLIC_DOMAIN is empty/);
});

test('a domain the SPA is not built for fails', () => {
  const other = { ...PROD, PUBLIC_DOMAIN: 'eduscola.com' };
  const r = evaluate({ ...base, config: other, running: other });
  assert.equal(r.ok, false);
  assert.match(r.errors.join('\n'), /'eduscola.com' but this deploy builds the SPA for 'eduscola.net'/);
});

test('domain comparison ignores case and stray dots', () => {
  const dotted = { ...PROD, PUBLIC_DOMAIN: '.EduScola.net.' };
  assert.equal(evaluate({ ...base, config: dotted, running: dotted }).ok, true);
});

test('a deliberate TENANT_SUBDOMAINS=false export wins (it reaches the app too) but warns', () => {
  const r = evaluate({ ...base, shell: { TENANT_SUBDOMAINS: 'false' } });
  assert.equal(r.ok, true);
  assert.equal(r.effective.TENANT_SUBDOMAINS, 'false');
  assert.match(r.warnings.join('\n'), /overriding the PM2 file's 'true'/);
});

test('a non-boolean TENANT_SUBDOMAINS fails', () => {
  const r = evaluate({ ...base, shell: { TENANT_SUBDOMAINS: 'yes' } });
  assert.equal(r.ok, false);
  assert.match(r.errors.join('\n'), /must be 'true' or 'false'/);
});

test('no ecosystem entry for the app fails', () => {
  const r = evaluate({ ...base, config: null, running: null });
  assert.equal(r.ok, false);
});

test('CLI: reads a fixture ecosystem file, prints only the flag on stdout, and never echoes other env', () => {
  const dir = mkdtempSync(join(tmpdir(), 'deploy-config-'));
  try {
    const conf = join(dir, 'fixture.config.cjs');
    // An app name pm2 cannot know, so the "running" lookup finds nothing and the file decides.
    writeFileSync(conf, `module.exports = { apps: [{ name: 'fixture-app-not-in-pm2', env: { PUBLIC_DOMAIN: 'eduscola.net', TENANT_SUBDOMAINS: 'true', AUTH_SECRET: 'must-not-be-printed' } }] };`);
    const run = (extraEnv = {}) =>
      execFileSync(process.execPath, ['scripts/check-deploy-config.mjs', '--pm2-config', conf, '--app', 'fixture-app-not-in-pm2', '--base-domain', 'eduscola.net', '--print', 'tenant-subdomains'], {
        env: { PATH: process.env.PATH, ...extraEnv },
        stdio: ['ignore', 'pipe', 'pipe'],
      }).toString();
    assert.equal(run(), 'true\n');
    let failed = null;
    try {
      execFileSync(process.execPath, ['scripts/check-deploy-config.mjs', '--pm2-config', conf, '--app', 'fixture-app-not-in-pm2', '--base-domain', 'eduscola.com'], {
        env: { PATH: process.env.PATH }, stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (e) {
      failed = e;
    }
    assert.ok(failed, 'a wrong base domain must exit non-zero');
    assert.equal(failed.status, 1);
    assert.doesNotMatch(String(failed.stderr) + String(failed.stdout), /must-not-be-printed/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
