#!/usr/bin/env node
/**
 * apps/web built into <outDir> for a test suite, with the VITE_* variables of the environment:
 * `node scripts/lib/build-web.mjs <outDir>`. See web-build.mjs. Types are checked by `npm run web:typecheck`.
 */
import { cpSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { builtApp, GATEWAY_PLACEHOLDER } from './web-build.mjs';

if (!process.argv[2]) throw new Error('usage: build-web.mjs <outDir>');
const outDir = resolve(process.argv[2]);
const gateway = process.env.VITE_GATEWAY_URL;
if (!gateway) throw new Error('VITE_GATEWAY_URL is required');
const dir = await builtApp('web');
rmSync(outDir, { recursive: true, force: true });
cpSync(dir, outDir, { recursive: true });
let replaced = 0;
for (const file of readdirSync(outDir, { recursive: true })) {
  if (!/\.(js|html|css)$/.test(file)) continue;
  const path = join(outDir, file);
  const text = readFileSync(path, 'utf8');
  if (!text.includes(GATEWAY_PLACEHOLDER)) continue;
  writeFileSync(path, text.replaceAll(GATEWAY_PLACEHOLDER, gateway));
  replaced += 1;
}
if (!replaced) throw new Error('the gateway URL was not found in the build');
