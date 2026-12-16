#!/usr/bin/env node
/** Exit 0 when Node matches the major version pinned in .nvmrc. */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const pinned = readFileSync(path.join(root, '.nvmrc'), 'utf8').trim().replace(/^v/, '');
const major = pinned.split('.')[0];
const running = process.versions.node;
const ok = running === pinned || running.startsWith(`${major}.`);
if (!ok) {
  console.error(`Node ${running} does not match .nvmrc (${pinned}). Install Node ${major}.`);
  process.exit(1);
}
console.log(`Node ${running} matches .nvmrc (${pinned})`);
