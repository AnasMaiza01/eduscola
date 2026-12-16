#!/usr/bin/env node
/**
 * Import every plugin the combined server registers and validate its manifest.
 * Does not open PostgreSQL and does not boot Nest.
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(root, 'package.json'));
require('ts-node').register({
  transpileOnly: true,
  compilerOptions: { module: 'commonjs', esModuleInterop: true },
});
require('tsconfig-paths').register();

const { validateManifest } = require('@eduscola/contracts');

function pluginSpecs(file) {
  const source = readFileSync(path.join(root, file), 'utf8');
  return [...source.matchAll(/from '(@eduscola\/plugin-[^']+)'/g)].map((match) => match[1]);
}

const dev = pluginSpecs('apps/server/src/dev.ts');
const main = pluginSpecs('apps/server/src/main.ts');
const missing = dev.filter((spec) => !main.includes(spec));
const extra = main.filter((spec) => !dev.includes(spec));
if (missing.length || extra.length) {
  console.error('plugin lists differ', { missing, extra });
  process.exit(1);
}

let failed = 0;
for (const spec of dev) {
  const loaded = require(spec);
  const plugin = loaded.default ?? loaded;
  const result = validateManifest(plugin.manifest);
  if (!result.valid) {
    failed += 1;
    console.error(spec, result.errors);
  } else {
    console.log(`ok ${result.manifest.id} ${result.manifest.version}`);
  }
}
if (failed) process.exit(1);
console.log(`validated ${dev.length} plugins`);
