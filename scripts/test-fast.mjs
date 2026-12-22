#!/usr/bin/env node
/** `npm run test:fast`: every test that needs no server, database or browser, at the same time. */
import { spawn } from 'node:child_process';
import { readdirSync } from 'node:fs';

const node = process.execPath;
const scripts = readdirSync('scripts').filter((f) => f.endsWith('.test.mjs')).map((f) => `scripts/${f}`);
const parts = {
  'unit + component (vitest)': [node, ['node_modules/vitest/vitest.mjs', 'run']],
  'scripts (node:test)': [node, ['--test', ...scripts]],
  offers: [node, ['-r', './scripts/lib/register-ts.cjs', 'apps/server/src/offers-parity.e2e.ts']],
};
const startedAt = Date.now();
const codes = await Promise.all(Object.entries(parts).map(([name, [command, args]]) => new Promise((done) => {
  const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk) => { output += chunk; });
  child.on('exit', (code) => {
    const seconds = Math.round((Date.now() - startedAt) / 1000);
    console.log(`${code === 0 ? '✓' : '✗'} ${name} (${seconds}s)`);
    if (code !== 0) console.log(output);
    done(code ?? 1);
  });
})));
process.exit(codes.some(Boolean) ? 1 : 0);
