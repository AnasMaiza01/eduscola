// node --test scripts/check-node-runtime.test.mjs  (npm run test:deploy-preflight)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { evaluate, satisfies, parseVersion } from './check-node-runtime.mjs';

const engines = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).engines.node;
const target = readFileSync(new URL('../.nvmrc', import.meta.url), 'utf8').trim();

test('the declared range and the .nvmrc target agree', () => {
  assert.equal(satisfies(`${target}.0.0`, engines), true, `.nvmrc ${target} must satisfy engines '${engines}'`);
});

test('range parsing: caret, >=, alternatives', () => {
  assert.deepEqual(parseVersion('v24.22.0'), [24, 22, 0]);
  assert.equal(satisfies('22.12.0', '^22.12.0 || >=24.0.0'), true);
  assert.equal(satisfies('22.11.9', '^22.12.0 || >=24.0.0'), false);
  assert.equal(satisfies('23.1.0', '^22.12.0 || >=24.0.0'), false);
  assert.equal(satisfies('24.22.0', '^22.12.0 || >=24.0.0'), true);
  assert.equal(satisfies('26.0.0', '^22.12.0 || >=24.0.0'), true);
  assert.equal(satisfies('20.19.6', '^22.12.0 || >=24.0.0'), false);
  assert.throws(() => satisfies('20.0.0', '~20.1'));
});

test('Node 24 for both deploy and app → ok, no warning', () => {
  const r = evaluate({ engines, target, deployNode: '24.22.0', appNode: '24.22.0', allowUnsupported: false });
  assert.equal(r.ok, true);
  assert.deepEqual(r.warnings, []);
});

test('Node 22 LTS is supported but warns that 24 is the target', () => {
  const r = evaluate({ engines, target, deployNode: '22.23.3', appNode: '22.23.3', allowUnsupported: false });
  assert.equal(r.ok, true);
  assert.match(r.warnings.join('\n'), /target is Node 24/);
});

test('today\'s server (Node 20.19.6) fails with an actionable error', () => {
  const r = evaluate({ engines, target, deployNode: '20.19.6', appNode: '20.19.6', allowUnsupported: false });
  assert.equal(r.ok, false);
  assert.match(r.errors.join('\n'), /Node 20\.19\.6, outside the supported range/);
});

test('ALLOW_UNSUPPORTED_NODE=1 downgrades Node 20.19 to a warning…', () => {
  const r = evaluate({ engines, target, deployNode: '20.19.6', appNode: '20.19.6', allowUnsupported: true });
  assert.equal(r.ok, true);
  assert.match(r.warnings.join('\n'), /continuing because ALLOW_UNSUPPORTED_NODE=1/);
});

test('…but never below Prisma\'s own floor', () => {
  const r = evaluate({ engines, target, deployNode: '20.18.0', appNode: '20.18.0', allowUnsupported: true });
  assert.equal(r.ok, false);
});

test('different majors for build and run always fail (native module ABI), even with the override', () => {
  const r = evaluate({ engines, target, deployNode: '24.22.0', appNode: '20.19.6', allowUnsupported: true });
  assert.equal(r.ok, false);
  assert.equal(r.abiMismatch, true);
  assert.match(r.errors.join('\n'), /different majors/);
});

test('an app that is not running yet is not checked (first start)', () => {
  const r = evaluate({ engines, target, deployNode: '24.22.0', appNode: null, allowUnsupported: false });
  assert.equal(r.ok, true);
});
